import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createPortability, readArchive } from '@runeditrun/rer/modules/portability'
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history'
import { portabilityPolicy } from '../scripts/installer/portability.mjs'
import { store } from './store.mjs'
import { livePages } from '../src/trowel/agent/pages.ts'
import { relayReport } from '../src/trowel/outcomes/business-relay.ts'
import { commands, record, summary } from '../src/trowel/outcomes/index.ts'

const day = 86400000
const folder = new URL('../migrations/core/', import.meta.url)
const files = readdirSync(folder).filter(name => name.endsWith('.sql')).sort()
const text = name => readFileSync(new URL(name, folder), 'utf8')
const mine = files.find(name => name.endsWith('_campaign_days.sql'))
const at = value => Date.parse(value)

// Two versions of one page. The second went live on an afternoon.
const releases = [['one', '2026-03-01T06:30:00.000Z'], ['two', '2026-03-03T15:20:00.000Z']]
const spring = '{"utm_source":"spring"}'
// release, kind, time, campaign: around midnight, on the afternoon of publication and at the end of a window
const counted = [
  ['one', 'visit', '2026-03-01T07:00:00.123Z', spring], ['one', 'lead', '2026-03-01T07:01:10.456Z', spring],
  ['one', 'visit', '2026-03-01T23:59:59.999Z', '{}'], ['one', 'visit', '2026-03-02T00:00:00.000Z', spring],
  ['one', 'click', '2026-03-02T09:14:00.001Z', null], ['two', 'visit', '2026-03-03T15:21:00.000Z', spring],
  ['two', 'lead', '2026-03-03T15:22:33.444Z', spring], ['two', 'visit', '2026-03-05T18:00:00.000Z', '{}'],
]

function fill(sql) {
  const page = { id: 'page', slug: 'repair', copy: { heading: 'Repair' },
    observation: { id: 'o', query: 'repair', url: 'https://go.example.org/p/repair', source: 'Search report', capturedAt: '2026-02-28T00:00:00Z',
      start: '2026-02-01', end: '2026-02-27', impressions: 10, clicks: 1, coverage: 'One page' },
    brief: { fact: { assertion: 'We repair.', source: 'https://shop.example.org/', capturedAt: '2026-02-28T00:00:00Z' } } }
  sql.prepare('INSERT INTO tw_revisions(id,slug,body,html,digest) VALUES(?,?,?,?,?)').run('page', 'repair', JSON.stringify(page), '', '')
  for (const [id, publishedAt] of releases) sql.prepare('INSERT INTO tw_releases(id,slug,operation,action,previous,body) VALUES(?,?,?,?,?,?)')
    .run(id, 'repair', id, 'publish', id === 'two' ? 'one' : null, JSON.stringify({ id, revision: 'page', url: 'https://go.example.org/p/repair', digest: '', actor: 'owner', publishedAt, verifiedAt: null }))
  sql.prepare('INSERT INTO tw_routes(slug,current_id) VALUES(?,?)').run('repair', 'two')
  counted.forEach(([release, kind, time, labels], i) => {
    sql.prepare('INSERT INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at,labels) VALUES(?,?,?,?,?)')
      .run(release, kind, (kind === 'lead' ? '' : 'people-') + 'r' + i, at(time), labels)
    if (kind === 'lead') sql.prepare("INSERT INTO tw_inquiry_reports(idempotency_key,state,queued_at) VALUES(?,'reported',?)").run('r' + i, at(time))
  })
}
const times = sql => sql.prepare('SELECT recorded_at AS at FROM tw_outcome_receipts UNION ALL SELECT queued_at FROM tw_inquiry_reports').all().map(row => row.at)
const raw = sql => sql.prepare(`SELECT release_id AS release,kind,labels,recorded_at/${day} AS day,count(*) AS n FROM tw_outcome_receipts GROUP BY 1,2,3,4 ORDER BY 1,2,3,4`).all().map(row => ({ ...row }))

