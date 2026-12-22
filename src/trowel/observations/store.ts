import { run, write } from '../write.ts'
import { Invalid, field } from '../model.ts'
import type { Context, Input, Observation } from '../model.ts'
import { instant, keys, list, maybeUrl, number, object, source, text, url, window } from './validate.ts'
import type { Evidence, Snapshot } from './evidence.ts'

export async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

// Search Console shows and exports at most 1,000 rows of a table. Leave room for its totals.
export const reportRowLimit = 1100
const observationFields = ['query', 'url', 'source', 'capturedAt', 'start', 'end', 'impressions', 'clicks', 'coverage']

// An empty query or url is a part the report did not name.
function observationBody(input: Input, named = true): Omit<Observation, 'id'> {
  keys(input, [...observationFields, 'position'])
  for (const key of observationFields) {
    if (!(key in input) || input[key] === undefined) throw new Invalid('Check ' + key)
  }
  instant(input.capturedAt)
  const position = number(input.position, 'position', 1, Number.MAX_SAFE_INTEGER, false)
  return {
    query: input.query === '' ? '' : field(input, 'query'),
    url: input.url === '' && !named ? '' : url(field(input, 'url', 2048), 'url'),
    source: source(input, 'source'),
    capturedAt: input.capturedAt as string,
    ...window(input),
    impressions: number(input.impressions, 'impressions'),
    clicks: number(input.clicks, 'clicks'),
    ...(position !== null && { position }),
    coverage: field(input, 'coverage'),
  }
}

