import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { learnStop, own } from './store.ts'
import { optedOutCode, type OptOutRelay } from './relay.ts'

const perBatch = 500 // What one lead.record_stop carries. The relay takes 1,000 in one call.
const perRun = 2 // About ten subrequests each. Workers Free allows 50 per invocation.
const lease = 120_000 // Longer than one batch. A lost Worker releases its claim.
const backoff = 300_000
const longest = 86_400_000
const retention = 30 * 86_400_000
const settling = 2 * 86_400_000

interface Due { digest: string; email: string; source: string; stopped: number | null; state: 'waiting' | 'sending'; known: number | null; next: number }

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
    RETURNING digest,email,source,stopped_at AS stopped,state,known,next_at AS next`)
    .bind(now + lease, now, now - retention).all<Due>()
  return results
}

// A stop renewed meanwhile has another next_at and stays as it is.
const these = 'next_at=? AND digest IN (SELECT value FROM json_each(?))'
const named = (stops: Due[]) => [stops[0]!.next, JSON.stringify(stops.map(stop => stop.digest))] as const

async function settle(db: D1Database, stops: Due[], state: 'given' | 'unconfirmed' | 'refused', answer: string) {
  if (stops.length) await db.prepare(`UPDATE lead_stops SET state=?,answer=?,email=NULL,next_at=0 WHERE ${these}`)
    .bind(state, answer, ...named(stops)).run()
}

const wait = (db: D1Database, stops: Due[], state: Due['state'] | null, answer: string, delay: number) =>
  db.prepare(`UPDATE lead_stops SET state=COALESCE(?,state),answer=?,next_at=? WHERE ${these}`)
    .bind(state, answer, Date.now() + Math.min(longest, Math.max(backoff, delay)), ...named(stops)).run()

/** Both halves in turn, for an answer about many that does not say whom it means. */
async function halves(stops: Due[], run: (part: Due[]) => Promise<boolean>) {
  const middle = Math.ceil(stops.length / 2)
  return await run(stops.slice(0, middle)) && await run(stops.slice(middle))
}

/** What to do about a stop of a person who is already on the relay's list. */
function repeated(stop: Due, optedOutAt: number | null): 'send' | 'given' | 'unconfirmed' {
  const lost = stop.state === 'sending'
  // They were not listed before the lost attempt, so it arrived.
  if (lost && !stop.known) return 'given'
  // The list names when it last heard them, perhaps in whole seconds. An older time is an older stop.
  if (optedOutAt !== null && stop.stopped !== null) return optedOutAt >= Math.floor(stop.stopped / 1000) * 1000 ? 'given' : 'send'
  // Without the times nobody can tell, and a repeat could end a subscription confirmed since.
  if (lost) return 'unconfirmed'
  return stop.source === own ? 'send' : 'given'
}

/** Give stops to the relay once. Returns false when the relay should be left alone for now. */
async function give(db: D1Database, relay: OptOutRelay, stops: Due[]): Promise<boolean> {
  const heard = await relay.standings(stops.map(stop => stop.email))
  if (heard === 'unplaced') return halves(stops, part => give(db, relay, part))
  if (!Array.isArray(heard)) {
    await wait(db, stops, null, heard.standing, heard.delay)
    return false
  }
  const next = { send: [] as Due[], given: [] as Due[], unconfirmed: [] as Due[], refused: [] as Due[], relay_unanswered: [] as Due[] }
  const listed: string[] = []
  stops.forEach((stop, i) => {
    const { standing, optedOutAt } = heard[i]!
    if (standing === 'opted_out') listed.push(stop.digest)
    next[standing === 'opted_out' ? repeated(stop, optedOutAt) : standing === 'recipient_invalid' ? 'refused' :
      standing === 'relay_unanswered' ? standing : 'send'].push(stop)
  })
  await settle(db, next.given, 'given', 'opted_out')
  await settle(db, next.unconfirmed, 'unconfirmed', 'opted_out')
  await settle(db, next.refused, 'refused', 'recipient_invalid')
  if (next.relay_unanswered.length) {
    await wait(db, next.relay_unanswered, null, 'relay_unanswered', 0)
    return false
  }
  if (!next.send.length) return true
  // Commit the attempt before it leaves. An older archive must not repeat it.
  const [marked] = await db.batch<{ digest: string }>([
    db.prepare(`UPDATE lead_stops SET state='sending',known=digest IN (SELECT value FROM json_each(?)) WHERE ${these} RETURNING digest`)
      .bind(JSON.stringify(listed), ...named(next.send)),
    ...await redactionStatements(db),
  ])
  const still = new Set(marked!.results.map(row => row.digest))
  return hand(db, relay, next.send.filter(stop => still.has(stop.digest)))
}

async function hand(db: D1Database, relay: OptOutRelay, stops: Due[]): Promise<boolean> {
  if (!stops.length) return true
  const { status, delay } = await relay.optOut(stops.map(stop => stop.email))
  const answer = status ? String(status) : 'no answer'
  if (status >= 200 && status < 300) {
    await settle(db, stops, 'given', answer)
    return true
  }
  if (status === 400) {
    // One address the relay cannot use must not hold up the others.
    if (stops.length > 1) return halves(stops, part => hand(db, relay, part))
    await settle(db, stops, 'refused', answer)
    return true
  }
  // An ordinary refusal recorded nothing. Any other answer may hide a recorded stop.
  await wait(db, stops, status > 400 && status < 500 && status !== 408 ? 'waiting' : 'sending', answer, delay)
  return false
}

/** Run after a stop was recorded, and from the schedule. */
export async function shareStops(db: D1Database, relay: OptOutRelay) {
  for (let i = 0; i < perRun; i++) {
    const stops = await claim(db)
    if (!stops.length || !await give(db, relay, stops)) return
  }
}

/** An accepted reply can still end refused in the relay's queue because the person opted out meanwhile. */
export async function settleReplies(db: D1Database, relay: OptOutRelay) {
  const { results } = await db.prepare(`SELECT a.provider_id AS id,r.email FROM lead_replies a JOIN lead_receipts r ON r.id=a.lead_id
    WHERE a.disposition='accepted' AND a.provider_id GLOB '<*' AND a.started_at>? AND r.email IS NOT NULL AND ${connected}
    ORDER BY a.started_at DESC LIMIT 100`).bind(Date.now() - settling).all<{ id: string; email: string }>()
  if (!results.length) return
  const outcomes = await relay.outcomes(results.map(row => row.id))
  const gone = results.filter(({ id }) => outcomes.get(id)?.outcome === 'refused' && outcomes.get(id)?.reason === optedOutCode)
  if (!gone.length) return
  const heard = await relay.standings(gone.map(row => row.email))
  for (const [i, { email }] of gone.entries()) await learnStop(db, email, Array.isArray(heard) ? heard[i]!.optedOutAt : null)
}

/** Keep no address longer than an inquiry may be kept, whether or not a relay ever answered. */
export async function expireStops(db: D1Database) {
  const now = Date.now(), old = now - retention, deadline = new Date(now).toISOString()
  const overdue = `state IN ('waiting','sending') AND digest IN (SELECT digest FROM lead_reply_suppressions WHERE recorded_at<=?)`
  // An approved lead.stops saved its answer. After the request's deadline nobody collects it.
  const read = `state='executed' AND json_extract(saved,'$.tool')='trowel.lead.stops'
    AND json_extract(saved,'$.expires_at')<=? AND json_type(result,'$.result') IS NOT NULL`
  const found = await db.prepare(`SELECT EXISTS (SELECT 1 FROM lead_stops WHERE ${overdue})
    OR EXISTS (SELECT 1 FROM agent_door_approvals WHERE ${read}) AS found`).bind(old, deadline).first('found')
  if (!found) return
  await db.batch([
    db.prepare(`UPDATE lead_stops SET state=CASE state WHEN 'waiting' THEN 'local' ELSE 'unconfirmed' END,email=NULL WHERE ${overdue}`).bind(old),
    db.prepare(`UPDATE agent_door_approvals SET result=json_remove(result,'$.result') WHERE ${read}`).bind(deadline),
    ...await redactionStatements(db),
  ])
}
