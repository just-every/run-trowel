import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { installation, origin, done, code } from './agent-installation.mjs'
import { autonomousPolicy } from './agent-signing.mjs'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { createObservationCommands, googleOrganic } from '../src/trowel/observations/index.ts'

const date = i => new Date(Date.UTC(2026, 2, 1 + i)).toISOString().slice(0, 10)
const at = i => date(i) + 'T12:00:00Z'
const query = 'team trial', site = 'studio', source = 'Search Console'
const url = slug => origin + '/p/' + slug
const assertion = 'A team trial lasts one week.'
const brief = { audience: 'Teams', channel: 'Search', offer: assertion, goal: 'Trial', cta: 'Send request', href: 'lead',
  fact: { assertion, source: 'https://team.example.org/plans', capturedAt: at(-2) } }
function proposal(slug, observationId, previous = null) {
  const title = (previous ? 'Looking for ' : '') + query + '?'
  return { slug, observationId, previous, brief, rationale: 'Answer the trial question.',
    copy: { title, heading: title, answer: assertion, description: assertion, indexed: false } }
}

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'search-results-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const { adopt, tool, env, sql, get } = await installation(t, () => nativeCommands, join(dir, 'local.db'))
  await adopt(autonomousPolicy())
  const call = async (name, args) => done(await tool(name, args))
  const context = day => ({ db: env.DB, origin, actor: 'editor', now: at(day) })
  async function sync(slug, start, clicks, operation, { incomplete, scope, property = origin, now = 30 } = {}) {
    const connection = googleOrganic({ site, property, source, accessToken: async () => 'synthetic',
      fetch: async () => Response.json({ metadata: { first_incomplete_date: incomplete },
        rows: clicks.map((n, i) => ({ keys: [query, url(slug), date(start + i)],
          ...(typeof n === 'number' ? { clicks: n, impressions: 300 } : n) })) }) })
    return createObservationCommands(async () => connection)['search.sync'](context(now), {
      site, operation, connection: 'gsc', kind: 'organic', dimensions: ['query', 'url', 'date'], scope,
      start: date(start), end: date(start + clicks.length - 1),
    })
  }
  async function release(slug, day = 0, prior, observationId) {
    const ctx = context(day)
    const id = observationId ?? (await sync(slug, -1, [1], 'seed-' + slug, { now: 0 })).evidence[0]
    const { revision } = await nativeCommands['change.propose'](ctx, proposal(slug, id, prior?.revision))
    return nativeCommands['release.publish'](ctx, { revisionId: revision.id, operation: revision.id, expected: prior?.id ?? null })
  }
  return { call, tool, sync, release, sql, get, context }
}

test('a corrected URL-day changes the private edit while both observations survive replay and reopen', async t => {
  const { call, tool, sync, release, sql, get } = await setup(t)
  const a = await release('a'), b = await release('b')
  const read = page => call('campaign.results', { releaseId: page.id, days: 14 })
  const original = await sync('a', 1, [30, ...Array(13).fill(3)], 'first', { now: 16 })
  await sync('b', 1, Array(14).fill(4), 'second')
  assert.ok((await read(a)).search.window.ctr > (await read(b)).search.window.ctr)
  const corrected = await sync('a', 1, [3], 'correct')
  assert.deepEqual(await sync('a', 1, [30, ...Array(13).fill(3)], 'first'), original)
  const history = async filters => (await call('search.observations', { query, url: a.url, source, ...filters })).items
  const saved = await history({ site, provider: 'google' })
  assert.equal(saved.length, 16) // seed, fourteen days and the correction
  const raw = saved.filter(item => item.start >= date(1))
  assert.deepEqual([raw.length, raw.reduce((n, r) => n + r.clicks, 0), raw.reduce((n, r) => n + r.impressions, 0)], [15, 72, 4500])
  assert.deepEqual(await history({ limit: 1, after: saved[0].id }), [saved[1]])
  assert.equal((await history({ id: original.evidence[0] }))[0].clicks, 30)
  assert.deepEqual(await history({ source: 'other' }), [])
  assert.equal(code(await tool('search.observations', { limit: 101 })), 'invalid_arguments')

  const [left, right] = await Promise.all([read(a), read(b)])
  assert.deepEqual([left, right].map(({ search: s }) =>
    [s.reports.length, s.window.clicks, s.window.impressions, s.window.ctr]), [[14, 42, 4200, .01], [14, 56, 4200, 56/4200]])
  const target = [left, right].sort((a, b) => a.search.window.ctr - b.search.window.ctr)[0]
  assert.equal(target.current.url, a.url)
  const observationId = target.search.reports[0].id
  assert.equal(observationId, corrected.evidence[0])
  const slug = new URL(target.current.url).pathname.split('/').at(-1)
  const args = { ...proposal(slug, observationId, target.current.revisionId), idempotency_key: 'edit',
    rationale: 'Clarify the trial on the page with the lower observed click-through rate.' }
  const edit = await call('change.propose', args)
  sql.close()
  sql.open()
  assert.deepEqual(await call('change.propose', args), edit)
  const preview = await call('page.preview', { revisionId: edit.revision.id })
  assert.equal(preview.url, target.current.url)
  assert.equal(preview.revision.observation.clicks, 3)
  assert.equal(preview.revision.observation.id, observationId)
  assert.equal(preview.expected, a.id)
  assert.equal((await get('/p/a')).headers.get('X-Trowel-Release'), a.id)
  assert.deepEqual(await read(a), left)
  // A new read can confirm a value seen before the correction, reusing its immutable ID.
  const restored = await sync('a', 1, [30], 'restore', { now: 31 })
  assert.equal(restored.evidence[0], original.evidence[0])
  assert.equal((await read(a)).search.window.clicks, 69)
  assert.deepEqual(await call('page.preview', { revisionId: edit.revision.id }), preview)
})

