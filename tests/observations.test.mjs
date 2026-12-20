import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { commands, createObservationCommands, googleOrganic } from '../src/trowel/observations/index.ts'

const migration = readFileSync(new URL('../migrations/core/0021_observations.sql', import.meta.url), 'utf8')
const start = '2026-11-01'
const end = '2026-11-03'
const dates = { start, end }
const now = '2026-11-04T10:00:00.000Z'
const site = 'owned'
const url = 'https://owned.example/docs/start'
const query = 'trial software'
const reported = { state: 'reported', note: null, freshThrough: null }

function setup(t) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(migration)
  t.after(() => sqlite.close())
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql)
      const bind = (...args) => ({
        bind,
        async first() { return statement.get(...args) ?? null },
        async all() { return { results: statement.all(...args) } },
        async run() { return { meta: { changes: Number(statement.run(...args).changes) } } },
      })
      return bind()
    },
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results = []
        for (const statement of statements) results.push(await statement.run())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  const ctx = { db, actor: 'collector', now, origin: 'https://app.example' }
  return { ctx, sqlite, call: (name, input) => commands[name](ctx, input) }
}

test('imports and queries the shared Observation with real zero and missing values', async t => {
  const { call, sqlite } = setup(t)
  const input = { query, url, source: 'GSC export', capturedAt: now, ...dates, impressions: null, clicks: 0, coverage: 'Sparse' }
  const first = await call('search.snapshot_import', input)
  assert.deepEqual(first, { id: first.id, ...input })
  assert.deepEqual(await call('search.snapshot_import', { ...input }), first)
  assert.deepEqual(await call('search.observations', { query }), [first])
  assert.deepEqual(await call('search.observations', { query: 'other' }), [])
  assert.equal(sqlite.prepare('SELECT body FROM tw_observations WHERE id = ?').get(first.id).body, JSON.stringify(first))
  await assert.rejects(call('search.snapshot_import', { ...input, url: 'https://owned.example/?access_token=example' }), /url/)
})

test('scoped Google organic sync keeps dated position, coverage and one projection per row', async t => {
  const { ctx, call } = setup(t)
  let calls = 0
  const google = googleOrganic({
    site, property: 'sc-domain:owned.example', source: 'https://search.google.com/search-console',
    urlPrefixes: ['https://owned.example/docs'], accessToken: async () => 'synthetic-placeholder',
    fetch: async (endpoint, request) => {
      calls++
      assert.equal(endpoint, 'https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Aowned.example/searchAnalytics/query')
      assert.equal(request.redirect, 'error')
      const body = JSON.parse(request.body)
      assert.deepEqual(body.dimensions, ['query', 'page', 'date'])
      assert.equal(body.dimensionFilterGroups[0].filters[0].dimension, 'page')
      return Response.json({
        metadata: { first_incomplete_date: end },
        rows: [{ keys: [query, calls === 3 ? 'https://outside.example/page' : url, end],
          clicks: 0, impressions: 8, position: 3.9, ctr: 0 }],
      })
    },
  })
  const sync = createObservationCommands(async () => google)['search.sync']
  const request = { site, connection: 'gsc', kind: 'organic', operation: 'organic-first', dimensions: ['query', 'url', 'date'], ...dates }
  const run = await sync(ctx, request)
  assert.equal(run.coverage.state, 'late')
  assert.equal(run.coverage.freshThrough, '2026-11-02')
  assert.deepEqual(await sync(ctx, request), run)
  await assert.rejects(sync(ctx, { ...request, start: '2026-11-02' }), error => error.status === 409)
  assert.equal(calls, 1)
  ctx.now = '2026-11-05T10:00:00.000Z'
  assert.deepEqual((await sync(ctx, { ...request, operation: 'organic-next' })).evidence, run.evidence)
  assert.equal((await sync(ctx, { ...request, site: 'another' })).coverage.state, 'unavailable')
  assert.equal((await sync(ctx, { ...request, operation: 'outside', scope: { url: 'https://owned.example/docs-other' } })).coverage.state, 'unsupported')
  assert.equal(calls, 2)
  assert.equal((await sync(ctx, { ...request, operation: 'mis-scoped-response' })).coverage.state, 'unavailable')
  const history = await call('search.observations', { view: 'evidence', site, query })
  assert.equal(history.evidence.length, 1)
  assert.equal(history.evidence[0].metrics.averagePosition, 3.9)
  assert.deepEqual((await call('search.observations', { query })).map(row => row.id), run.evidence)
  assert.doesNotMatch(JSON.stringify(history), /synthetic-placeholder/)
})

