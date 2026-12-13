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
  sql.exec(readFileSync(new URL('../migrations/core/0023_outcomes.sql', import.meta.url), 'utf8'))

  const db = {
    prepare(query) {
      const statement = sql.prepare(query)
      return {
        bind(...args) {
          return {
            async run() {
              statement.run(...args)
              return { success: true }
            },
            async first() {
              const row = statement.get(...args)
              return row ? { ...row } : null
            },
          }
        },
      }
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
  return { ctx, release, previous, different }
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
    counts: { visits: 1, clicks: 1, leads: 1, goals: 0 },
  })
  assert.deepEqual(await summary(ctx, previous), { visits: 1, clicks: 0, leads: 0, goals: 0 })
})

test('signed downstream goals are scoped and counted once across re-signing', async t => {
  const { ctx, release, previous } = fixture(t)
  const config = { releaseId: release.id, secret: 'synthetic fixture string for HMAC tests only' }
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
  await assert.rejects(recordSignedGoal(ctx, sign('wrong-release', timestamp, previous.id), config), { status: 401 })
  await assert.rejects(recordSignedGoal({ ...ctx, origin: 'https://other.test' }, receipt, config), { status: 401 })
  await assert.rejects(recordSignedGoal(ctx, receipt, { ...config, secret: '' }), { status: 503 })

  const report = await commands['campaign.results'](ctx, { releaseId: release.id })
  assert.deepEqual(report.current.counts, { visits: 0, clicks: 0, leads: 0, goals: 1 })
  assert.equal((await summary(ctx, previous)).goals, 0)
})

test('search comparison attributes totals to releases and checks URL scope', async t => {
  const { ctx, release, previous, different } = fixture(t)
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

  await assert.rejects(compare(ctx, { releaseId: release.id, previousReleaseId: 'missing' }), { status: 404 })
  await assert.rejects(compare(ctx, { releaseId: release.id, previousReleaseId: null }), { status: 400 })
  await assert.rejects(compare(ctx, { releaseId: release.id, previousReleaseId: release.id }), { status: 400 })
})