test('late dates, backfill and other cohorts cannot move the selected window', async t => {
  const { sync, call, release, context } = await setup(t)
  const a = await release('a')
  const late = await sync('a', 1, [0, 75], 'late', { incomplete: date(2), now: 4 })
  await sync('a', 1, [70], 'mobile', { scope: { device: 'mobile' } })
  await sync('a', 1, [80], 'region', { scope: { country: 'USA' } })
  await sync('a', 1, [90], 'property', { property: 'sc-domain:trowel.test' })
  const plan = await nativeCommands['search.import_plan'](context(30), {
    site, kind: 'organic', attachment: 'bing', defaults: { provider: 'bing', method: 'export', property: origin,
      source, start: date(1), end: date(1), capturedAt: at(30), coverage: { state: 'reported' } },
    rows: [{ scope: { query, url: a.url }, metrics: { clicks: 95, impressions: 300 } }],
  })
  await nativeCommands['search.import_apply'](context(30), { site, plan: plan.id })
  assert.deepEqual((await call('search.observations', { provider: 'bing' })).items.map(r => r.clicks), [95])
  const mobile = await call('search.observations', { query, url: a.url, device: 'mobile', property: origin, method: 'api' })
  assert.deepEqual(mobile.items.map(r => r.clicks), [70])
  const evidence = await call('search.observations', { view: 'evidence', site, id: late.evidence[1], url: a.url })
  assert.equal(evidence.evidence[0].coverage.freshThrough, date(1))
  assert.deepEqual(evidence.runs.map(r => r.id), [late.id])
  const region = await call('search.observations', { view: 'evidence', site, query, url: a.url, country: 'usa' })
  assert.deepEqual(region.runs.map(r => r.evidence), [[region.evidence[0].id]])
  const read = async days => (await call('campaign.results', { releaseId: a.id, days })).search
  const early = await read(2)
  assert.deepEqual(early.reports.map(r => r.clicks), [0])
  assert.equal(early.window.limited, true)
  assert.deepEqual([early.reportedThrough, early.window.complete, early.window.ctr], [date(1), false, null])
  await sync('a', 2, [2, 3], 'final')
  for (let i = 0; i < 6; i++) await sync('a', -121 + 20*i, Array(20).fill(1), 'backfill-' + i)
  const all = await read()
  assert.deepEqual([all.truncated, all.reportedThrough], [true, date(3)])
  const selected = await read(2)
  assert.deepEqual([selected.reports.length, selected.reportedThrough, selected.window.ctr], [2, date(2), 2/600])
  const past = await nativeCommands['campaign.results'](context(5), { releaseId: a.id, days: 2 })
  assert.deepEqual(past.search.reports, early.reports)
})

