import { searchPages } from '../outcomes/search.ts'
import { rankedReports } from './ranked.ts'
import { Invalid } from '../model.ts'
import type { Command, Context, Input } from '../model.ts'
import { definitions, kinds, snapshot } from './evidence.ts'
import type { Evidence } from './evidence.ts'
import { exportHistory, importApply, importPlan } from './imports.ts'
import { collector } from './providers.ts'
import type { ResolveConnection, Run } from './providers.ts'
import { digest, evidenceWrites, identify, importObservation, importReport, observations } from './store.ts'
import { panel, tracked, watch } from './tracking.ts'
import type { Panel, Watch } from './tracking.ts'
import { choice, identifier, keys, maybeUrl, number, source, text } from './validate.ts'

export { googleOrganic } from './google.ts'
export { ProviderFailure } from './providers.ts'
export type { Connection, ProviderReport, ProviderRequest, ResolveConnection } from './providers.ts'
export type { Coverage, Evidence, Snapshot } from './evidence.ts'

async function readEvidence(ctx: Context, input: Input) {
  keys(input, ['view', 'site', 'watch', 'panel', 'kind', 'provider', 'query', 'url', 'source', 'id', 'limit', 'after',
    'property', 'method', 'country', 'device'])
  const site = identifier(input, 'site')
  const watch = input.watch == null ? null : await tracked<Watch>(ctx, 'tw_search_watches', site, identifier(input, 'watch'))
  const panel = input.panel == null ? null : await tracked<Panel>(ctx, 'tw_answer_panels', site, identifier(input, 'panel'))
  const limit = number(input.limit, 'limit', 1, 100) ?? 50
  const after = input.after == null ? null : identifier(input, 'after')
  const kind = input.kind == null ? null : choice(input.kind, kinds, 'kind')
  const provider = text(input, 'provider', 160)
  const property = text(input, 'property', 2048)
  const method = text(input, 'method', 160)
  const query = text(input, 'query')
  const url = maybeUrl(input, 'url')
  const country = text(input, 'country', 3)?.toUpperCase() ?? null
  const device = text(input, 'device', 160)
  const reportSource = input.source == null ? null : source(input, 'source')
  const id = text(input, 'id', 64)
  if (watch && (query && query !== watch.query || url && watch.url && url !== watch.url ||
      country && country !== watch.country || device && device !== watch.device)) {
    throw new Invalid('Filters do not match the selected watch')
  }
  const clauses = ['site = ?']
  const bindings: (string | number)[] = [site]
  const values = [
    ['id', id],
    ["json_extract(body, '$.source')", reportSource],
    ["json_extract(body, '$.kind')", kind],
    ["json_extract(body, '$.provider')", provider],
    ["json_extract(body, '$.property')", property],
    ["json_extract(body, '$.method')", method],
    ["json_extract(body, '$.scope.query')", watch?.query ?? query],
    ["json_extract(body, '$.scope.country')", watch?.country ?? country],
    ["json_extract(body, '$.scope.device')", watch?.device ?? device],
    ["json_extract(body, '$.scope.url')", url ?? watch?.url ?? null],
    ["json_extract(body, '$.scope.promptRevision')", panel?.id ?? null],
  ]
  for (const [column, value] of values) {
    if (value === null) continue
    if (watch?.url && !url && column === "json_extract(body, '$.scope.url')") {
      clauses.push("(json_extract(body, '$.kind') = 'demand' OR " + column + ' = ?)')
    } else {
      clauses.push(column + ' = ?')
    }
    bindings.push(value)
  }
  const match = clauses.join(' AND ')
  const runClauses = ['site = ?', 'body IS NOT NULL']
  const runBindings: (string | number)[] = [site]
  for (const [path, value] of [
    ['request.watch.id', watch?.id], ['request.panel.id', panel?.id], ['request.kind', kind],
    ['provider', provider], ['source', reportSource], ['method', method], ['property', property],
  ]) {
    if (value == null) continue
    runClauses.push("json_extract(body, '$." + path + "') = ?")
    runBindings.push(value)
  }
  // A dimension can come from the returned rows instead of a request filter.
  // Also retain empty or failed runs explicitly requested for this scope.
  const requested = []
  for (const [key, value] of Object.entries({ query, url, country, device })) {
    if (value === null || id) continue
    requested.push("json_extract(body, '$.request.scope." + key + "') = ?")
    runBindings.push(value)
  }
  if (id || requested.length) {
    const returned = `EXISTS (SELECT 1 FROM json_each(tw_search_runs.body, '$.evidence')
      WHERE value IN (SELECT id FROM tw_search_evidence WHERE ${match}))`
    runClauses.push(requested.length ? '(' + requested.join(' AND ') + ' OR ' + returned + ')' : returned)
    runBindings.push(...bindings)
  }
  const pagingRuns = input.view === 'runs'
  const format = 'trowel-runs-1'
  // Fit the existing 80-character after field. The checksum detects selection
  // changes, while the scoped lookup below enforces actual membership.
  const cursor = async (anchor: string) => {
    const selection = [site, watch?.id, panel?.id, kind, provider, property, method, reportSource, query, url, country, device, id]
    return anchor + '.' + (await digest([format, selection, anchor])).slice(0, 15)
  }
  if (pagingRuns && after) {
    const anchor = after.slice(0, 64)
    if (input.after !== await cursor(anchor)) throw new Invalid('Check run cursor and filters')
    const row = await ctx.db.prepare('SELECT captured FROM tw_search_runs WHERE ' + runClauses.join(' AND ') + ' AND id = ?')
      .bind(...runBindings, anchor).first<{ captured: string }>()
    if (!row) throw new Invalid('Run cursor not found', 404)
    runClauses.push('(captured, id) < (?, ?)')
    runBindings.push(row.captured, anchor)
  }
  const page = await ctx.db.prepare('SELECT body FROM tw_search_runs WHERE ' + runClauses.join(' AND ') +
    ' ORDER BY captured DESC, id DESC LIMIT ?').bind(...runBindings, pagingRuns ? limit + 1 : limit).all<{ body: string }>()
  const runs = page.results.slice(0, limit).map(row => JSON.parse(row.body) as Run)
  if (pagingRuns) {
    return { format, site, runs, next: page.results.length > limit ? await cursor(runs.at(-1)!.id) : null }
  }

  if (after) {
    const anchor = await ctx.db.prepare('SELECT captured FROM tw_search_evidence WHERE site = ? AND id = ?')
      .bind(site, after).first<{ captured: string }>()
    if (!anchor) throw new Invalid('Evidence cursor not found', 404)
    clauses.push('(captured, id) < (?, ?)')
    bindings.push(anchor.captured, after)
  }
  const result = await ctx.db.prepare('SELECT body FROM tw_search_evidence WHERE ' + clauses.join(' AND ') +
    ' ORDER BY captured DESC, id DESC LIMIT ?').bind(...bindings, limit + 1).all<{ body: string }>()
  const evidence = result.results.slice(0, limit).map(row => JSON.parse(row.body) as Evidence)
  return { evidence, runs, definitions, watch, panel,
    next: result.results.length > limit ? evidence.at(-1)!.id : null }
}

