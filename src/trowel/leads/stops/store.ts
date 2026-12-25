import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { digest } from '../../revisions.ts'
import type { Context } from '../../model.ts'
import { stopAddress } from './company-stops.ts'

/** A person told Trowel itself. A stop recorded before 0044 has no row and is one of these. */
export const own = 'trowel'
/** The relay said this person opted out of all the company's outside mail. */
export const fromRelay = 'mail-relay'
/** The person reported an answer from here as spam. */
export const complained = 'Trowel, an answer reported as spam'
/** Without a relay an agent carries stops to the company's other tools. In `answer` this marks a row
 * that keeps the address for that. A relay connected in time takes the row like any other. */
export const forAgents = 'for agents'

/** One mark for every spelling of an address, as the company's tools share it. */
export const blockId = (salt: string, email: string) => digest(JSON.stringify(['reply', salt, stopAddress(email) ?? email.toLowerCase()]))

export interface Stop {
  source: string
  recordedAt: string
  /** Null when the source did not say when. */
  stoppedAt: string | null
  relay: 'not_given' | 'waiting' | 'given' | 'unconfirmed' | 'refused'
}
interface StopRow { source: string | null; recorded: number; stopped: number | null; state: string | null; answer: string | null }

export const stopColumns = 'b.recorded_at AS recorded,s.source,s.stopped_at AS stopped,s.state,s.answer'
export const stopTables = 'lead_reply_suppressions b LEFT JOIN lead_stops s ON s.digest=b.digest'

export function describeStop({ source, recorded, stopped, state, answer }: StopRow): Stop {
  const at = source === null ? recorded : stopped
  return {
    source: source ?? own, recordedAt: new Date(recorded).toISOString(),
    stoppedAt: at === null ? null : new Date(at).toISOString(),
    relay: state === null || state === 'local' || answer === forAgents ? 'not_given' : state === 'sending' ? 'waiting' : state as Stop['relay'],
  }
}

/** True when this inquiry came in after the stop, null when nobody knows the order. The relay can hear of a stop late,
 * and a form sent again (`resent`) keeps only the time of its first send. */
export function wroteAgain(stop: Stop, capturedAt: string, resent?: number | null) {
  if (Date.parse(capturedAt) > Date.parse(stop.stoppedAt ?? stop.recordedAt)) return true
  return stop.stoppedAt === null || stop.source === fromRelay || resent ? null : false
}

/** What the owner reads about somebody who stopped and then asked something new. */
export const inAgain = 'They wrote in again after they stopped. You decide whether to write to them yourself from your own mailbox. Agree first on who writes, and record it on the request under Dealt with elsewhere.'

/** Whether the request came as a corrected address on a form that was open before. Its choices may be older than its time. */
export const correction = 'COALESCE(r.id=r.sent_as,0) AS corrected'
/** A yes to marketing counts only when it is surely newer than the last stop. */
export const yesStands = (stop: Stop | null | undefined, capturedAt: string, corrected: number) =>
  !stop || !corrected && wroteAgain(stop, capturedAt) === true

const day = (time: number) => Math.floor(time / 86_400_000)
export const saidAt = (stop: Stop) => Date.parse(stop.stoppedAt ?? stop.recordedAt)
/** Said again on a later day than the stop that is known. */
export const laterDay = (said: number, known: number) => day(said) > day(known)

/** Whom the person told, in words for a person or an agent. */
export const toldWhom = ({ source }: Stop) => source === own ? 'this installation' :
  source === fromRelay ? 'another of the company’s tools (the mail relay does not say which)' :
  source === complained || /[^a-z0-9-]/.test(source) ? `the company (${source})` : source

/** A stop gets its place when it is written, after every earlier one. A reader who saw the last one misses none. */
export const place = 'MAX(?,(SELECT COALESCE(MAX(recorded_at),0)+1 FROM lead_reply_suppressions))'

/** The installation's salt. A first stop can come from another tool before any inquiry. */
export async function namespace(db: D1Database) {
  const read = () => db.prepare('SELECT salt FROM lead_reply_namespace WHERE id=1').first<string>('salt')
  const salt = await read()
  if (salt) return salt
  await db.prepare('INSERT INTO lead_reply_namespace VALUES(1,lower(hex(randomblob(32)))) ON CONFLICT DO NOTHING').run()
  return (await read())!
}

export async function findStop(db: D1Database, block: string) {
  const row = await db.prepare(`SELECT ${stopColumns} FROM ${stopTables} WHERE b.digest=?`).bind(block).first<StopRow>()
  return row && describeStop(row)
}