test('preserves unsupported AI dimensions and quota, authorization and empty coverage', async t => {
  const { ctx, call } = setup(t)
  const unknown = await call('search.sync', { site, kind: 'google_ai', dimensions: ['query'], metrics: ['averagePosition'] })
  assert.equal(unknown.coverage.state, 'unsupported')
  assert.deepEqual(unknown.availableDimensions, ['url', 'country', 'date'])
  const replies = [
    new Response(null, { status: 429 }), new Response(null, { status: 401 }), Response.json({}),
    Response.json({ rows: Array.from({ length: 21 }, (_, index) => ({ keys: [], clicks: index })) }),
  ]
  const organic = googleOrganic({
    site, property: 'https://owned.example/', source: 'https://search.google.com/search-console',
    accessToken: async () => 'synthetic-placeholder', fetch: async () => replies.shift(),
  })
  const sync = createObservationCommands(async () => organic)['search.sync']
  for (const [index, state] of ['quota', 'unauthorized', 'empty'].entries()) {
    const run = await sync(ctx, { site, connection: 'gsc', kind: 'organic', operation: 'status-' + index, ...dates })
    assert.equal(run.coverage.state, state)
    assert.deepEqual(run.evidence, [])
  }
  const bounded = await sync(ctx, { site, connection: 'gsc', kind: 'organic', operation: 'bounded', ...dates })
  assert.equal(bounded.coverage.state, 'partial')
  assert.equal(bounded.rows, 20)
  const ai = createObservationCommands(async () => ({
    site, provider: 'google', property: 'sc-domain:owned.example', kinds: ['google_ai'], method: 'vane', source: 'vane-ai-map',
    async read() {
      return { coverage: { state: 'partial', note: 'Page rows only', freshThrough: null },
        rows: [{ scope: { url, country: 'USA' }, metrics: { clicks: 0, impressions: 3 } }] }
    },
  }))
  await ai['search.sync'](ctx, { site, kind: 'google_ai', connection: 'ai', operation: 'ai-latest', ...dates, dimensions: ['url', 'country'] })
  const history = await call('search.observations', { view: 'evidence', site, kind: 'google_ai' })
  assert.deepEqual(history.evidence[0].metrics, { clicks: 0, impressions: 3, ctr: null })
  assert.equal(history.evidence[0].method, 'vane')
})

test('stages mapped imports, applies real rows once and keeps each source definition', async t => {
  const { call } = setup(t)
  const defaults = { method: 'export', source: 'company-owned-export', ...dates, capturedAt: now, coverage: reported }
  const rank = {
    site, kind: 'serp', attachment: 'ahrefs-file', defaults: { ...defaults, provider: 'ahrefs' },
    mapping: { 'scope.query': 'Keyword', 'scope.country': 'Country', 'scope.device': 'Device',
      'metrics.rank': 'Position', 'scope.url': 'URL', source: 'Report' },
    rows: [
      { Keyword: query, Country: 'US', Device: 'desktop', Position: '6', URL: url, Report: 'historical-rank', Other: 'unmapped' },
      { Keyword: query, Country: 'US', Device: 'desktop', Position: 'invalid', URL: url, Report: 'historical-rank' },
    ],
  }
  const plan = await call('search.import_plan', rank)
  assert.equal(plan.accepted, 1)
  assert.deepEqual(plan.unsupported, ['Other'])
  assert.deepEqual(plan.rejected.map(row => row.row), [2])
  assert.equal(plan.rows[0].source, 'historical-rank')
  const apply = { site, plan: plan.id }
  await assert.rejects(call('search.import_apply', { ...apply, site: 'other' }), error => error.status === 404)
  assert.equal((await call('search.import_apply', apply)).inserted, 1)
  assert.equal((await call('search.import_apply', apply)).duplicates, 1)
  assert.equal((await call('search.import_plan', rank)).duplicates, 1)
  for (const row of [
    { kind: 'audit', provider: 'semrush', scope: { url }, metrics: { issue: 'Missing heading' } },
    { kind: 'bing_ai', provider: 'bing', property: 'owned.example', scope: { url }, metrics: { citationCount: 4 } },
    { kind: 'answer', provider: 'peec', collector: 'recorded collector',
      scope: { query, country: 'US', language: 'en', model: 'surface-a', promptRevision: 'external-panel-v1' },
      metrics: { mentions: true, citations: [] } },
  ]) {
    const { kind, provider, property, collector, scope, metrics } = row
    const preview = await call('search.import_plan', { site, kind, attachment: provider + '-file',
      defaults: { ...defaults, provider, property, collector }, rows: [{ scope, metrics }] })
    assert.equal((await call('search.import_apply', { site, plan: preview.id })).inserted, 1)
  }
  const archive = await call('search.export', { site, section: 'evidence' })
  assert.deepEqual(archive.records.map(({ body }) => body.kind).sort(), ['answer', 'audit', 'bing_ai', 'serp'])
  assert.equal(archive.records.find(({ body }) => body.kind === 'serp').body.metrics.rank, 6)
  assert.match(archive.records.find(({ body }) => body.kind === 'bing_ai').body.source, /export/)
})