async function recordAnswer(ctx: Context, input: Input) {
  const { site: _site, ...row } = input
  const site = identifier(input, 'site')
  if (row.kind !== undefined && row.kind !== 'answer') throw new Invalid('Check kind')
  const record = snapshot({ ...row, kind: 'answer' }, site)
  if (record.kind !== 'answer' || !record.scope.promptRevision) throw new Invalid('Check prompt revision')
  const panel = await tracked<Panel>(ctx, 'tw_answer_panels', site, record.scope.promptRevision)
  if (record.scope.country !== panel.country || record.scope.language !== panel.language ||
      !record.scope.query || !panel.questions.includes(record.scope.query)) {
    throw new Invalid('Sample does not match the panel revision')
  }
  const evidence = await identify(record, ctx.actor)
  await ctx.db.batch(await evidenceWrites(ctx, [evidence]))
  const stored = await ctx.db.prepare('SELECT body FROM tw_search_evidence WHERE site = ? AND id = ?')
    .bind(site, evidence.id).first<{ body: string }>()
  return JSON.parse(stored!.body) as Evidence
}

export function createObservationCommands(resolve?: ResolveConnection): Record<string, Command> {
  return {
    'search.snapshot_import': importObservation,
    'search.report_import': importReport,
    'search.observations': async (ctx, input) => {
      if (input.view === 'pages') return searchPages(ctx, input)
      if (input.view === 'ranked') return rankedReports(ctx, input)
      return input.view === 'evidence' || input.view === 'runs' ? readEvidence(ctx, input) : observations(ctx, input)
    },
    'search.sync': collector('search', resolve),
    'search.import_plan': importPlan,
    'search.import_apply': importApply,
    'search.export': exportHistory,
    'query.watch': watch,
    'query.measure': collector('query', resolve),
    'answer.panel_revise': panel,
    'answer.sample': collector('answer', resolve),
    'answer.record_observation': recordAnswer,
  }
}

export const commands: Record<string, Command> = createObservationCommands()