test('search comparisons need matched complete dates and distinguish the source URL from the release', async t => {
  const { sync, release, call, context } = await setup(t)
  const first = await release('trial')
  const seed = await sync('trial', 1, [0], 'baseline', { now: 3 })
  const second = await release('trial', 10, first, seed.evidence[0])
  const compare = page => call('search.compare', { releaseId: page.id, previousReleaseId: first.id, days: 1 })
  const open = await nativeCommands['search.compare'](context(11), { releaseId: second.id, previousReleaseId: first.id, days: 1 })
  assert.deepEqual([open.elapsed, open.search.window.elapsed, open.searchDelta], [true, false, null])
  await sync('trial', 11, [{ clicks: 0, impressions: null }], 'missing')
  const unknown = await compare(second)
  assert.equal(unknown.previousSearch.window.ctr, 0)
  assert.deepEqual([unknown.search.window.impressions, unknown.search.window.ctr, unknown.searchDelta.ctr], [null, null, null])
  await sync('trial', 11, [{ clicks: 0, impressions: 0 }], 'zero')
  assert.equal((await compare(second)).search.window.ctr, null)
  await sync('trial', 11, [3], 'measured')
  assert.deepEqual((await compare(second)).searchDelta, { clicks: 3, impressions: 0, ctr: .01 })
  const other = await sync('other', 1, [10], 'elsewhere', { now: 3 })
  const third = await release('trial', 20, second, other.evidence[0])
  const result = await compare(third)
  assert.equal(result.scope, 'same-url')
  assert.deepEqual([result.search.scope, result.search.url, result.search.releaseUrl], ['different-url', url('other'), third.url])
  assert.equal(result.searchDelta, null)
  assert.equal(result.search.window, null)
})

test('manual windows stay whole and a late import of an older capture cannot undo a correction', async t => {
  const { call, release } = await setup(t)
  const add = (start, end, clicks, capturedAt = at(5), coverage = 'Desktop') => call('search.snapshot_import', {
    query, url: url('docs'), source, start: date(start), end: date(end), capturedAt, coverage,
    clicks, impressions: 100, idempotency_key: crypto.randomUUID(),
  })
  const seed = await add(-1, -1, 1, at(0))
  const page = await release('docs', 0, null, seed.id)
  const read = async () => (await call('campaign.results', { releaseId: page.id, days: 2 })).search
  await add(0, 1, 50)
  await add(2, 3, 50)
  await add(1, 2, 5)
  assert.deepEqual((await read()).reports.map(row => row.clicks), [5])
  await add(1, 1, 3)
  assert.equal((await read()).window.ctr, null)
  await add(2, 2, 2)
  await add(2, 2, 30, at(4))
  await add(2, 2, 40, at(6), 'Mobile')
  assert.equal((await read()).window.ctr, 5/200)
})

test('one query finds current pages on common dates outside their original release cohorts', async t => {
  const { call, tool, release, sync, context, get } = await setup(t)
  const a = await release('a'), b = await release('b', 1)
  const connection = googleOrganic({ site, property: origin, source, accessToken: async () => 'synthetic',
    fetch: async (_, request) => Response.json({ rows: JSON.parse(request.body).dimensions.includes('date') ? [
      { keys: [query, a.url, 'MOBILE', date(2)], clicks: 30, impressions: 100 },
      { keys: [query, a.url, 'MOBILE', date(3)], clicks: 1, impressions: 200 },
      { keys: [query, b.url, 'MOBILE', date(2)], clicks: 4, impressions: 100 },
      { keys: [query, b.url, 'DESKTOP', date(3)], clicks: 20, impressions: 200 },
    ] : [{ keys: [query, a.url, 'MOBILE'], clicks: 31, impressions: 300 }] }) })
  const collect = createObservationCommands(async () => connection)['search.sync']
  const request = { site, connection: 'gsc', kind: 'organic', start: date(2), end: date(3) }
  const dimensions = ['query', 'url', 'device']
  await collect(context(4), { ...request, operation: 'mixed', dimensions: [...dimensions, 'date'] })
  assert.equal((await collect(context(4), { ...request, operation: 'summary', dimensions })).rows, 1)
  const scope = { device: 'mobile' }
  const fixed = await sync('a', 2, [{ clicks: 2, impressions: 100 }], 'fix', { scope })
  await sync('a', 2, [99], 'other', { scope, property: 'sc-domain:trowel.test' })
  const filters = { view: 'pages', site, query, source, provider: 'google', property: origin, method: 'api',
    ...scope, start: date(2), end: date(3) }
  const read = args => call('search.observations', { ...filters, ...args })
  const { pages: [left, right] } = await read()
  assert.deepEqual([left.url, left.window.clicks, left.window.impressions, left.window.ctr], [a.url, 3, 300, .01])
  assert.deepEqual([right.url, right.window.complete, right.window.clicks, right.window.ctr], [b.url, false, null, null])
  const first = await read({ limit: 1 })
  assert.deepEqual(first.pages, [left])
  assert.deepEqual((await read({ after: first.next })).pages, [right])
  assert.equal(code(await tool('search.observations', { ...filters, property: undefined })), 'invalid_arguments')
  await sync('b', 3, [{ clicks: 2, impressions: null }], 'fill', { scope })
  const { window } = (await read()).pages[1]
  assert.deepEqual([window.complete, window.clicks, window.impressions, window.ctr], [true, 6, null, null])

  const id = left.reports[0].id
  assert.equal(id, fixed.evidence[0])
  const edit = await call('change.propose', { ...proposal(left.slug, id, left.revisionId), idempotency_key: 'clarify' })
  const preview = await call('page.preview', { revisionId: edit.revision.id })
  assert.deepEqual([preview.expected, preview.revision.observation.id, preview.url], [a.id, id, a.url])
  assert.equal((await get('/p/a')).headers.get('X-Trowel-Release'), left.releaseId)
})

