import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { Invalid, type Context, type Input } from '../../model.ts'
import { write } from '../../write.ts'
import { emailAddress } from '../email.ts'
import { withinRetention } from '../retention.ts'
import { readStops, stopAddress, STOPS_AT_ONCE, stopTime, type Stop as Said } from './company-stops.ts'
import { blockId, describeStop, forAgents, fromRelay, namespace, originRows, own, place, stopColumns, stopsFor, stopTables, type Given } from './store.ts'

const overlap = 60_000 // A stop is stamped just before it commits. Reading a minute again misses none.

/** The addresses of current contacts. An erased or expired one is gone. */
async function contactAddresses(ctx: Context) {
  const found = new Map<string, string>()
  const { results } = await ctx.db.prepare(`SELECT DISTINCT r.email FROM lead_receipts r
    WHERE r.erased_at IS NULL AND r.synthetic=0 AND r.email IS NOT NULL AND ${withinRetention}`).bind(ctx.now).all<{ email: string }>()
  if (!results.length) return found
  const salt = await namespace(ctx.db)
  await Promise.all(results.map(async ({ email }) => {
    found.set(await blockId(salt, email), email)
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
  const held = page.length ? await contactAddresses(ctx) : new Map<string, string>()
  const last = page.at(-1)
  return {
    items: page.map(stop => ({ email: held.get(stop.digest) ?? null, ...describeStop(stop) })),
    next: results.length > limit && last ? last.recorded + '-' + last.position : null,
    nextSince: new Date(now - overlap).toISOString(),
  }
}

async function record(ctx: Context, stops: Omit<Given, 'block'>[], replaces?: string) {
  if (!stops.length) return
  const salt = await namespace(ctx.db)
  const rows = await Promise.all(stops.map(async stop => ({ ...stop, block: await blockId(salt, stop.email) })))
  await write(ctx, ctx.db.prepare('INSERT INTO rer_erasure_guard(value) VALUES(1)'), [
    originRows(ctx, rows, replaces),
    // Only where the row above is this stop. The person may have told Trowel itself since the read.
    ctx.db.prepare(`INSERT INTO lead_reply_suppressions(digest,recorded_at,actor)
      SELECT s.digest,${place}+key,? FROM json_each(?) JOIN lead_stops s ON s.digest=json_extract(value,'$.block')
        WHERE s.source=json_extract(value,'$.source') AND s.stopped_at IS json_extract(value,'$.stoppedAt')
      ON CONFLICT(digest) DO UPDATE SET recorded_at=excluded.recorded_at,actor=excluded.actor`)
      .bind(Date.now(), ctx.actor, JSON.stringify(rows)),
    ...await redactionStatements(ctx.db), ctx.db.prepare('DELETE FROM rer_erasure_guard'),
  ])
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
  await record(ctx, fresh.map(person => ({ ...person, source: String(input.source) })))
  return { recorded: fresh.length, alreadyStopped: people.length - fresh.length, invalid }
}

const relaySaid = 'The company’s mail relay'
/** Where a person said it, as the company's other tools and their agents read it. */
const saidTo = (source: string) => source === own ? 'Trowel, after their inquiry' : source === fromRelay ? relaySaid : source
/** These two names have a meaning of their own here. */
const sourceOf = (words: string) => words === own ? 'Trowel' : words === fromRelay ? relaySaid : words
const day = (time: number) => Math.floor(time / 86_400_000)

type Row = Parameters<typeof describeStop>[0] & { digest: string; email: string | null }

/** The people who said stop, in the order Trowel learned of them. */
async function since(ctx: Context, mark: unknown, without: readonly string[] = []) {
  const from = /^\d{1,15}$/.test(String(mark)) ? Number(mark) : 0
  const [recorded, all, contacts, salt] = await Promise.all([
    ctx.db.prepare(`SELECT b.digest,CASE s.answer WHEN '${forAgents}' THEN s.email END AS email,${stopColumns} FROM ${stopTables}
      WHERE b.recorded_at>? ORDER BY b.recorded_at LIMIT ?`).bind(from, STOPS_AT_ONCE + 1).all<Row>(),
    ctx.db.prepare(`SELECT b.digest FROM ${stopTables} WHERE s.email IS NULL OR s.answer IS NOT '${forAgents}'`).all<{ digest: string }>(),
    contactAddresses(ctx), namespace(ctx.db),
  ])
  const rows = recorded.results, next = rows[STOPS_AT_ONCE]
  // A list recorded by an earlier version shares one time. The mark names a time, so such a list stays together.
  const page = next ? rows.filter(row => row.recorded < next.recorded) : rows
  const given = new Set(await Promise.all(without.map(email => blockId(salt, email))))
  return {
    stops: page.flatMap((row): Said[] => {
      const email = row.email ?? contacts.get(row.digest), { source, stoppedAt, recordedAt } = describeStop(row)
      return email && !given.has(row.digest) ? [{ email: stopAddress(email) ?? email, at: stoppedAt ?? recordedAt, said_to: saidTo(source) }] : []
    }),
    mark: String(page.at(-1)?.recorded ?? (from || '')), more: !!next,
    address_unknown: all.results.filter(row => !contacts.has(row.digest)).length,
  }
}

export const readCompanyStops = (ctx: Context, input: Input) => since(ctx, input.since)

/** Trowel has no list a person could join, so there is no yes that could be newer than a stop. An inquiry is a
 * question to the company. Whether somebody who stopped and wrote in again gets an answer is for a person to decide. */
export async function takeCompanyStops(ctx: Context, input: Input) {
  const { stops, unreadable } = readStops(input.stops as unknown[], Date.parse(ctx.now))
  const known = await stopsFor(ctx.db, stops.map(stop => stop.email))
  // Said again later is news, here and for every tool that hears it from here: the person may have said yes in between.
  // A day alone means its last moment, so on the day Trowel knows it is a repeat. A time travels unchanged, so no round goes on for ever.
  const timed = new Set((input.stops as { email?: unknown; at?: unknown }[]).filter(row => String(row?.at).includes('T'))
    .map(row => stopAddress(row.email) + ' ' + stopTime(row.at, Date.parse(ctx.now))))
  const fresh = stops.filter(({ email, at }, i) => {
    const stop = known[i]
    if (!stop) return true
    const said = Date.parse(at), before = Date.parse(stop.stoppedAt ?? stop.recordedAt)
    return day(said) > day(before) || said > before && timed.has(email + ' ' + at)
  })
  await record(ctx, fresh.map(({ email, at, said_to }) => ({ email, stoppedAt: Date.parse(at), source: sourceOf(said_to) })), '')
  return { taken: fresh.length, already: stops.length - fresh.length, newer_yes: [], unreadable,
    ...(input.since === undefined ? {} : await since(ctx, input.since, stops.map(stop => stop.email))) }
}
