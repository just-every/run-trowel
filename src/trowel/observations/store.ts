import { run } from '../write.ts'
import { Invalid, field } from '../model.ts'
import type { Context, Input, Observation } from '../model.ts'
import { instant, keys, maybeUrl, number, source, text, url, window } from './validate.ts'
import type { Evidence, Snapshot } from './evidence.ts'

export async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

const observationFields = ['query', 'url', 'source', 'capturedAt', 'start', 'end', 'impressions', 'clicks', 'coverage']

function observationBody(input: Input): Omit<Observation, 'id'> {
  keys(input, observationFields)
  for (const key of observationFields) {
    if (!(key in input) || input[key] === undefined) throw new Invalid('Check ' + key)
  }
  instant(input.capturedAt)
  return {
    query: input.query === '' ? '' : field(input, 'query'),
    url: url(field(input, 'url', 2048), 'url'),
    source: source(input, 'source'),
    capturedAt: input.capturedAt as string,
    ...window(input),
    impressions: number(input.impressions, 'impressions'),
    clicks: number(input.clicks, 'clicks'),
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
