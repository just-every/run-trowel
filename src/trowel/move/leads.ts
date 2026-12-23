import { concealed, field, Invalid, type Context } from '../model.ts'
import { invalidateTransfersStatements, redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { heldCallErasure } from '../../modules/agent-door/index.ts'
import { stopAddress } from '../leads/stops/company-stops.ts'
import { forgetHeld } from '../leads/stops/store.ts'
import { date, fits, list, object, sha256, string } from './input.ts'

export const leadLimit = 5000

interface Mapping {
  /** Null when the export has no ID column. Email and submitted time then identify a lead. */
  sourceId: string | null
  email: string
  name: string | string[] | null
  createdAt: string | null
}

export interface LeadPlan {
  namespace: string
  mapping: Mapping
  sha256: string
}

interface Lead {
  sourceId: string
  email: string
  name: string | null
  createdAt: string | null
}

interface Parsed {
  rows: Lead[]
  total: number
  duplicatesInFile: number
  datesWithoutZone: number
  unmappedColumns: number
  rejected: { row: number; reason: string }[]
  /** Rows left out because the owner erased that person earlier. */
  erased: number
}

function csvText(value: unknown): string {
  const csv = string(value, 'lead CSV', 512_000)
  fits(csv, 512_000, 'Lead CSV')
  return csv
}

export async function readLeadPlan(value: unknown): Promise<{ plan: LeadPlan; parsed: Parsed }> {
  const input = object(value, 'leads')
  const columns = object(input.mapping, 'lead mapping')
  const mapping = {
    sourceId: columns.sourceId == null ? null : field(columns, 'sourceId', 150),
    email: field(columns, 'email', 150),
    name: columns.name == null ? null : Array.isArray(columns.name)
      ? list(columns.name, 'name columns', 3).map(name => field({ name }, 'name', 150)) : field(columns, 'name', 150),
    createdAt: columns.createdAt == null ? null : field(columns, 'createdAt', 150),
  }
  if (mapping.sourceId === null && mapping.createdAt === null) {
    throw new Invalid('Map sourceId, or map createdAt so that email and submitted time identify each lead')
  }
  const namespace = field(input, 'namespace', 100)
  const csv = csvText(input.csv)
  return { plan: { namespace, mapping, sha256: await sha256(csv) }, parsed: await parse(csv, mapping) }
}

export async function confirmLeadCsv(value: unknown, plan: LeadPlan): Promise<Parsed> {
  const csv = csvText(value)
  if (await sha256(csv) !== plan.sha256) throw new Invalid('Lead CSV differs from the plan', 409)
  return parse(csv, plan.mapping)
}

function* records(csv: string): Generator<{ line: number; cells: string[] }> {
  const cell = /"((?:[^"]|"")*)"|([^",\r\n]*)(?=,|\r|\n|$)/y
  let cursor = csv.startsWith('\ufeff') ? 1 : 0
  let line = 1
  while (cursor < csv.length) {
    const start = line
    const cells: string[] = []
    while (true) {
      cell.lastIndex = cursor
      const match = cell.exec(csv)
      if (!match) throw new Invalid('Malformed CSV at line ' + line)
      if (match[1] !== undefined) {
        cells.push(match[1].replaceAll('""', '"'))
        line += Array.from(match[1].matchAll(/\r\n|\r|\n/g)).length
      } else cells.push(match[2])
      if (cells.length > 64) throw new Invalid('Too many CSV columns at line ' + start)
      cursor = cell.lastIndex
      if (csv[cursor] !== ',') break
      cursor++
    }
    if (cursor < csv.length) {
      if (csv[cursor] !== '\r' && csv[cursor] !== '\n') throw new Invalid('Malformed CSV at line ' + line)
      cursor += csv[cursor] === '\r' && csv[cursor + 1] === '\n' ? 2 : 1
      line++
    }
    if (cells.length > 1 || cells[0] !== '') yield { line: start, cells }
  }
}

const clock = /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?) ?(UTC|Z|[+-]\d{2}:?\d{2})?)?$/

/** The instant a source date names, or the text itself when it gives no zone. Null when it is no date. */
function timestamp(value: string): { at: string; zoned: boolean } | null {
  const match = clock.exec(value)
  if (!match || !date(match[1])) return null
  const [, day, time, zone] = match
  if (!time) return { at: day, zoned: true }
  if (!zone) return { at: day + ' ' + time, zoned: false }
  const instant = Date.parse(day + 'T' + time + (/^(?:UTC|Z)$/.test(zone) ? 'Z' : zone.slice(0, 3) + ':' + zone.slice(-2)))
  return Number.isFinite(instant) ? { at: new Date(instant).toISOString(), zoned: true } : null
}

function unsafe(value: string): boolean {
  return /^[=+\-@＝＋－＠]/u.test(value.trim()) || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(value) || concealed(value)
}

const onlyDash = /^\s*[-‐-―−－]+\s*$/u

