import { field, Invalid, type Context } from '../model.ts'
import { date, encoder, object, sha256, string } from './input.ts'

interface Mapping {
  sourceId: string
  email: string
  name: string | null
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
  unmappedColumns: number
  rejected: { row: number; reason: string }[]
}

function csvText(value: unknown): string {
  const csv = string(value, 'lead CSV', 512_000)
  if (encoder.encode(csv).length > 512_000) throw new Invalid('Lead CSV exceeds the size limit', 413)
  return csv
}

export async function readLeadPlan(value: unknown): Promise<{ plan: LeadPlan; parsed: Parsed }> {
  const input = object(value, 'leads')
  const columns = object(input.mapping, 'lead mapping')
  const mapping = {
    sourceId: field(columns, 'sourceId', 150),
    email: field(columns, 'email', 150),
    name: columns.name == null ? null : field(columns, 'name', 150),
    createdAt: columns.createdAt == null ? null : field(columns, 'createdAt', 150),
  }
  const namespace = field(input, 'namespace', 100)
  const csv = csvText(input.csv)
  return { plan: { namespace, mapping, sha256: await sha256(csv) }, parsed: parse(csv, mapping) }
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

function timestamp(value: string): boolean {
  return date(value) || (date(value.slice(0, 10)) &&
    /T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    value[10] === 'T' && Number.isFinite(Date.parse(value)))
}

function unsafe(value: string): boolean {
  return /^[=+\-@＝＋－＠]/u.test(value.trim()) || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(value)
}

function parse(csv: string, mapping: Mapping): Parsed {
  const input = records(csv)
  const first = input.next()
  if (first.done) throw new Invalid('Lead CSV needs a header')
  const headers = first.value.cells.map(value => value.trim())
  if (headers.some(value => !value) || new Set(headers).size !== headers.length) throw new Invalid('Use unique CSV headers')
  const columns = [mapping.sourceId, mapping.email, mapping.name, mapping.createdAt]
  const mapped = columns.filter((column): column is string => column !== null)
  if (new Set(mapped).size !== mapped.length || mapped.some(column => !headers.includes(column))) {
    throw new Invalid('Map each lead field to a distinct CSV header')
  }
  const indexes = columns.map(column => column === null ? -1 : headers.indexOf(column))
  const result: Parsed = { rows: [], total: 0, duplicatesInFile: 0, unmappedColumns: headers.length - mapped.length, rejected: [] }
  const seen = new Set<string>()
  for (const { line, cells } of input) {
    if (++result.total > 1000) throw new Invalid('Lead CSV is limited to 1000 data rows')
    const values = indexes.map(index => cells[index] ?? '')
    const [sourceId, email, name, createdAt] = values.map(value => value.trim())
    let reason: string | undefined
    if (cells.length !== headers.length) reason = 'Column count does not match the header'
    else if (values.some(unsafe)) reason = 'Mapped value contains a formula prefix or control character'
    else if (!sourceId || sourceId.length > 200) reason = 'Invalid source ID'
    else if (email.length > 254 || !/^[^\s@<>(),;:"\\[\]]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)) reason = 'Invalid email'
    else if (name.length > 300) reason = 'Name exceeds the limit'
    else if (createdAt && !timestamp(createdAt)) reason = 'Invalid source date'
    if (reason) result.rejected.push({ row: line, reason })
    else if (seen.has(sourceId)) result.duplicatesInFile++
    else {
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
    rejectedCount: parsed.rejected.length,
    rejected: parsed.rejected,
    unmappedColumns: parsed.unmappedColumns,
    outboundDelivery: false,
  }
}

export async function previewLeads(ctx: Context, campaign: string, plan: LeadPlan, parsed: Parsed) {
  const count = await ctx.db.prepare(
    'SELECT count(*) AS total FROM tw_move_leads WHERE campaign = ? AND namespace = ? ' +
    'AND source_id IN (SELECT value FROM json_each(?))',
  ).bind(campaign, plan.namespace, JSON.stringify(parsed.rows.map(row => row.sourceId))).first<{ total: number }>()
  if (!count) throw new Error('Missing lead count')
  return { namespace: plan.namespace, mapping: plan.mapping, ...leadCounts(parsed, count.total) }
}

export function stageLeads(ctx: Context, campaign: string, planId: string, plan: LeadPlan, parsed: Parsed) {
  return ctx.db.prepare(
    'INSERT INTO tw_move_leads (campaign, namespace, source_id, email, name, source_created_at, imported_at, actor, plan_id) ' +
    "SELECT ?, ?, json_extract(value, '$.sourceId'), json_extract(value, '$.email'), json_extract(value, '$.name'), " +
    "json_extract(value, '$.createdAt'), ?, ?, ? FROM json_each(?) WHERE true " +
    'ON CONFLICT(campaign, namespace, source_id) DO NOTHING',
  ).bind(campaign, plan.namespace, ctx.now, ctx.actor, planId, JSON.stringify(parsed.rows))
}
