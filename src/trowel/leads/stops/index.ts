import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { Invalid, type Context, type Input } from '../../model.ts'
import { write } from '../../write.ts'
import { emailAddress } from '../email.ts'
import { withinRetention } from '../retention.ts'
import { blockId, describeStop, namespace, originRows, stopColumns, stopsFor, stopTables } from './store.ts'

const overlap = 60_000 // A stop is stamped just before it commits. Reading a minute again misses none.

/** The addresses this installation still holds. An erased or expired one is gone. */
async function heldAddresses(ctx: Context, digests: Set<string>) {
  const found = new Map<string, string>()
  const { results } = await ctx.db.prepare(`SELECT DISTINCT r.email FROM lead_receipts r
    WHERE r.erased_at IS NULL AND r.synthetic=0 AND r.email IS NOT NULL AND ${withinRetention}`).bind(ctx.now).all<{ email: string }>()
  if (!results.length) return found
  const salt = await namespace(ctx.db)
  await Promise.all(results.map(async ({ email }) => {
    const block = await blockId(salt, email)
    if (digests.has(block)) found.set(block, email)
  }))
  return found
}

/** Stops in the order Trowel recorded them, for the company's other tools. */
export async function stops(ctx: Context, input: Input) {
  const limit = Number(input.limit ?? 100)
  const [recorded, row] = input.after === undefined ? [Date.parse(String(input.since)), 0] : String(input.after).split('-').map(Number)
  const now = Date.parse(ctx.now)
  const { results } = await ctx.db.prepare(`SELECT b.digest,b.rowid AS position,${stopColumns} FROM ${stopTables}
    WHERE b.recorded_at>? OR b.recorded_at=? AND b.rowid>? ORDER BY b.recorded_at,b.rowid LIMIT ?`)
    .bind(recorded, recorded, row, limit + 1)
    .all<Parameters<typeof describeStop>[0] & { digest: string; position: number }>()
  const page = results.slice(0, limit)
  const held = page.length ? await heldAddresses(ctx, new Set(page.map(stop => stop.digest))) : new Map<string, string>()
  const last = page.at(-1)
  return {
    items: page.map(stop => ({ email: held.get(stop.digest) ?? null, ...describeStop(stop) })),
    next: results.length > limit && last ? last.recorded + '-' + last.position : null,
    nextSince: new Date(now - overlap).toISOString(),
  }
}

/** Stops another of the company's tools holds. A repeat changes nothing. */
export async function recordStops(ctx: Context, input: Input) {
  const now = Date.parse(ctx.now)
  const invalid: number[] = [], given = new Map<string, { email: string; stoppedAt: number | null }>()
  for (const [index, item] of (input.stops as { email: string; stoppedAt?: string }[]).entries()) {
    const stoppedAt = item.stoppedAt === undefined ? null : Date.parse(item.stoppedAt)
    try {
      const email = emailAddress(item.email)
      if (stoppedAt !== null && !(stoppedAt <= now)) throw new Invalid('Check stoppedAt')
      const earlier = given.get(email.toLowerCase())
      if (!earlier || (stoppedAt ?? 0) > (earlier.stoppedAt ?? 0)) given.set(email.toLowerCase(), { email, stoppedAt })
    } catch { invalid.push(index) }
  }
  const people = [...given.values()]
  const known = await stopsFor(ctx.db, people.map(person => person.email))
  // The same person can tell the same tool again later. A time from any other tool may only be
  // the stop an agent carried there from here, so it says nothing new.
  const fresh = people.filter(({ stoppedAt }, i) => {
    const stop = known[i]
    return !stop || stop.source === input.source && stoppedAt !== null &&
      (stop.stoppedAt === null || stoppedAt > Date.parse(stop.stoppedAt))
  })
  if (fresh.length) {
    const salt = await namespace(ctx.db)
    const rows = await Promise.all(fresh.map(async person => ({ ...person, block: await blockId(salt, person.email) })))
    await write(ctx, ctx.db.prepare('INSERT INTO rer_erasure_guard(value) VALUES(1)'), [
      originRows(ctx, String(input.source), rows),
      // Only where the row above is this stop. The person may have told Trowel itself since the read.
      ctx.db.prepare(`INSERT INTO lead_reply_suppressions(digest,recorded_at,actor)
        SELECT s.digest,?,? FROM json_each(?) JOIN lead_stops s ON s.digest=json_extract(value,'$.block')
          WHERE s.source=? AND s.stopped_at IS json_extract(value,'$.stoppedAt')
        ON CONFLICT(digest) DO UPDATE SET recorded_at=excluded.recorded_at,actor=excluded.actor`)
        .bind(Date.now(), ctx.actor, JSON.stringify(rows), input.source),
      ...await redactionStatements(ctx.db), ctx.db.prepare('DELETE FROM rer_erasure_guard'),
    ])
  }
  return { recorded: fresh.length, alreadyStopped: people.length - fresh.length, invalid }
}