/** One entry per address, null where nobody stopped. */
export async function stopsFor(db: D1Database, emails: string[]) {
  if (!emails.length) return []
  const salt = await namespace(db)
  const ids = await Promise.all(emails.map(email => blockId(salt, email)))
  const found = new Map<string, Stop>()
  // D1 takes at most 2 MB in one value. A download of every contact can hold more than that.
  for (let at = 0; at < ids.length; at += 10_000) {
    const { results } = await db.prepare(`SELECT b.digest,${stopColumns} FROM ${stopTables} WHERE b.digest IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(ids.slice(at, at + 10_000))).all<StopRow & { digest: string }>()
    for (const row of results) found.set(row.digest, describeStop(row))
  }
  return ids.map(id => found.get(id) ?? null)
}

/** A repeat of the same stop changes nothing. These count as a new one: the person first told
 * another tool and now Trowel, or wrote in again since. Binds the inquiry's own time once. */
export const renewable = `(EXISTS (SELECT 1 FROM lead_stops s WHERE s.digest=excluded.digest AND s.source<>'${own}')
  OR ?>COALESCE((SELECT s.stopped_at FROM lead_stops s WHERE s.digest=excluded.digest),lead_reply_suppressions.recorded_at))`
export const canRenew = (stop: Stop, capturedAt: string) => stop.source !== own || !!wroteAgain(stop, capturedAt)

export interface Given { block: string; email: string; stoppedAt: number | null; source: string }

/** Where stops came from. They are owed to the relay where the company sends through one, and to its agents
 * where it does not. Either way the address goes with the inquiry's 30 days.
 * A list from another tool never replaces a later stop told to Trowel or a third tool meanwhile. */
export function originRows(ctx: Pick<Context, 'db' | 'sharedOptOuts'>, stops: Given[]) {
  return ctx.db.prepare(`INSERT INTO lead_stops(digest,source,stopped_at,state,email,answer)
    SELECT json_extract(value,'$.block'),json_extract(value,'$.source'),json_extract(value,'$.stoppedAt'),'waiting',json_extract(value,'$.email'),? FROM json_each(?) WHERE true
    ON CONFLICT(digest) DO UPDATE SET source=excluded.source,stopped_at=excluded.stopped_at,state=excluded.state,
      email=excluded.email,known=NULL,next_at=0,answer=excluded.answer
      WHERE excluded.source='${own}' OR COALESCE(lead_stops.stopped_at,-1)<excluded.stopped_at`)
    .bind(ctx.sharedOptOuts ? null : forAgents, JSON.stringify(stops))
}

/** Keep a stop that a mail service told us. The relay's own is final here too, and never goes back to it.
 * `at` is when the person said it, null when nobody knows. */
export async function learnStop(ctx: Pick<Context, 'db' | 'sharedOptOuts'>, email: string, at: number | null, source = fromRelay) {
  const { db } = ctx, block = await blockId(await namespace(db), email), known = await findStop(db, block)
  if (known) return source === fromRelay && at !== null && laterDay(at, saidAt(known)) ? learnLater(db, [{ block, at }]) : undefined
  await db.batch([
    source === fromRelay ? db.prepare(`INSERT INTO lead_stops(digest,source,stopped_at,state)
      SELECT ?,?,?,'given' WHERE NOT EXISTS (SELECT 1 FROM lead_reply_suppressions WHERE digest=?) ON CONFLICT DO NOTHING`)
      .bind(block, source, at, block) : originRows(ctx, [{ block, email, stoppedAt: at, source }]),
    db.prepare(`INSERT INTO lead_reply_suppressions(digest,recorded_at,actor) VALUES(?,${place},?) ON CONFLICT DO NOTHING`)
      .bind(block, Date.now(), source === fromRelay ? source : 'mail-provider'),
    ...await redactionStatements(db),
  ])
}

/** The relay heard these people say stop again, after the stop known here. */
export async function learnLater(db: D1Database, stops: { block: string; at: number }[]) {
  if (!stops.length) return
  const list = JSON.stringify(stops)
  await db.batch([
    db.prepare(`INSERT INTO lead_stops(digest,source,stopped_at,state,answer)
      SELECT json_extract(value,'$.block'),'${fromRelay}',json_extract(value,'$.at'),'given','opted_out' FROM json_each(?) WHERE true
      ON CONFLICT(digest) DO UPDATE SET source=excluded.source,stopped_at=excluded.stopped_at,state=excluded.state,
        email=NULL,known=NULL,next_at=0,answer=excluded.answer WHERE COALESCE(lead_stops.stopped_at,-1)<excluded.stopped_at`).bind(list),
    db.prepare(`UPDATE lead_reply_suppressions SET recorded_at=${place}+said.key FROM json_each(?) said
      WHERE digest=json_extract(said.value,'$.block') AND EXISTS (SELECT 1 FROM lead_stops s
        WHERE s.digest=lead_reply_suppressions.digest AND s.source='${fromRelay}' AND s.stopped_at=json_extract(said.value,'$.at'))`).bind(Date.now(), list),
    ...await redactionStatements(db),
  ])
}

/** An erased person's address is not kept for the company's agents. The stop itself stays. */
export async function forgetHeld(db: D1Database, email: string) {
  return db.prepare("UPDATE lead_stops SET state='local',email=NULL,answer=NULL WHERE digest=? AND answer=?")
    .bind(await blockId(await namespace(db), email), forAgents)
}
