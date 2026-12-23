import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { commands, record, recordSignedGoal, summary } from '../src/trowel/outcomes/index.ts'

function fixture(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  sql.exec('CREATE TABLE tw_releases (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
  sql.exec('CREATE TABLE tw_revisions (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
  for (const name of ['0019_agent_door', '0021_observations', '0023_outcomes', '0028_business_settings', '0043_inquiry_reports', '0046_receipt_labels']) {
    sql.exec(readFileSync(new URL('../migrations/core/' + name + '.sql', import.meta.url), 'utf8'))
  }

  const db = {
    prepare(query) {
      const statement = sql.prepare(query)
      const bound = {
        bind(...args) {
          return {
            async run() {
              statement.run(...args)
              return { success: true }
            },
            async first(column) {
              const row = statement.get(...args)
              return row ? (column ? row[column] : { ...row }) : null
            },
            async all() {
              return { results: statement.all(...args) }
            },
          }
        },
      }
      return { ...bound, ...bound.bind() }
    },
  }
  const previous = {
    id: 'before', revision: 'rev-1', url: 'https://example.test/trial', digest: 'artifact-1',
    actor: 'operator', publishedAt: '2026-01-01T00:00:00Z', verifiedAt: '2026-01-01T00:01:00Z',
  }
  const release = {
    ...previous, id: 'after', revision: 'rev-2', digest: 'artifact-2',
    publishedAt: '2026-02-01T00:00:00Z', verifiedAt: '2026-02-01T00:02:00Z',
  }
  const different = { ...previous, id: 'different', url: 'https://example.test/demo' }
  for (const item of [previous, release, different]) {
    sql.prepare('INSERT INTO tw_releases (id, body) VALUES (?, ?)').run(item.id, JSON.stringify(item))
  }

  const ctx = { db, origin: 'https://example.test', actor: 'operator', now: '2026-03-01T00:00:00Z' }
  return { ctx, release, previous, different, sql }
}

test('campaign results count distinct actions and stable receipts by release', async t => {
  const { ctx, release, previous } = fixture(t)
  assert.deepEqual(await summary(ctx, release), { visits: 0, clicks: 0, leads: 0, goals: 0 })
  await Promise.all([
    record(ctx, release, 'visit', 'journey-1'),
    record(ctx, release, 'visit', 'journey-1'),
    record(ctx, release, 'click', 'journey-1'),
    record(ctx, release, 'lead', 'lead-1'),
    record(ctx, previous, 'visit', 'journey-1'),
  ])
  await assert.rejects(record(ctx, release, 'lead', 'visitor@example.test'), { status: 400 })

  const result = await commands['campaign.results'](ctx, { releaseId: release.id })
  assert.equal(result.source, 'trowel-receipts')
  assert.equal(result.coverage, 'recorded-receipts-only')
  assert.equal(result.previous, null)
  assert.deepEqual(result.current, {
    releaseId: release.id, revisionId: release.revision, url: release.url,
    publishedAt: release.publishedAt, verifiedAt: release.verifiedAt,
    counts: { visits: 1, clicks: 1, leads: 1, goals: null },
  })
  assert.deepEqual(await summary(ctx, previous), { visits: 1, clicks: 0, leads: 0, goals: 0 })
})

test('signed downstream goals are scoped and counted once across re-signing', async t => {
  const { ctx, release, previous } = fixture(t)
  const config = { secret: 'synthetic fixture string for HMAC tests only' }
  const timestamp = Date.parse(ctx.now) / 1000
  function sign(eventId, time, releaseId = release.id) {
    const signature = createHmac('sha256', config.secret)
      .update(JSON.stringify(['trowel.goal.v1', ctx.origin, releaseId, eventId, time]))
      .digest('hex')
    return { releaseId, eventId, timestamp: time, signature }
  }

  const receipt = sign('trial-1', timestamp)
  await recordSignedGoal(ctx, receipt, config)
  await recordSignedGoal(ctx, receipt, config)
  await recordSignedGoal(ctx, sign('trial-1', timestamp + 1), config)
  await assert.rejects(recordSignedGoal(ctx, { ...receipt, eventId: 'tampered' }, config), { status: 401 })
  await assert.rejects(recordSignedGoal(ctx, sign('stale', timestamp - 301), config), { status: 401 })
  await assert.rejects(recordSignedGoal(ctx, sign('future', timestamp + 301), config), { status: 401 })
  await assert.rejects(recordSignedGoal(ctx, sign('unknown-release', timestamp, 'missing'), config), { status: 404 })
  // One installation secret signs for any release, so a new release counts goals without a redeploy.
  await recordSignedGoal(ctx, sign('earlier-release', timestamp, previous.id), config)
  await assert.rejects(recordSignedGoal({ ...ctx, origin: 'https://other.test' }, receipt, config), { status: 401 })
  await assert.rejects(recordSignedGoal(ctx, receipt, { ...config, secret: '' }), { status: 503 })

  const report = await commands['campaign.results'](ctx, { releaseId: release.id })
  assert.deepEqual(report.current.counts, { visits: 0, clicks: 0, leads: 0, goals: 1 })
  assert.equal((await summary(ctx, previous)).goals, 1)
})

test('search comparison attributes totals to releases and checks URL scope', async t => {
  const { ctx, release, previous, different, sql } = fixture(t)
  ctx.goalReceiver = true
  await record(ctx, release, 'goal', 'after-goal')
  await record(ctx, previous, 'click', 'before-click')
  const compare = commands['search.compare']

  const report = await compare(ctx, { releaseId: release.id, previousReleaseId: previous.id })
  assert.equal(report.scope, 'same-url')
  assert.equal(report.previous.releaseId, previous.id)
  assert.equal(report.previous.verifiedAt, previous.verifiedAt)
  assert.deepEqual(report.delta, { visits: 0, clicks: -1, leads: 0, goals: 1 })

  await record({ ...ctx, now: '2026-02-05T14:02:00Z' }, release, 'lead', 'request')
  const window = {releaseId:release.id, previousReleaseId:previous.id, days:7}
  assert.deepEqual((await compare(ctx,window)).delta, { visits:0, clicks:0, leads:1, goals:0 })
  assert.equal((await compare({...ctx,now:'2026-02-06T08:25:30Z'},window)).delta,null)
  const other = await compare(ctx, { releaseId: release.id, previousReleaseId: different.id })
  assert.equal(other.scope, 'different-url')
  assert.equal(other.delta, null)
  const noBaseline = await compare(ctx, { releaseId: release.id })
  assert.equal(noBaseline.scope, 'no-baseline')
  assert.equal(noBaseline.delta, null)

  // Provider search reports for the release's query and URL stay separate, with their reporting lag.
  const report1 = { id: 'o1', query: 'trial', url: 'https://example.test/trial', source: 'Search Console', capturedAt: '2026-01-20T00:00:00Z',
    start: '2026-01-01', end: '2026-01-17', impressions: 100, clicks: 2, coverage: 'One page' }
  const report2 = { ...report1, id: 'o2', capturedAt: '2026-02-23T00:00:00Z', start: '2026-02-02', end: '2026-02-20', impressions: 90, clicks: 6 }
  const save = (table, id, body) => sql.prepare(`INSERT INTO ${table} (id, body) VALUES (?, ?)`).run(id, JSON.stringify(body))
  save('tw_revisions', release.revision, { observation: report1 })
  save('tw_observations', report1.id, report1)
  const lagging = (await compare(ctx, { releaseId: release.id, previousReleaseId: previous.id })).search
  assert.deepEqual(lagging.reports.map(item => item.window), ['before'])
  assert.equal(lagging.reportedThrough, '2026-01-17')
  assert.equal(lagging.lagDays, 43)
  save('tw_observations', report2.id, report2)
  const reported = (await compare(ctx, { releaseId: release.id, previousReleaseId: previous.id })).search
  assert.deepEqual(reported.reports.map(item => [item.window, item.clicks]), [['before', 2], ['after', 6]])
  assert.equal(reported.lagDays, 9)

  await assert.rejects(compare(ctx, { releaseId: release.id, previousReleaseId: 'missing' }), { status: 404 })
  await assert.rejects(compare(ctx, { releaseId: release.id, previousReleaseId: null }), { status: 400 })
  await assert.rejects(compare(ctx, { releaseId: release.id, previousReleaseId: release.id }), { status: 400 })
})