async function reads(db) {
  const ctx = { db, origin: 'https://go.example.org', actor: 'owner', now: '2026-03-08T12:00:00.000Z' }
  const load = id => JSON.parse(db.sql.prepare('SELECT body FROM tw_releases WHERE id=?').get(id).body)
  const out = {}
  for (const [id] of releases) for (const days of [undefined, 1, 2, 3]) {
    const report = await commands['campaign.results'](ctx, { releaseId: id, ...(days && { days }) })
    const { counts } = report.current, all = [...report.campaigns.named, report.campaigns.others, report.campaigns.unlabelled, report.campaigns.unrecorded]
    // The campaigns, the page's own count and the reports to the Business cover the same requests.
    for (const kind of ['visits', 'clicks', 'leads']) assert.equal(all.reduce((total, row) => total + row[kind], 0), counts[kind], `${id} ${days} ${kind}`)
    assert.equal((await relayReport(ctx, load(id), days)).reported, counts.leads)
    out[id + (days ?? '')] = counts
  }
  // One date at a time adds up to the first days of a release, and to its whole life.
  const dates = Array.from({ length: 7 }, (_, i) => new Date(at('2026-03-01') + i * day).toISOString().slice(0, 10))
  const pages = []
  for (const date of dates) pages.push(await livePages(ctx, { view: 'pages', start: date, end: date }))
  const total0 = { visits: 0, clicks: 0, leads: 0, goals: null } // no receiver is connected; not listed on a day it brought nothing and was not live
  const daily = (id, from, to) => pages.slice(from, to).reduce((total, page) => {
    const { counts } = page.items[0].releases.find(entry => entry.releaseId === id) ?? { counts: total0 }
    return { visits: total.visits + counts.visits, clicks: total.clicks + counts.clicks, leads: total.leads + counts.leads, goals: counts.goals }
  }, total0)
  for (const [id, first] of [['one', 0], ['two', 2]]) {
    for (const days of [1, 2, 3]) assert.deepEqual(daily(id, first, first + days), out[id + days], `${id} by day for ${days}`)
    assert.deepEqual(daily(id, 0, 7), out[id])
  }
  out.daily = pages.map(page => page.items[0].counts && [page.items[0].counts.visits, page.items[0].counts.clicks, page.items[0].counts.leads])
  return out
}

test('counts keep their day, and every count by day, campaign and page agrees', async t => {
  const db = store(mine)
  t.after(() => db.close())
  fill(db.sql)
  const before = raw(db.sql)
  db.sql.exec(text(mine))
  assert.deepEqual(raw(db.sql), before)
  assert.ok(times(db.sql).every(time => time % day === 0))
  const read = await reads(db)
  assert.deepEqual([read.one, read.one1, read.two1, read.two3], [
    { visits: 3, clicks: 1, leads: 1, goals: null }, { visits: 2, clicks: 0, leads: 1, goals: null },
    { visits: 1, clicks: 0, leads: 1, goals: null }, { visits: 2, clicks: 0, leads: 1, goals: null }])
  assert.deepEqual(read.daily.slice(0, 5), [[2, 0, 1], [1, 1, 0], [1, 0, 1], [0, 0, 0], [1, 0, 0]])
  // What this version writes, and what an older one writes on the same store.
  const ctx = { db, origin: 'https://go.example.org', actor: 'visitor', now: '2026-03-06T21:10:09.876Z' }
  await record(ctx, { id: 'two', publishedAt: releases[1][1] }, 'visit', 'new')
  db.sql.prepare("INSERT INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at) VALUES('two','visit','people-old',?)").run(at(ctx.now))
  assert.ok(times(db.sql).every(time => time % day === 0))
  assert.equal((await summary(ctx, { id: 'two', publishedAt: releases[1][1] })).visits, 4)
})

test('a backup from before restores with the same counts by day', async t => {
  const source = store(mine), target = store()
  t.after(() => { source.close(); target.close() })
  fill(source.sql)
  for (const [db, applied] of [[source, files.filter(name => name < mine)], [target, files]]) {
    db.sql.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)')
    for (const name of applied) db.sql.prepare('INSERT INTO d1_migrations(name) VALUES(?)').run(name)
  }
  const from = await createPortability({ db: source, policy: portabilityPolicy })
  const job = await from.exports.create(), records = []
  while ((await from.exports.advance(job, { maxParts: 20 })).phase === 'building') {}
  for await (const row of readArchive(await from.exports.download(job))) records.push(row)
  const migrations = () => migrationReplay(files.map(name => ({ name, statements: [text(name)] })), portabilityPolicy)
  const to = await createPortability({ db: target, policy: portabilityPolicy, migrations })
  const id = await to.imports.create(records[0])
  for (const part of records) if (part.kind === 'part') await to.imports.uploadPart(id, part.index, part)
  const { contentHash, archiveHash } = records.at(-1), { epoch, journal, sourceIdentity } = records[0]
  assert.equal((await to.imports.finalize(id, { contentHash, archiveHash, laterJournal: { epoch, journal, sourceIdentity } })).phase, 'complete')
  assert.deepEqual(raw(target.sql), raw(source.sql))
  assert.ok(times(target.sql).every(time => time % day === 0))
  await reads(target)
})