test('watches compare average position with captured rank and estimated demand by cohort', async t => {
  const { ctx, call } = setup(t)
  const watch = await call('query.watch', { site, query, country: 'USA', device: 'mobile', url })
  const desktop = await call('query.watch', { site, query, country: 'USA', device: 'desktop', url })
  assert.notEqual(watch.id, desktop.id)
  const configured = createObservationCommands(async (_ctx, _site, id) => id === 'rank' ? {
    site, provider: 'rank-provider', method: 'api', kinds: ['serp', 'demand'], source: 'rank-mapping',
    async read(request) {
      assert.equal(request.scope.device, 'mobile')
      return { coverage: reported, rows: [{ metrics: request.kind === 'serp' ? { rank: 5 } : { estimatedMonthlySearches: 300 } }] }
    },
  } : {
    site, provider: 'google', method: 'vane', property: 'sc-domain:owned.example', kinds: ['organic'], source: 'vane-property',
    async read() { return { coverage: reported, rows: [{ metrics: { averagePosition: 2.3 } }] } },
  })
  const input = { site, watch: watch.id, ...dates }
  const sample = await configured['query.measure'](ctx, { ...input, operation: 'rank-missing' })
  assert.equal(sample.coverage.state, 'unavailable')
  const later = { ...input, connection: 'rank' }
  await configured['query.measure'](ctx, { ...later, operation: 'sample-1' })
  await configured['query.measure'](ctx, { ...later, kind: 'demand', operation: 'sample-demand' })
  await configured['search.sync'](ctx, { site, connection: 'gsc', kind: 'organic', operation: 'cohort-organic', ...dates,
    scope: { query, url, device: 'mobile', country: 'USA' } })
  const { evidence, runs } = await call('search.observations', { view: 'evidence', site, watch: watch.id })
  const metrics = Object.assign({}, ...evidence.map(record => record.metrics))
  assert.equal(metrics.rank, 5)
  assert.equal(metrics.averagePosition, 2.3)
  assert.equal(metrics.estimatedMonthlySearches, 300)
  assert.ok(runs.some(run => run.coverage.state === 'unavailable'))
  const selection = { view: 'runs', site, watch: watch.id, limit: 2 }
  const first = await call('search.observations', selection)
  const last = await call('search.observations', { ...selection, after: first.next })
  assert.deepEqual([...first.runs, ...last.runs], runs)
  assert.equal(last.next, null)
  await assert.rejects(call('search.observations', { ...selection, device: 'desktop' }), /watch/)
  assert.deepEqual((await call('search.observations', { view: 'evidence', site, watch: desktop.id })).evidence, [])
})

test('answer revisions retain observations and distinguish a missed citation from a missing sample', async t => {
  const { ctx, call } = setup(t)
  const questions = ['Which tool?', 'Which plan?']
  const input = { site, name: 'buyers', questions, country: 'US', language: 'en' }
  const panel = await call('answer.panel_revise', input)
  const changed = await call('answer.panel_revise', { ...input, previous: panel.id, country: 'GB' })
  let count = 0
  const sample = createObservationCommands(async () => ({
    site, provider: 'allowed-api', method: 'api', source: 'configured endpoint', kinds: ['answer'], model: 'web-a',
    async read(request) {
      count++
      assert.deepEqual(request.panel.questions, questions)
      return { coverage: reported, costUsd: 0.01, rows: [{ scope: { query: questions[0] }, metrics: { mentions: true,
        citations: count === 1 ? [] : [{ url, claim: 'Has a trial' }] } }] }
    },
  }))['answer.sample']
  for (const operation of ['sample-first', 'sample-second']) {
    const request = { site, panel: panel.id, connection: 'answer-api', operation, ...dates }
    const run = await sample(ctx, request)
    assert.equal(run.coverage.state, 'partial')
    assert.equal(run.sampledQuestions, 1)
    assert.deepEqual(run.questionsWithoutSamples, [questions[1]])
    assert.deepEqual(await sample(ctx, request), run)
  }
  assert.equal(count, 2)
  const previous = await call('search.observations', { view: 'evidence', site, panel: panel.id })
  const selection = { view: 'runs', site, panel: panel.id, limit: 1 }
  const first = await call('search.observations', selection)
  assert.deepEqual(first.runs, previous.runs.slice(0, 1))
  await assert.rejects(call('search.observations', { ...selection, panel: changed.id, after: first.next }), /cursor/)
  assert.deepEqual(previous.evidence.map(row => row.metrics.citations.length).sort(), [0, 1])
  const entered = await call('answer.record_observation', {
    site, provider: 'operator-supplied', method: 'consensual', source: 'sample receipt', collector: 'actual observer',
    capturedAt: now, ...dates, scope: { query: questions[1], country: 'GB', language: 'en', model: 'web-b', promptRevision: changed.id },
    coverage: reported, metrics: { mentions: false, citations: [] },
  })
  const latest = await call('search.observations', { view: 'evidence', site, panel: changed.id })
  assert.deepEqual(latest.evidence, [entered])
  assert.equal(entered.collector, 'actual observer')
  assert.equal(entered.recordedBy, ctx.actor)
})
