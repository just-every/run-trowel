import { Invalid } from '../model.ts'
import type { Context, Input } from '../model.ts'
import { canHaveValues, coverage, definitions, provenance, scope, snapshot } from './evidence.ts'
import type { Coverage, Method, Scope } from './evidence.ts'
import { digest, evidenceWrites, identify } from './store.ts'
import { tracked } from './tracking.ts'
import type { Panel, Watch } from './tracking.ts'
import { choice, identifier, keys, list, number, object, source, window } from './validate.ts'

export const providerRowLimit = 20
const syncKinds = ['organic', 'google_ai', 'bing_ai', 'referral'] as const
const queryKinds = ['serp', 'demand'] as const
type CollectKind = typeof syncKinds[number] | typeof queryKinds[number] | 'answer'

export interface ProviderRequest {
  site: string
  kind: CollectKind
  start: string
  end: string
  dimensions: string[]
  metrics: string[]
  scope: Partial<Scope>
  watch: Watch | null
  panel: Panel | null
  rowLimit: number
}

export interface ProviderReport {
  coverage: Coverage
  costUsd?: number | null
  rows: {
    start?: string
    end?: string
    scope?: Partial<Scope>
    coverage?: Coverage
    metrics: Input
  }[]
}

// Resolve current grants server-side for the named site and actor. The reader owns credential
// custody, translates scopes faithfully, and honors the supplied abort signal.
export interface Connection {
  site: string
  provider: string
  property?: string
  source: string
  method: Method
  kinds: readonly CollectKind[]
  urlPrefixes?: readonly string[]
  model?: string
  read(request: ProviderRequest, signal: AbortSignal): Promise<ProviderReport>
}
export type ResolveConnection = (ctx: Context, site: string, id: string) => Promise<Connection | null>

export class ProviderFailure extends Error {
  readonly state: 'quota' | 'unauthorized' | 'unavailable' | 'unsupported'

  constructor(state: ProviderFailure['state']) {
    super(state)
    this.state = state
  }
}

export interface Run {
  id: string
  request: ProviderRequest
  connection: string | null
  provider: string | null
  property: string | null
  method: Method | null
  source: string | null
  model: string | null
  actor: string
  capturedAt: string
  coverage: Coverage
  rows: number
  evidence: string[]
  costUsd: number | null
  sampledQuestions: number | null
  questionsWithoutSamples: string[]
}

function status(state: Coverage['state'], note: string): Coverage {
  return { state, note, freshThrough: null }
}

const failures = {
  quota: 'The provider reported a quota or rate limit',
  unauthorized: 'The provider did not authorize the configured access',
  unavailable: 'The provider read did not complete',
  unsupported: 'The connected provider does not support this reporting scope',
}

function scopedUrl(value: string, connection: Connection) {
  if (!connection.urlPrefixes?.length) return true
  const actual = new URL(value)
  return connection.urlPrefixes.some(value => {
    const prefix = new URL(value)
    const path = prefix.pathname
    return actual.origin === prefix.origin && (actual.pathname === path ||
      actual.pathname.startsWith(path.endsWith('/') ? path : path + '/'))
  })
}

function readDimensions(input: Input, kind: CollectKind) {
  return (input.dimensions == null ? [] : list(input.dimensions, 'dimensions', 5))
    .map(value => choice(value, [...definitions[kind].dimensions, 'date'], 'dimension'))
    .filter((value, index, all) => all.indexOf(value) === index)
}

function requestedScope(input: Input, kind: CollectKind) {
  const raw = object(input.scope ?? {}, 'scope')
  const values = scope(raw, kind)
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)) as Partial<Scope>
}

