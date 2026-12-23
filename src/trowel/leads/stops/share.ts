import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { complained, laterDay, learnLater, learnStop, own } from './store.ts'
import { saidStop, type OptOutRelay } from './relay.ts'
import type { ReplyMail } from '../reply/mail.ts'

const perBatch = 500 // What one lead.record_stop carries. The relay takes 1,000 in one call.
const perRun = 2
const callsPerRun = 24 // The relay allows 60 a minute, which replies need too. A single bad address in 500 takes 20.
const lease = 120_000 // Longer than one call. A lost Worker releases its claim.
const backoff = 300_000
const longest = 86_400_000
const retention = 30 * 86_400_000
const settling = 2 * 86_400_000
const complaining = 7 * 86_400_000
const collecting = 3_600_000 // How long an agent that lost the answer of one call can still collect it

interface Due { digest: string; email: string; source: string; stopped: number | null; recorded: number; state: 'waiting' | 'sending'; known: number | null; next: number }
interface Run { db: D1Database; relay: OptOutRelay; calls: number }
/** Why the relay should be left alone for now. */
interface Held { answer: string; delay: number }
type Step = 'done' | 'split' | Held

// Business Stop ends the connection, so nothing goes to the relay then.
const connected = 'NOT EXISTS (SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1)'

// Pause stops agents. It does not keep a person's stop from the company's other
// tools. People who told this installation go ahead of a list carried from another tool.
async function claim(db: D1Database) {
  const now = Date.now()
  const { results } = await db.prepare(`UPDATE lead_stops SET next_at=? WHERE digest IN (
      SELECT s.digest FROM lead_stops s JOIN lead_reply_suppressions b ON b.digest=s.digest
        WHERE s.state IN ('waiting','sending') AND s.next_at<=? AND b.recorded_at>?
        ORDER BY s.source<>'${own}',s.next_at,s.rowid LIMIT ${perBatch}) AND ${connected}
    RETURNING digest,email,source,stopped_at AS stopped,state,known,next_at AS next,
      (SELECT recorded_at FROM lead_reply_suppressions b WHERE b.digest=lead_stops.digest) AS recorded`)
    .bind(now + lease, now, now - retention).all<Due>()
  // RETURNING keeps no order, and one run may not reach the end of a list with bad addresses.
  return results.sort((a, b) => Number(a.source !== own) - Number(b.source !== own))
}

// A stop renewed, claimed again or expired meanwhile stays as it is.
const these = 'next_at=? AND email IS NOT NULL AND digest IN (SELECT value FROM json_each(?))'
const named = (stops: Due[]) => [stops[0]!.next, JSON.stringify(stops.map(stop => stop.digest))] as const

async function settle(db: D1Database, stops: Due[], state: 'given' | 'unconfirmed' | 'refused', answer: string) {
  // A refusal is news to whoever reads what people outside did, so it keeps its time. Nothing is due any more.
  if (stops.length) await db.prepare(`UPDATE lead_stops SET state=?,answer=?,email=NULL,next_at=? WHERE ${these}`)
    .bind(state, answer, state === 'refused' ? Date.now() : 0, ...named(stops)).run()
}

const wait = (db: D1Database, stops: Due[], { answer, delay }: Held) =>
  db.prepare(`UPDATE lead_stops SET answer=?,next_at=? WHERE ${these}`)
    .bind(answer,Date.now() + Math.min(longest, Math.max(backoff, delay)), ...named(stops)).run()

/** Take stops together, and in halves where an answer about many does not say whom it means.
 * Once the relay should be left alone, those not reached yet wait with the others. */
async function inParts(run: Run, stops: Due[], step: (part: Due[]) => Promise<Step>): Promise<'done' | Held> {
  const left = [stops]
  for (let part; (part = left.shift());) {
    if (!part.length) continue
    const result = run.calls-- > 0 ? await step(part) : { answer: 'enough for one run', delay: 0 }
    if (result === 'done') continue
    if (result === 'split') {
      const middle = Math.ceil(part.length / 2)
      left.unshift(part.slice(0, middle), part.slice(middle))
      continue
    }
    for (const rest of [part, ...left]) if (rest.length) await wait(run.db, rest, result)
    return result
  }
  return 'done'
}