export function observationInsert(ctx: Context, record: Observation) {
  return ctx.db.prepare('INSERT INTO tw_observations (id, body) VALUES (?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(record.id, JSON.stringify(record))
}

// Both kinds of observations are immutable and addressed by their content.
export async function saveObservation(ctx: Context, record: Observation) {
  if (await ctx.db.prepare('SELECT 1 FROM tw_observations WHERE id=?').bind(record.id).first()) return
  await run(ctx, observationInsert(ctx, record))
}

export async function importObservation(ctx: Context, input: Input): Promise<Observation> {
  const body = observationBody(input)
  const record = { id: await digest(['observation', body]), ...body }
  await saveObservation(ctx, record)
  return record
}

// One report is one file from one provider. Check every row before a person is asked
// to approve it, and again when it is recorded.
export async function readReport(input: Input, now: string) {
  const { rows, ...report } = input
  keys(report, ['source', 'coverage', 'capturedAt', 'start', 'end'])
  const records = new Map<string, Observation>()
  const cells = new Map<string, { row: number, id: string }>()
  const problems: string[] = []
  if (Date.parse(instant(report.capturedAt)) > Date.parse(now)) {
    throw new Invalid(`Nothing was recorded. capturedAt is later than now, ${now}. Give the time the report was read`)
  }
  for (const [index, value] of list(rows, 'rows', reportRowLimit).entries()) {
    const row = index + 1
    try {
      const entry = object(value, 'row')
      keys(entry, ['query', 'url', 'impressions', 'clicks', 'position', 'start', 'end'])
      const body = observationBody({ query: '', url: '', ...report, ...entry }, false)
      if (body.end > new Date(body.capturedAt).toISOString().slice(0, 10)) throw new Invalid('end is after capturedAt, so the report cannot cover it yet')
      const id = await digest(['observation', body])
      const cell = JSON.stringify([body.query, body.url, body.start, body.end])
      const other = cells.get(cell)
      if (other && other.id !== id) {
        throw new Invalid(`same query, page and dates as row ${other.row} with other counts. Send each device or market as its own report with its own coverage`)
      }
      cells.set(cell, { row, id })
      records.set(id, { id, ...body })
    } catch (error) {
      if (!(error instanceof Invalid)) throw error
      problems.push(`Row ${row}: ${error.message}.`)
    }
  }
  if (problems.length) {
    const more = problems.length - 10
    throw new Invalid('Nothing was recorded. ' + problems.slice(0, 10).join(' ') + (more > 0 ? ` ${more} more rows have problems.` : ''))
  }
  if (!records.size) throw new Invalid('Supply report rows')
  const dates = [...records.values()]
  return { records, rows: cells.size, start: dates.map(row => row.start).sort()[0]!, end: dates.map(row => row.end).sort().at(-1)! }
}

// Every row is recorded or none is, so a correction can be sent as the whole report again.
export async function importReport(ctx: Context, input: Input) {
  const { records, ...report } = await readReport(input, ctx.now)
  const known = await ctx.db.prepare('SELECT id FROM tw_observations WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify([...records.keys()])).all<{ id: string }>()
  for (const { id } of known.results) records.delete(id)
  // An approved write must change exactly one row, so the first new row leads and the rest follow in its transaction.
  const [first, ...rest] = records.values()
  // Every row shares one source and coverage. Bind them once: repeated for every row, long ones pass the database's 2 MB value limit.
  if (first) await write(ctx, observationInsert(ctx, first), rest.length ? [ctx.db.prepare(`INSERT INTO tw_observations (id, body)
    SELECT json_extract(value,'$.id'), json_replace(value,'$.source',?,'$.coverage',?) FROM json_each(?) WHERE true ON CONFLICT(id) DO NOTHING`)
    .bind(first.source, first.coverage, JSON.stringify(rest.map(row => ({ ...row, source: '', coverage: '' }))))] : [])
  return { rows: report.rows, recorded: records.size, alreadyRecorded: known.results.length, start: report.start, end: report.end }
}

// Drafts can reopen a company quotation. Search reads, including exact IDs, cannot.
export async function draftSource(ctx: Context, id: string): Promise<Observation | null> {
  const body = await ctx.db.prepare('SELECT body FROM tw_observations WHERE id=?').bind(id).first<string>('body')
  return body ? JSON.parse(body) : null
}

export async function observations(ctx: Context, input: Input): Promise<Observation[]> {
  keys(input, ['query', 'url', 'source', 'id', 'limit', 'after', 'site', 'provider', 'kind', 'property', 'method', 'country', 'device'])
  const limit = number(input.limit, 'limit', 1, 100) ?? 100
  const after = text(input, 'after', 64)
  const where = ["json_type(o.body, '$.siteRead') IS NULL"]
  const values: (string | number)[] = []
  const filters = [
    ['o.id', text(input, 'id', 64)],
    ["json_extract(o.body, '$.query')", input.query === '' ? '' : text(input, 'query')],
    ["json_extract(o.body, '$.url')", maybeUrl(input, 'url')],
    ["json_extract(o.body, '$.source')", input.source == null ? null : source(input, 'source')],
    ['e.site', text(input, 'site', 160)],
    ["json_extract(e.body, '$.provider')", text(input, 'provider', 160)],
    ["json_extract(e.body, '$.kind')", text(input, 'kind', 160)],
    ["json_extract(e.body, '$.property')", text(input, 'property', 2048)],
    ["json_extract(e.body, '$.method')", text(input, 'method', 160)],
    ["json_extract(e.body, '$.scope.country')", text(input, 'country', 3)?.toUpperCase() ?? null],
    ["json_extract(e.body, '$.scope.device')", text(input, 'device', 160)],
  ]
  for (const [column, value] of filters) {
    if (value !== null) {
      where.push(column + ' = ?')
      values.push(value)
    }
  }
  if (after !== null) {
    where.push('o.id > ?')
    values.push(after)
  }
  const sql = 'SELECT o.body FROM tw_observations o LEFT JOIN tw_search_evidence e ON e.id=o.id WHERE ' + where.join(' AND ')
  const { results } = await ctx.db.prepare(sql + ' ORDER BY o.id LIMIT ?').bind(...values, limit).all<{ body: string }>()
  return results.map(row => JSON.parse(row.body) as Observation)
}

export async function identify(snapshot: Snapshot, actor: string, run?: string): Promise<Evidence> {
  const identity = { ...snapshot }
  if (run && snapshot.kind !== 'answer' && snapshot.kind !== 'serp') {
    identity.capturedAt = ''
    identity.collector = null
  }
  const sample = snapshot.kind === 'answer' || snapshot.kind === 'serp'
  return { id: await digest(['evidence', identity, sample ? run ?? null : null]), ...snapshot, recordedBy: actor, run: run ?? null }
}

export async function evidenceWrites(ctx: Context, records: Evidence[]) {
  const statements = []
  for (const record of records) {
    statements.push(ctx.db.prepare('INSERT INTO tw_search_evidence (id, site, captured, body) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
      .bind(record.id, record.site, record.capturedAt, JSON.stringify(record)))
  }
  for (const record of records) {
    if (record.kind !== 'organic' || !record.scope.query || !record.scope.url) continue
    const { query, url } = record.scope
    const { source, capturedAt, start, end, coverage, metrics } = record
    const flat = observationBody({
      query, url, source, capturedAt, start, end, impressions: metrics.impressions, clicks: metrics.clicks,
      coverage: [record.provider, record.method, coverage.state, coverage.note].filter(Boolean).join(' / ').slice(0, 500),
    })
    // Projection uses the evidence identity so overlapping syncs retain one row.
    statements.push(observationInsert(ctx, { id: record.id, ...flat }))
  }
  return statements
}