async function parse(csv: string, mapping: Mapping): Promise<Parsed> {
  const input = records(csv)
  const first = input.next()
  if (first.done) throw new Invalid('Lead CSV needs a header')
  const headers = first.value.cells.map(value => value.trim())
  if (headers.some(value => !value) || new Set(headers).size !== headers.length) throw new Invalid('Use unique CSV headers')
  const names = mapping.name === null ? [] : [mapping.name].flat()
  const columns = [mapping.sourceId, mapping.email, mapping.createdAt, ...names]
  const mapped = columns.filter((column): column is string => column !== null)
  if (new Set(mapped).size !== mapped.length) throw new Invalid('Map each lead field to a distinct CSV header')
  const missing = mapped.filter(column => !headers.includes(column))
  if (missing.length) throw new Invalid('The CSV has no column named ' + missing.map(column => JSON.stringify(column)).join(' or '))
  const indexes = columns.map(column => column === null ? -1 : headers.indexOf(column))
  const result: Parsed = { rows: [], total: 0, duplicatesInFile: 0, datesWithoutZone: 0, unmappedColumns: headers.length - mapped.length, rejected: [], erased: 0 }
  const seen = new Set<string>()
  for (const { line, cells } of input) {
    if (++result.total > leadLimit) throw new Invalid(`Lead CSV is limited to ${leadLimit} data rows`)
    // Somebody who gave only a dash as their name gave none.
    const values = indexes.map((index, at) => at > 2 && onlyDash.test(cells[index]) ? '' : cells[index] ?? '')
    const [givenId, email, createdAt, ...parts] = values.map(value => value.trim())
    const name = parts.filter(Boolean).join(' ')
    const time = timestamp(createdAt)
    let reason: string | undefined
    if (cells.length !== headers.length) reason = 'Column count does not match the header'
    else if (values.some(unsafe)) reason = 'Mapped value contains a formula prefix or control character'
    else if (mapping.sourceId !== null && (!givenId || givenId.length > 200)) reason = 'Invalid source ID'
    else if (email.length > 254 || !/^[^\s@<>(),;:"\\[\]]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)) reason = 'Invalid email'
    else if (name.length > 300) reason = 'Name exceeds the limit'
    else if (createdAt && !time) reason = 'Invalid source date. Use YYYY-MM-DD, with an optional time and zone'
    else if (mapping.sourceId === null && !time) reason = 'No submitted time to identify this lead by'
    if (reason) {
      result.rejected.push({ row: line, reason })
      continue
    }
    // Digest a missing ID, so that erasing the address leaves none behind.
    const sourceId = mapping.sourceId === null ? await sha256(JSON.stringify([time!.at, email.toLowerCase()])) : givenId
    if (seen.has(sourceId)) result.duplicatesInFile++
    else {
      if (time && !time.zoned) result.datesWithoutZone++
      seen.add(sourceId)
      result.rows.push({ sourceId, email, name: name || null, createdAt: createdAt || null })
    }
  }
  return result
}

export function leadCounts(parsed: Parsed, duplicatesExisting: number) {
  return {
    total: parsed.total,
    eligible: parsed.rows.length - duplicatesExisting,
    duplicates: duplicatesExisting + parsed.duplicatesInFile,
    duplicatesExisting,
    duplicatesInFile: parsed.duplicatesInFile,
    datesWithoutZone: parsed.datesWithoutZone,
    rejectedCount: parsed.rejected.length,
    rejected: parsed.rejected,
    erased: parsed.erased,
    unmappedColumns: parsed.unmappedColumns,
    outboundDelivery: false,
  }
}

// An erased person leaves one row without a page. Its ID is a salted digest of the address, so that no later file brings them back.
const erasedMark = { campaign: '', namespace: 'erased' }
const addressMark = (salt: string, email: string) => sha256(JSON.stringify(['imported lead', salt, email.trim().toLowerCase()]))
async function markSalt(ctx: Context) {
  return (await ctx.db.prepare('SELECT salt FROM lead_reply_namespace WHERE id = 1').first<{ salt: string }>())!.salt
}

export async function withoutErased(ctx: Context, parsed: Parsed): Promise<Parsed> {
  const { results } = await ctx.db.prepare('SELECT source_id FROM tw_move_leads WHERE campaign = ? AND namespace = ?')
    .bind(erasedMark.campaign, erasedMark.namespace).all<{ source_id: string }>()
  if (!results.length) return parsed
  const marks = new Set(results.map(row => row.source_id)), salt = await markSalt(ctx)
  // An accented letter can be written in two ways. A mark is made from the shorter one, an older mark from what was typed.
  const erased = await Promise.all(parsed.rows.map(async ({ email }) => {
    const known = await Promise.all([...new Set([email.normalize(), email.normalize('NFD'), email])].map(spelling => addressMark(salt, spelling)))
    return known.some(mark => marks.has(mark))
  }))
  const rows = parsed.rows.filter((_, index) => !erased[index])
  return { ...parsed, rows, erased: parsed.rows.length - rows.length }
}

/** How many leads of this file are here already. */
export async function knownLeads(ctx: Context, campaign: string, plan: LeadPlan, parsed: Parsed) {
  const count = await ctx.db.prepare(
    'SELECT count(*) AS total FROM tw_move_leads WHERE campaign = ? AND namespace = ? ' +
    'AND source_id IN (SELECT value FROM json_each(?))',
  ).bind(campaign, plan.namespace, JSON.stringify(parsed.rows.map(row => row.sourceId))).first<{ total: number }>()
  if (!count) throw new Error('Missing lead count')
  return count.total
}

export async function previewLeads(ctx: Context, campaign: string, plan: LeadPlan, file: Parsed) {
  const parsed = await withoutErased(ctx, file)
  return { namespace: plan.namespace, mapping: plan.mapping, ...leadCounts(parsed, await knownLeads(ctx, campaign, plan, parsed)) }
}

export function stageLeads(ctx: Context, campaign: string, planId: string, plan: LeadPlan, parsed: Parsed) {
  return ctx.db.prepare(
    'INSERT INTO tw_move_leads (campaign, namespace, source_id, email, name, source_created_at, imported_at, actor, plan_id) ' +
    "SELECT ?, ?, json_extract(value, '$.sourceId'), json_extract(value, '$.email'), json_extract(value, '$.name'), " +
    "json_extract(value, '$.createdAt'), ?, ?, ? FROM json_each(?) WHERE true " +
    'ON CONFLICT(campaign, namespace, source_id) DO NOTHING',
  ).bind(campaign, plan.namespace, ctx.now, ctx.actor, planId, JSON.stringify(parsed.rows))
}

export function removeLeads(ctx: Context, planId: string) {
  return ctx.db.prepare("DELETE FROM tw_move_leads WHERE plan_id = ? AND email <> ''").bind(planId)
}

/** An address in every spelling the files brought. The database folds only the letters A to Z. */
async function spellings(ctx: Context, email: string) {
  const wanted = email.trim().normalize().toLowerCase()
  const { results } = await ctx.db.prepare("SELECT DISTINCT email FROM tw_move_leads WHERE email <> '' AND (lower(email) = ? OR ?)")
    .bind(wanted, /[^\x00-\x7f]/.test(wanted) ? 1 : 0).all<{ email: string }>()
  return results.map(row => row.email).filter(found => found.normalize().toLowerCase() === wanted)
}

/** The owner's own lookup by exact address, across every imported file. */
export async function importedLeads(ctx: Context, email: string) {
  const { results } = await ctx.db.prepare('SELECT campaign, namespace, email, name, source_created_at AS submitted, imported_at AS imported ' +
    "FROM tw_move_leads WHERE email IN (SELECT value FROM json_each(?)) ORDER BY source_created_at DESC LIMIT 100")
    .bind(JSON.stringify(await spellings(ctx, email))).all<{ campaign: string; namespace: string; email: string; name: string | null; submitted: string | null; imported: string }>()
  return results
}

/** A call that waits can hold a file that writes the address in accented letters of its own, or a stop as the company's tools spell it. */
const inCalls = (spellings: string[]) => [...new Set(spellings.flatMap(email =>
  [email, stopAddress(email) ?? email, ...['NFC', 'NFD'].flatMap(form => [email.normalize(form).toLowerCase(), email.normalize(form).toUpperCase()])]))]

/** Remove a person for good. Only source IDs and the address digest stay. */
export async function eraseImported(ctx: Context, email: string) {
  // The first inquiry here makes the installation's salt. A company that has just moved may have none yet.
  await ctx.db.prepare('INSERT INTO lead_reply_namespace SELECT 1, lower(hex(randomblob(32))) WHERE NOT EXISTS (SELECT 1 FROM lead_reply_namespace)').run()
  const found = await spellings(ctx, email), them = JSON.stringify(found)
  const mark = ctx.db.prepare('INSERT INTO tw_move_leads (campaign, namespace, source_id, email, imported_at, actor, plan_id) ' +
    "SELECT ?, ?, ?, '', ?, ?, plan_id FROM tw_move_leads WHERE email IN (SELECT value FROM json_each(?)) LIMIT 1 ON CONFLICT DO NOTHING")
    .bind(erasedMark.campaign, erasedMark.namespace, await addressMark(await markSalt(ctx), email.normalize()), ctx.now, ctx.actor, them)
  const erase = ctx.db.prepare("UPDATE tw_move_leads SET email = '', name = NULL, source_created_at = NULL " +
    // Many products use the address as the ID, in letters of their own.
    ", source_id = CASE WHEN instr(source_id, '@') > 0 THEN lower(hex(randomblob(32))) ELSE source_id END " +
    'WHERE email IN (SELECT value FROM json_each(?))').bind(them)
  const results = await ctx.db.batch([...await redactionStatements(ctx.db), ...await invalidateTransfersStatements(ctx.db),
    ...heldCallErasure(ctx.db, inCalls([email, ...found])), await forgetHeld(ctx.db, email), mark, erase])
  return results.at(-1)!.meta.changes
}