test('one report ranks the searches to answer, then dates show what each live page brought', async t => {
  const { call, tool, release, sql } = await setup(t)
  const report = { source, coverage: 'All devices', capturedAt: at(5), start: date(1), end: date(4) }
  const row = (query, slug, impressions, clicks, position, dates) => ({ query, url: url(slug), impressions, clicks, position, ...dates })
  const rows = [row(query, 'trial', 90, 0, 14.2), row('team price', 'trial', null, 2, null), row('trial length', 'other', 400, 8, 6.5),
    row(query, 'trial', 30, 3, 4.1, { start: date(-3), end: date(0) })]
  const add = (rows, args) => tool('search.report_import', { ...report, rows, ...args, idempotency_key: crypto.randomUUID() })
  assert.equal(code(await add([...rows, row(query, 'trial', 91, 0, 14.2)])), 'invalid_arguments')
  assert.equal(code(await add([...rows, { ...rows[0], url: 'file:///private' }])), 'invalid_arguments')
  assert.equal(code(await add(rows, { capturedAt: '2099-01-01T00:00:00Z' })), 'invalid_arguments')
  assert.equal(code(await add([...rows, row(query, 'trial', 5, 0, 9, { start: date(5), end: date(6) })])), 'invalid_arguments')
  const ranked = args => call('search.observations', { view: 'ranked', start: date(1), end: date(4), ...args })
  assert.equal((await ranked()).total, 0) // one bad row records nothing
  assert.deepEqual(done(await add(rows)), { rows: 4, recorded: 4, alreadyRecorded: 0, start: date(-3), end: date(4) })
  assert.equal(done(await add(rows)).alreadyRecorded, 4)

  // A Search Console table names a query or a page, never both. Its total is more than its rows.
  const table = { coverage: 'Export', start: date(1), end: date(4) }
  assert.equal(done(await add([{ query: 'team size', impressions: 60, clicks: 2 }, { query: 'team rules', impressions: 30, clicks: 1 },
    { url: url('trial'), impressions: 95, clicks: 4 }, { impressions: 140, clicks: 5 }], table)).recorded, 4)
  const named = async by => (await ranked({ source, by })).items.filter(r => r.coverage === 'Export').map(r => [r.query, r.url, r.impressions])
  assert.deepEqual([await named(), await named('page'), await named('total')],
    [[['team size', null, 60], ['team rules', null, 30]], [[null, url('trial'), 95]], [[null, null, 140]]])
  assert.deepEqual((await ranked()).reportTotals.map(r => [r.impressions, r.clicks, r.listed]), [[140, 5, { rows: 2, impressions: 90, clicks: 3 }]])
  // The same search listed for one page is already inside its own row.
  done(await add([{ query: 'team size', url: url('trial'), impressions: 55, clicks: 2 }], table))
  assert.deepEqual((await ranked()).reportTotals.map(r => r.listed), [{ rows: 2, impressions: 90, clicks: 3 }])

  // A search without a page covers only its own detail, even across ranked pages.
  const mixed = { ...table, source: 'Colour report', end: date(2) }
  const colours = args => ranked({ source: mixed.source, ...args })
  const provider = { impressions: 120, clicks: 12 }
  const red = { query: 'red', impressions: 10, clicks: 1 }
  done(await add([provider, { query: 'blue', url: url('blue'), impressions: 90, clicks: 9 }], mixed))
  assert.deepEqual((await colours()).reportTotals[0].listed, { rows: 1, impressions: 90, clicks: 9 })
  done(await add([red], mixed))
  assert.equal(done(await add([red], mixed)).alreadyRecorded, 1)
  const bluePage = await colours({ limit: 1 })
  const redPage = await colours({ limit: 1, after: bluePage.next })
  assert.deepEqual([...bluePage.items, ...redPage.items].map(r => [r.query, r.url]), [['blue', url('blue')], ['red', null]])
  assert.deepEqual(bluePage.reportTotals, [{ ...mixed, ...provider, listed: { rows: 2, impressions: 100, clicks: 10 } }])
  assert.deepEqual(redPage.reportTotals, bluePage.reportTotals)
  done(await add([{ query: 'blue', impressions: 100, clicks: 10 }], mixed))
  assert.deepEqual((await colours()).reportTotals, [{ ...mixed, ...provider, listed: { rows: 2, impressions: 110, clicks: 11 } }])
  done(await add([{ query: 'green', url: url('green'), impressions: null, clicks: 1 }], mixed))
  assert.deepEqual((await colours()).reportTotals, [{ ...mixed, ...provider, listed: { rows: 3, impressions: null, clicks: 12 } }])
  sql.exec("DELETE FROM tw_observations WHERE json_extract(body,'$.coverage')='Export'")

  // One mistyped year must not hide the real count for good.
  await call('search.snapshot_import', { ...report, query, url: url('trial'), impressions: 9000, clicks: 0, capturedAt: '2099-01-01T00:00:00Z', idempotency_key: 'typo' })
  const first = await release('trial', 0)
  const list = await ranked()
  assert.deepEqual(list.items.map(r => [r.query, r.impressions, r.ctr, r.position, r.page?.releaseId ?? null]),
    [['trial length', 400, .02, 6.5, null], [query, 90, 0, 14.2, first.id], ['team price', null, null, null, first.id]])
  const page = await ranked({ limit: 2 })
  assert.deepEqual([page.next, (await ranked({ limit: 2, after: page.next })).items], [list.items[1].id, [list.items[2]]])
  const earlier = await ranked({ start: date(-3), end: date(0), url: url('trial'), source })
  assert.deepEqual(earlier.items.filter(r => r.query === query && r.start === date(-3)).map(r => r.position), [4.1])
  done(await add([row(query, 'trial', 95, 1, 13.9)], { capturedAt: at(6) }))
  assert.deepEqual((await ranked({ query })).items.map(r => [r.impressions, r.position]), [[95, 13.9]])

  const second = await release('trial', 3, first, list.items[1].id)
  const receipt = (page, kind, day, i = 0) => sql.prepare('INSERT INTO tw_outcome_receipts(release_id,kind,recorded_at,receipt_hash) VALUES (?,?,?,?)')
    .run(page.id, kind, Date.parse(at(day)) + i, kind + day + i)
  receipt(first, 'lead', 1)
  receipt(first, 'lead', 2)
  receipt(second, 'lead', 4)
  receipt(second, 'visit', 4)
  receipt(second, 'lead', 5)
  receipt(first, 'lead', 6) // a split can show a replaced release
  const pages = args => call('workspace.read', { view: 'pages', start: date(2), end: date(4), ...args })
  const [trial] = (await pages()).items
  assert.deepEqual([trial.counts.leads, trial.counts.visits, trial.before.leads], [2, 1, 1])
  assert.deepEqual(trial.releases.map(r => [r.releaseId, r.counts.leads]), [[first.id, 1], [second.id, 1]])
  assert.deepEqual([trial.counts.liveDays, trial.before.liveDays], [3, 1.5]) // published at noon on the second of three days
  assert.equal((await pages({ start: date(-9), end: date(-8) })).items[0].counts, null) // not live, so not zero
  assert.equal((await pages({ start: '2099-01-01', end: '2099-01-07' })).items[0].counts, null) // not begun, so not zero
  assert.deepEqual((await pages({ start: date(6), end: date(6) })).items[0].releases.map(r => [r.releaseId, r.counts.leads]), [[first.id, 1], [second.id, 0]])
  assert.equal(trial.claim.laterRead, null)
  await call('change.observe_site', { companySite: 'https://team.example.org/', question: 'What changed?', idempotency_key: 'later',
    fact: { ...brief.fact, capturedAt: at(5), assertion: 'A team trial lasts three days.' } })
  const { claim } = (await pages()).items[0]
  assert.deepEqual([claim.assertion, claim.laterRead.assertion, claim.laterRead.sameWording],
    [assertion, 'A team trial lasts three days.', false])
  assert.equal(code(await tool('workspace.read', { start: date(2) })), 'invalid_arguments')
})