async function collectRequest(ctx: Context, input: Input, mode: 'search' | 'query' | 'answer'): Promise<ProviderRequest> {
  const site = identifier(input, 'site')
  const common = ['site', 'connection', 'operation', 'start', 'end']
  const dates = window(input)
  if (Date.parse(dates.end) - Date.parse(dates.start) > 365 * 86400_000) throw new Invalid('Request at most 366 days')
  let kind: CollectKind
  let filters: Partial<Scope>
  let watch = null
  let panel = null
  let dimensions: string[] = []
  let metrics: string[] = []
  if (mode === 'search') {
    keys(input, [...common, 'kind', 'dimensions', 'scope', 'metrics'])
    kind = choice(input.kind, syncKinds, 'kind')
    dimensions = readDimensions(input, kind)
    metrics = list(input.metrics ?? [], 'metrics', 10).map(value => choice(value, Object.keys(definitions[kind].metrics), 'metric'))
    filters = requestedScope(input, kind)
  } else if (mode === 'query') {
    keys(input, [...common, 'watch', 'kind'])
    kind = choice(input.kind ?? 'serp', queryKinds, 'kind')
    watch = await tracked<Watch>(ctx, 'tw_search_watches', site, identifier(input, 'watch'))
    filters = { query: watch.query, country: watch.country, device: watch.device }
    if (kind === 'serp' && watch.url) filters.url = watch.url
  } else {
    keys(input, [...common, 'panel'])
    kind = 'answer'
    panel = await tracked<Panel>(ctx, 'tw_answer_panels', site, identifier(input, 'panel'))
    filters = { country: panel.country, language: panel.language, promptRevision: panel.id }
  }
  return { site, kind, ...dates, dimensions, metrics, scope: filters, watch, panel, rowLimit: providerRowLimit }
}

async function report(connection: Connection, request: ProviderRequest): Promise<ProviderReport> {
  try {
    const result = await connection.read(request, AbortSignal.timeout(15_000))
    const summary = coverage(result.coverage)
    if (!Array.isArray(result.rows)) throw new Invalid('Check provider rows')
    const rows = result.rows.slice(0, providerRowLimit)
    if (!canHaveValues(summary.state) && rows.length) throw new Invalid('Check provider coverage')
    const costUsd = number(result.costUsd, 'costUsd', 0, Number.MAX_SAFE_INTEGER, false)
    if (result.rows.length > providerRowLimit) {
      const note = [summary.note, 'Only the bounded first rows were loaded'].filter(Boolean).join('. ').slice(0, 500)
      return { coverage: { ...summary, state: summary.state === 'late' ? 'late' : 'partial', note }, costUsd, rows }
    }
    if (rows.length === 0 && summary.state === 'reported') {
      return { coverage: { ...summary, state: 'empty', note: 'The provider returned no rows for the requested scope' }, costUsd, rows }
    }
    return { coverage: summary, costUsd, rows }
  } catch (error) {
    const state = error instanceof ProviderFailure ? error.state : 'unavailable'
    return { coverage: status(state, failures[state]), rows: [] }
  }
}

function checkedScope(row: unknown, request: ProviderRequest, connection: Connection) {
  const data = requestedScope({ scope: row }, request.kind)
  const filters = { ...request.scope }
  if (request.kind === 'answer') filters.model = connection.model
  for (const key of Object.keys(filters) as (keyof Scope)[]) {
    if (data[key] != null && data[key] !== filters[key]) throw new Invalid('Provider row outside requested scope')
  }
  const scope = { ...data, ...filters }
  if (request.dimensions.some(key => key !== 'date' && !scope[key as keyof Scope])) {
    throw new Invalid('Provider row missing a requested dimension')
  }
  if (scope.url && !scopedUrl(scope.url, connection)) throw new Invalid('Provider row outside connected site scope')
  if (request.panel && (!scope.query || !request.panel.questions.includes(scope.query))) {
    throw new Invalid('Provider row outside requested panel')
  }
  return scope
}