/** What to do about a stop of a person who is already on the relay's list. */
function repeated(stop: Due, optedOutAt: number | null): 'send' | 'given' | 'unconfirmed' {
  const lost = stop.state === 'sending'
  // They were not listed before the lost attempt, so it arrived.
  if (lost && !stop.known) return 'given'
  // The list names when it last heard them, perhaps in whole seconds. An older time is an older stop.
  if (optedOutAt !== null && stop.stopped !== null) return optedOutAt >= Math.floor(stop.stopped / 1000) * 1000 ? 'given' : 'send'
  // Without the relay's time nobody can tell.
  if (lost) return 'unconfirmed'
  // By the contract an opt-out without a time is an old one. A carried stop without a time may be that one.
  return stop.stopped === null ? 'given' : 'send'
}

/** Ask about stops and give the relay those it does not have. */
async function give(run: Run, stops: Due[]): Promise<Step> {
  const { db, relay } = run
  const heard = await relay.standings(stops.map(stop => stop.email))
  if (heard === 'unplaced') return 'split'
  if (!Array.isArray(heard)) return { answer: heard.standing, delay: heard.delay }
  const next = { send: [] as Due[], given: [] as Due[], unconfirmed: [] as Due[], refused: [] as Due[], relay_unanswered: [] as Due[] }
  stops.forEach((stop, i) => {
    const { standing, optedOutAt } = heard[i]!, listed = standing === 'opted_out'
    next[listed ? repeated(stop, optedOutAt) : standing === 'recipient_invalid' ? 'refused' :
      standing === 'relay_unanswered' ? standing : 'send'].push({ ...stop, known: Number(listed) })
  })
  await settle(db, next.given, 'given', 'opted_out')
  // Said again elsewhere on a later day. That day counts here too.
  await learnLater(db, stops.flatMap((stop, i) => {
    const { standing, optedOutAt: at } = heard[i]!
    return standing === 'opted_out' && at !== null && laterDay(at, stop.stopped ?? stop.recorded) ? [{ block: stop.digest, at }] : []
  }))
  await settle(db, next.unconfirmed, 'unconfirmed', 'opted_out')
  await settle(db, next.refused, 'refused', 'recipient_invalid')
  if (next.relay_unanswered.length) return { answer: 'relay_unanswered', delay: 0 }
  return inParts(run, next.send, part => hand(run, part))
}

/** Commit the attempt right before it leaves, and only for these. A stop that never left must not read as
 * a lost answer, and an older archive must not repeat one that did. */
async function mark({ db }: Run, stops: Due[]) {
  const until = Date.now() + lease
  const [marked] = await db.batch<{ digest: string }>([
    db.prepare(`UPDATE lead_stops SET state='sending',next_at=?,known=digest IN (SELECT value FROM json_each(?)) WHERE ${these} RETURNING digest`)
      .bind(until, JSON.stringify(stops.filter(stop => stop.known).map(stop => stop.digest)), ...named(stops)),
    ...await redactionStatements(db),
  ])
  const still = new Set(marked!.results.map(row => row.digest))
  for (const stop of stops) stop.next = until
  return stops.filter(stop => still.has(stop.digest))
}

async function hand(run: Run, part: Due[]): Promise<Step> {
  const { db, relay } = run, stops = await mark(run, part)
  if (!stops.length) return 'done'
  // With its time, a stop that arrives late leaves alone what the person said yes to since. A place in a long list can lie just ahead of now.
  const at = (time: number) => new Date(Math.min(time, Date.now())).toISOString()
  const { status, delay, invalid } = await relay.optOut(stops.map(({ email, stopped, recorded }) => ({ email, at: at(stopped ?? recorded) })))
  const answer = status ? String(status) : 'no answer'
  if (status >= 200 && status < 300) {
    await settle(db, stops.filter(stop => invalid.has(stop.email.toLowerCase())), 'refused', 'recipient_invalid')
    await settle(db, stops.filter(stop => !invalid.has(stop.email.toLowerCase())), 'given', answer)
    return 'done'
  }
  if (status === 400 && stops.length === 1) {
    await settle(db, stops, 'refused', answer)
    return 'done'
  }
  // An ordinary refusal recorded nothing. Any other answer may hide a recorded stop.
  if (status >= 400 && status < 500 && status !== 408) {
    await db.prepare(`UPDATE lead_stops SET state='waiting' WHERE ${these}`).bind(...named(stops)).run()
  }
  // One address the relay cannot use must not hold up the others.
  return status === 400 ? 'split' : { answer, delay }
}

