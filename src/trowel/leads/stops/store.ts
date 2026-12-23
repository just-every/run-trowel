import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { digest } from '../../revisions.ts'
import type { Context } from '../../model.ts'

/** A person told Trowel itself. A stop recorded before 0044 has no row and is one of these. */
export const own = 'trowel'
/** The relay said this person opted out of all the company's outside mail. */
export const fromRelay = 'mail-relay'

export const blockId = (salt: string, email: string) => digest(JSON.stringify(['reply', salt, email.toLowerCase()]))

export interface Stop {
  source: string
  recordedAt: string
  /** Null when the source did not say when. */
  stoppedAt: string | null
  relay: 'not_given' | 'waiting' | 'given' | 'unconfirmed' | 'refused'
}
interface StopRow { source: string | null; recorded: number; stopped: number | null; state: string | null }

export const stopColumns = 'b.recorded_at AS recorded,s.source,s.stopped_at AS stopped,s.state'
export const stopTables = 'lead_reply_suppressions b LEFT JOIN lead_stops s ON s.digest=b.digest'

export function describeStop({ source, recorded, stopped, state }: StopRow): Stop {
  const at = source === null ? recorded : stopped
  return {
    source: source ?? own, recordedAt: new Date(recorded).toISOString(),
    stoppedAt: at === null ? null : new Date(at).toISOString(),
    relay: state === null || state === 'local' ? 'not_given' : state === 'sending' ? 'waiting' : state as Stop['relay'],
  }
}

/** True when this inquiry came in after the stop, null when nobody knows the order. The relay can hear of a stop late. */
export function wroteAgain(stop: Stop, capturedAt: string) {
  if (Date.parse(capturedAt) > Date.parse(stop.stoppedAt ?? stop.recordedAt)) return true
  return stop.stoppedAt === null || stop.source === fromRelay ? null : false
}

/** Whom the person told, in words for a person or an agent. */
export const toldWhom = ({ source }: Stop) => source === own ? 'this installation' :
  source === fromRelay ? 'another of the company’s tools (the mail relay does not say which)' : source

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

/** Where stops came from. They are owed to the relay only where the company sends through one.
 * A list from another tool never replaces what the person told Trowel or a third tool meanwhile. */
export function originRows(ctx: Context, source: string, stops: { block: string; email: string; stoppedAt: number | null }[]) {
  const owed = !!ctx.sharedOptOuts
  return ctx.db.prepare(`INSERT INTO lead_stops(digest,source,stopped_at,state,email)
    SELECT json_extract(value,'$.block'),?,json_extract(value,'$.stoppedAt'),?,json_extract(value,'$.email') FROM json_each(?) WHERE true
    ON CONFLICT(digest) DO UPDATE SET source=excluded.source,stopped_at=excluded.stopped_at,state=excluded.state,
      email=excluded.email,known=NULL,next_at=0,answer=NULL
      WHERE excluded.source='${own}' OR lead_stops.source=excluded.source AND COALESCE(lead_stops.stopped_at,-1)<excluded.stopped_at`)
    .bind(source, owed ? 'waiting' : 'local', JSON.stringify(stops.map(stop => owed ? stop : { ...stop, email: null })))
}

/** Keep the relay's own refusal. It is final here too, and never goes back to the relay.
 * `at` is when the relay heard it, null when it did not say. */
export async function learnStop(db: D1Database, email: string, at: number | null) {
  const block = await blockId(await namespace(db), email)
  if (await findStop(db, block)) return
  await db.batch([
    db.prepare(`INSERT INTO lead_stops(digest,source,stopped_at,state)
      SELECT ?,?,?,'given' WHERE NOT EXISTS (SELECT 1 FROM lead_reply_suppressions WHERE digest=?) ON CONFLICT DO NOTHING`)
      .bind(block, fromRelay, at, block),
    db.prepare('INSERT INTO lead_reply_suppressions(digest,recorded_at,actor) VALUES(?,?,?) ON CONFLICT DO NOTHING')
      .bind(block, Date.now(), fromRelay),
    ...await redactionStatements(db),
  ])
}