export function collector(mode: 'search' | 'query' | 'answer', resolve?: ResolveConnection) {
  return async (ctx: Context, input: Input) => {
    if (mode === 'search' && typeof input.kind === 'string' && syncKinds.some(kind => kind === input.kind)) {
      const kind = choice(input.kind, syncKinds, 'kind')
      const dimensions = [...definitions[kind].dimensions, 'date']
      const metrics = Object.keys(definitions[kind].metrics)
      if (list(input.metrics ?? [], 'metrics', 10).some(value => typeof value !== 'string' || !metrics.includes(value)) ||
          list(input.dimensions ?? [], 'dimensions', 5).some(value => typeof value !== 'string' || !dimensions.includes(value)) ||
          Object.keys(object(input.scope ?? {}, 'scope')).some(value => !definitions[kind].dimensions.includes(value))) {
        return { coverage: status('unsupported', 'Requested dimensions or metrics are outside this reporting scope'), availableDimensions: dimensions, availableMetrics: metrics }
      }
    }
    const request = await collectRequest(ctx, input, mode)
    const operation = identifier(input, 'operation')
    const connectionId = input.connection == null ? null : identifier(input, 'connection')
    const signature = await digest([request, connectionId])
    const { site, kind } = request
    const id = await digest(['run', site, ctx.actor, operation])
    const reserve = await ctx.db.prepare('INSERT INTO tw_search_runs (id, site, captured, request) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
      .bind(id, site, ctx.now, signature).run()
    if (reserve.meta.changes === 0) {
      const saved = await ctx.db.prepare('SELECT request, body FROM tw_search_runs WHERE id = ?').bind(id)
        .first<{ request: string, body: string | null }>()
      if (!saved || saved.request !== signature) throw new Invalid('Operation already used with different inputs', 409)
      if (!saved.body) return { id, coverage: status('unavailable', 'This operation is pending or its outcome is unknown') }
      return JSON.parse(saved.body) as Run
    }

    let connection: Connection | null = null
    let result: ProviderReport = { coverage: status('unavailable', 'No authorized connection for this site'), rows: [] }
    try {
      if (connectionId && resolve) {
        const candidate = await resolve(ctx, site, connectionId)
        if (candidate?.site === site && candidate.kinds.includes(kind)) {
          const metadata = provenance(candidate as unknown as Input, kind)
          const model = candidate.model == null ? undefined : source({ model: candidate.model }, 'model')
          connection = {
            ...candidate, provider: metadata.provider, method: metadata.method,
            property: metadata.property ?? undefined, source: metadata.source, model, read: candidate.read.bind(candidate),
          }
        } else if (candidate?.site === site) {
          result.coverage = status('unsupported', failures.unsupported)
        }
      }
      if (connection) {
        if (kind === 'answer' && !connection.model ||
            request.scope.url && !scopedUrl(request.scope.url, connection)) {
          result.coverage = status('unsupported', failures.unsupported)
        } else {
          result = await report(connection, request)
        }
      }
    } catch {
      result.coverage = status('unavailable', 'Connection state could not be resolved')
    }

    const records = []
    const observed = new Set<string>()
    // A malformed response cannot publish partial or out-of-scope data.
    if (connection) {
      try {
        const rowSource = {
          provider: connection.provider, method: connection.method, property: connection.property,
          source: connection.source, collector: ctx.actor, capturedAt: ctx.now,
        }
        for (const row of result.rows) {
          const dates = window({ start: row.start ?? request.start, end: row.end ?? request.end })
          if (dates.start < request.start || dates.end > request.end ||
              request.dimensions.includes('date') && dates.start !== dates.end) {
            throw new Invalid('Provider row outside requested dates')
          }
          const scope = checkedScope(row.scope, request, connection)
          const record = snapshot({
            ...rowSource, ...dates, kind, scope, coverage: row.coverage ?? result.coverage, metrics: row.metrics,
          }, site)
          if (record.kind === 'answer' && canHaveValues(record.coverage.state) &&
              (record.metrics.mentions !== null || record.metrics.citations !== null)) {
            const question = record.scope.query!
            if (observed.has(question)) throw new Invalid('Provider returned multiple samples for a question')
            observed.add(question)
          }
          records.push(await identify(record, ctx.actor, id))
        }
      } catch {
        records.length = 0
        observed.clear()
        result.coverage = status('unavailable', 'Provider rows did not match the declared evidence scope')
      }
    }
    const questionsWithoutSamples = request.panel?.questions.filter(question => !observed.has(question)) ?? []
    if (questionsWithoutSamples.length && result.coverage.state === 'reported') {
      result.coverage = { ...result.coverage, state: 'partial', note: 'Some panel questions have no observed sample' }
    }
    const evidence = [...new Set(records.map(record => record.id))]
    const run: Run = {
      id, request, connection: connectionId,
      provider: connection?.provider ?? null, property: connection?.property ?? null,
      method: connection?.method ?? null, source: connection?.source ?? null, model: connection?.model ?? null,
      actor: ctx.actor, capturedAt: ctx.now, coverage: result.coverage, rows: evidence.length, evidence,
      costUsd: result.costUsd ?? null, sampledQuestions: request.panel ? observed.size : null, questionsWithoutSamples,
    }
    const statements = await evidenceWrites(ctx, records)
    statements.push(ctx.db.prepare('UPDATE tw_search_runs SET body = ? WHERE id = ?').bind(JSON.stringify(run), id))
    await ctx.db.batch(statements)
    return run
  }
}