/** Run after a stop was recorded, and from the schedule. */
export async function shareStops(db: D1Database, relay: OptOutRelay) {
  const run = { db, relay, calls: callsPerRun }
  for (let i = 0; i < perRun; i++) {
    const stops = await claim(db)
    if (!stops.length || await inParts(run, stops, part => give(run, part)) !== 'done') return
  }
}

/** An accepted reply can still end refused in the relay's queue because the person opted out meanwhile. */
export async function settleReplies(db: D1Database, relay: OptOutRelay) {
  const { results } = await db.prepare(`SELECT a.provider_id AS id,r.email FROM lead_replies a JOIN lead_receipts r ON r.id=a.lead_id
    WHERE a.disposition='accepted' AND a.provider_id GLOB '<*' AND a.started_at>? AND r.email IS NOT NULL AND ${connected}
    ORDER BY a.started_at DESC LIMIT 100`).bind(Date.now() - settling).all<{ id: string; email: string }>()
  if (!results.length) return
  const outcomes = await relay.outcomes(results.map(row => row.id))
  const gone = results.filter(({ id }) => outcomes.get(id)?.outcome === 'refused' && saidStop(outcomes.get(id)?.reason))
  if (!gone.length) return
  const heard = await relay.standings(gone.map(row => row.email))
  for (const [i, { email }] of gone.entries()) await learnStop({ db }, email, Array.isArray(heard) ? heard[i]!.optedOutAt : null)
}

/** Whoever reports an answer as spam has said stop. The company's own provider tells only when asked, about one mail at a time. */
export async function settleComplaints(db: D1Database, mail: ReplyMail) {
  const { results } = await db.prepare(`SELECT a.provider_id AS id,r.email FROM lead_replies a JOIN lead_receipts r ON r.id=a.lead_id
    WHERE a.disposition='accepted' AND a.provider_id NOT GLOB '<*' AND a.started_at>? AND r.email IS NOT NULL AND ${connected}
    ORDER BY random() LIMIT 20`).bind(Date.now() - complaining).all<{ id: string; email: string }>()
  for (const { id, email } of results) {
    if (await mail.delivery(id, email) === 'complained') await learnStop({ db }, email, Date.now(), complained)
  }
}

/** Keep no address longer than an inquiry may be kept, whether or not a relay ever answered. */
export async function expireStops(db: D1Database) {
  const now = Date.now(), old = now - retention, deadline = new Date(now).toISOString()
  const overdue = `state IN ('waiting','sending') AND digest IN (SELECT digest FROM lead_reply_suppressions WHERE recorded_at<=?)`
  // An approved read of the stops saved its answer. After the request's deadline nobody collects it.
  const read = `state='executed' AND json_extract(saved,'$.tool') IN ('trowel.lead.stops','trowel.stops.read','trowel.stops.take')
    AND json_extract(saved,'$.expires_at')<=? AND json_type(result,'$.result') IS NOT NULL`
  // The saved answer of trowel.stops.take names people too. It is there for an agent that lost the answer. Later the same call
  // simply runs again, and what it handed over then is known.
  const answered = `created_at<=? AND json_type(outcome,'$.result.stops')='array' AND json_type(outcome,'$.result.mark')='text'`
  const found = await db.prepare(`SELECT EXISTS (SELECT 1 FROM lead_stops WHERE ${overdue})
    OR EXISTS (SELECT 1 FROM agent_door_approvals WHERE ${read}) OR EXISTS (SELECT 1 FROM agent_door_calls WHERE ${answered}) AS found`)
    .bind(old, deadline, now - collecting).first('found')
  if (!found) return
  await db.batch([
    db.prepare(`UPDATE lead_stops SET state=CASE state WHEN 'waiting' THEN 'local' ELSE 'unconfirmed' END,email=NULL WHERE ${overdue}`).bind(old),
    db.prepare(`UPDATE agent_door_approvals SET result=json_remove(result,'$.result') WHERE ${read}`).bind(deadline),
    db.prepare(`DELETE FROM agent_door_calls WHERE ${answered}`).bind(now - collecting),
    ...await redactionStatements(db),
  ])
}
