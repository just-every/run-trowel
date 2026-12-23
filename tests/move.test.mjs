import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { crc32 } from 'node:zlib'
import { moveTools } from '../src/trowel/agent/move.ts'
import { commands } from '../src/trowel/move/index.ts'
import { importedPages } from '../src/trowel/move/records.ts'

const migration = readFileSync(new URL('../migrations/core/0026_move.sql', import.meta.url), 'utf8')
const now = '2026-12-13T12:00:00.000Z'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X8f0AAAAASUVORK5CYII='
const campaign = 'trial'

function setup(t) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  sqlite.exec(migration)
  sqlite.exec('CREATE TABLE tw_revisions (id TEXT PRIMARY KEY, body TEXT NOT NULL, html TEXT NOT NULL)')
  const ctx = {
    actor: 'operator', origin: 'https://trowel.example.test', now,
    db: {
      prepare(sql) {
        return { bind(...args) {
          const statement = sqlite.prepare(sql)
          return {
            first: () => statement.get(...args) ?? null,
            all: () => ({ results: statement.all(...args) }),
            run: () => ({ meta: { changes: statement.run(...args).changes } }),
          }
        } }
      },
      batch(statements) {
        sqlite.exec('BEGIN')
        try {
          const results = statements.map(statement => statement.run())
          sqlite.exec('COMMIT')
          return results
        } catch (error) {
          sqlite.exec('ROLLBACK')
          throw error
        }
      },
    },
  }
  return {
    sqlite,
    db: { prepare: sql => ({ ...ctx.db.prepare(sql), all: () => ctx.db.prepare(sql).bind().all() }) },
    imported: () => importedPages({ ...ctx, db: { prepare: sql => ctx.db.prepare(sql).bind() } }),
    call: (name, args = {}) => commands['page.' + name](ctx, { campaign, ...args }),
    store: ({ revision, html }) => sqlite.prepare('INSERT INTO tw_revisions VALUES (?, ?, ?)')
      .run(revision.id, JSON.stringify(revision), html),
  }
}

const assetUrl = 'https://assets.example.test/hero.png'
const unbounce = {
  provider: 'unbounce',
  pages: [{
    url: 'https://unbounce.example.test/offers/trial?utm_source=mail', targetPath: '/trial/', variant: 'Classic A',
    screenshots: { desktop: assetUrl, mobile: assetUrl },
    html: '<!doctype html><html><head><title>Start a trial</title>' +
      '<link rel="canonical" href="/offers/trial"><meta name="description" content="An owned campaign">' +
      '<script src="https://metrics.example.test/tracker.js"></script><script>sample tracker body</script></head>' +
      '<body><div class="lp-pom-text"><h1>Start &amp; learn</h1><p>Bring your own workspace.</p></div>' +
      '<img src="' + assetUrl + '" alt="Trial screenshot"><img src="/missing.jpg">' +
      '<div class="lp-pom-form"><form method="post" action="/f/trial">' +
      '<input type="email" name="email" required value="private-default@example.test"></form></div></body></html>',
  }],
  assets: [{ url: assetUrl, mediaType: 'image/png', base64: png, bundlePath: 'images/hero.png' }],
  goals: [{ id: 'signup', name: 'Signup', definition: 'Confirmed signup in the provider report' }],
  history: [{ variant: 'Classic A', goal: 'signup', start: '2026-12-01', end: '2026-12-02', visits: 14, conversions: 0 }],
}

test('stages permitted Unbounce and Instapage captures with inert comparisons and mapping gaps', async t => {
  const { call, sqlite } = setup(t)
  const { planId, review } = await call('import_plan', { kind: 'source', source: unbounce })
  const [page] = review.pages
  assert.equal(page.url, unbounce.pages[0].url)
  assert.equal(page.targetPath, '/trial/')
  assert.match(page.gaps[0], /not led on/) // only a page under /p/ can receive the old visitors
  assert.equal(page.metadata.canonical.url, 'https://unbounce.example.test/offers/trial')
  assert.equal(page.copy[0].text, 'Start & learn')
  assert.equal(page.forms[0].destination.url, 'https://unbounce.example.test/f/trial')
  assert.deepEqual(page.forms[0].fields, [{ name: 'email', type: 'email', required: true }])
  assert.equal(page.scripts[0].source.url, 'https://metrics.example.test/tracker.js')
  assert.equal(page.scripts[1].source, null)
  assert.deepEqual(page.assets.map(asset => asset.supplied), [true, false])
  assert.deepEqual(page.preview.desktop, { width: 1440, height: 900, source: 'screenshot' })
  assert.deepEqual(page.preview.mobile, { width: 390, height: 844, source: 'screenshot' })
  assert.match(page.preview.sourceHtml, /data:image\/png;base64,/)
  assert.match(page.preview.rebuiltHtml, /<h1>Start &amp; learn<\/h1>/)
  assert.doesNotMatch(JSON.stringify(review), /private-default|sample tracker body|<script|<form /)
  assert.equal(review.history[0].conversions, 0)
  assert.equal(sqlite.prepare('SELECT applied_at FROM tw_move_plans').get().applied_at, null)

  const instapage = {
    provider: 'instapage',
    pages: ['Control', 'Treatment'].map(variant => ({
      url: 'https://instapage.example.test/launch', targetPath: '/launch', variant,
      html: '<div class="contents"><h1>' + variant + '</h1><p>Launch workspace.</p>' +
        '<a href="https://app.example.test/start"><span>Start here</span></a></div>',
    })),
  }
  const other = await call('import_plan', { kind: 'source', source: instapage })
  assert.deepEqual(other.review.pages.map(page => page.variant), ['Control', 'Treatment'])
  assert.equal(other.review.pages[1].links[0].label, 'Start here')
  assert.equal(other.review.pages[0].preview.mobile.source, 'extracted outline')
  assert.match(other.review.gaps.join(' '), /no aggregate history/)
  await assert.rejects(call('import_apply', { campaign: 'elsewhere', planId }), { status: 404 })
  const staged = await call('import_apply', { planId })
  assert.deepEqual(staged.draft, review)
  await call('import_apply', { planId })
  assert.equal(sqlite.prepare('SELECT count(*) n FROM tw_move_plans WHERE applied_at IS NOT NULL').get().n, 1)
  await assert.rejects(call('import_plan', { kind: 'source', source: {
    ...unbounce, assets: [{ ...unbounce.assets[0], bundlePath: '../hero.png' }],
  } }), { status: 400 })
})

test('reads a broken capture of the largest size at once', { timeout: 10_000 }, async t => {
  const { call } = setup(t)
  for (const html of ['<!'.repeat(240_000), '<style>' + 'url('.repeat(110_000)]) {
    const page = { url: 'https://go.example.test/broken', targetPath: '/p/broken', variant: 'broken', html }
    assert.ok((await call('import_plan', { kind: 'source', source: { provider: 'unbounce', pages: [page] } })).planId)
  }
})

test('previews, confirms and deduplicates historical leads with no delivery', async t => {
  const { call, sqlite } = setup(t)
  const csv = '\ufeffID,Email,Name,Date,Other\r\n' +
    '01,one@example.test,"Lee, ""Sam""",2026-12-01,"First\r\nnote"\r\n' +
    '01,duplicate@example.test,Duplicate,2026-12-01,\r\n' +
    '02,two@example.test,Jo,2026-12-02T14:00:00Z,\r\n' +
    '03,no-email,Invalid,2026-12-02,\r\n' +
    '04,four@example.test,=1+2,2026-12-02,\r\n' +
    '05,five@example.test,Invalid day,2026-02-30,\r\n' +
    '06,six@example.test,Sam\u{e0049}\u{e0067}\u{e006e},2026-12-02,'
  const leads = { namespace: 'export-2026', csv, mapping: { sourceId: 'ID', email: 'Email', name: 'Name', createdAt: 'Date' } }
  const first = await call('import_plan', { kind: 'leads', leads })
  assert.equal(first.review.total, 7)
  assert.equal(first.review.eligible, 2)
  assert.equal(first.review.duplicatesInFile, 1)
  assert.equal(first.review.unmappedColumns, 1)
  assert.equal(first.review.rejectedCount, 4)
  assert.deepEqual(first.review.rejected.map(row => row.row), [6, 7, 8, 9])
  assert.doesNotMatch(JSON.stringify(first), /@example\.test|Lee,/)
  assert.doesNotMatch(sqlite.prepare('SELECT body FROM tw_move_plans').get().body, /@example\.test|Lee,/)
  await assert.rejects(call('import_apply', { planId: first.planId, csv: csv + '\r\n' }), { status: 409 })
  assert.equal(sqlite.prepare('SELECT count(*) n FROM tw_move_leads').get().n, 0)
  const [applied, retry] = await Promise.all([
    call('import_apply', { planId: first.planId, csv }),
    call('import_apply', { planId: first.planId, csv }),
  ])
  assert.deepEqual([applied.staged, retry.staged].sort(), [0, 2])
  assert.equal(applied.outboundDelivery, false)
  const second = await call('import_plan', { kind: 'leads', leads })
  assert.equal(second.review.duplicates, 3)
  assert.equal(second.review.eligible, 0)
  const repeated = await call('import_apply', { planId: second.planId, csv })
  assert.equal(repeated.staged, 0)
  assert.equal(repeated.duplicatesExisting, 2)
  assert.equal(repeated.outboundDelivery, false)
  assert.equal(sqlite.prepare('SELECT name FROM tw_move_leads WHERE source_id = ?').get('01').name, 'Lee, "Sam"')
  assert.equal(sqlite.prepare('SELECT count(*) n FROM tw_move_leads').get().n, 2)
  assert.deepEqual((await call('export')).archive.sources, [])
  await assert.rejects(call('import_plan', { kind: 'leads', leads: { ...leads, csv: 'ID,ID\n01,02' } }), { status: 400 })
  await assert.rejects(call('import_plan', { kind: 'leads', leads: { ...leads, csv: 'ID,Email,Name,Date\n"01,bad' } }), { status: 400 })
})

test('says when a later plan takes a working old address away, and when undoing it gives that back', async t => {
  const { call, sqlite, db } = setup(t)
  sqlite.exec("CREATE TABLE tw_routes(slug, current_id); CREATE TABLE tw_releases(id, action); INSERT INTO tw_routes VALUES('boiler','r1'); INSERT INTO tw_releases VALUES('r1','publish')")
  const plan = async targetPath => (await call('import_plan', { kind: 'source', source: { provider: 'unbounce',
    pages: [{ url: 'https://go.example.test/boiler/', targetPath, variant: 'A' }] } })).planId
  const says = async (planId, undo) => {
    const input = { campaign, planId, ...(undo && { undo }) }, { classify, summary } = moveTools['page.import_apply']
    const risk = (await classify(input, { db })).find(item => item.class === 'live')
    return [risk?.facts.measure ?? 0, (await summary(input, { db })).items.filter(item => item.includes('/p/'))]
  }
  const first = await plan('/p/boiler'), second = await plan('/p/boiler-new')
  // Applying again what is applied, or undoing what is not, touches nothing and says so.
  const nothing = async (planId, undo) => {
    const input = { campaign, planId, ...(undo && { undo }) }, { classify, summary } = moveTools['page.import_apply']
    const stored = () => JSON.stringify(sqlite.prepare('SELECT * FROM tw_move_plans ORDER BY id').all()), before = stored()
    // The company's rule for imports holds for every call, and whoever is asked reads that this one changes nothing.
    assert.ok((await classify(input, { db })).some(item => item.class === 'sensitive'))
    assert.match((await summary(input, { db })).items[0], undo ? /^Nothing changes\. This plan is not applied\.$/ : /^Nothing changes\. This plan is applied already\.$/)
    await call('import_apply', { planId, ...(undo && { undo }) })
    assert.equal(stored(), before)
  }
  await nothing(first, true)
  assert.deepEqual(await says(second), [0, []])
  assert.deepEqual(await says(first), [1, []])
  await call('import_apply', { planId: first })
  sqlite.exec("UPDATE tw_move_plans SET applied_at='2026-12-12T12:00:00.000Z' WHERE applied_at IS NOT NULL")
  assert.deepEqual(await says(second), [1, ['Visitors to an old address stop reaching /p/boiler, because its new page here is not live.']])
  await call('import_apply', { planId: second })
  assert.deepEqual(await says(second), [0, []])
  await nothing(first)
  await nothing(second)
  assert.deepEqual(await says(second, true), [1, ['Visitors to an old address go to /p/boiler again.']])
})

test('brings a whole account at once, from files without IDs, and takes it back', async t => {
  const { call, sqlite, imported } = setup(t)
  const pages = ['Pricing', 'Trial'].flatMap(name => ['A', 'B'].map(letter => ({
    url: 'https://go.example.test/' + name.toLowerCase(), targetPath: '/p/' + name.toLowerCase(), variant: name + ' ' + letter,
    html: letter === 'A' ? '<h1>' + name + '</h1>' : null })))
  // Any old product, by its own name.
  const source = { provider: 'Leadpages', pages, goals: unbounce.goals,
    history: [{ variant: 'Pricing B', goal: 'signup', start: null, end: '2026-12-02', visits: null, conversions: 3 }],
    notes: [{ date: '2026-02-17', url: pages[0].url, query: 'trial cost', change: 'Price in the headline', result: 'Failed', by: 'Deniz' }] }
  const { planId, review } = await call('import_plan', { kind: 'source', source })
  assert.match(review.pages[1].gaps.join(' '), /No capture supplied/)
  assert.doesNotMatch(review.pages[1].gaps.join(' '), /not led on/)
  assert.deepEqual([review.history[0].start, review.history[0].visits, review.notes[0].result], [null, null, 'Failed'])
  await assert.rejects(call('import_plan', { kind: 'source', source: { ...source, notes: [...source.notes, { date: '17/02/2026', change: 'New photo' }] } }), { status: 400, message: /notes, entry 2: / })
  assert.deepEqual((await call('import_apply', { planId })).otherPlans, [])
  // A corrected plan names the one it stands beside until that is undone.
  const corrected = await call('import_plan', { kind: 'source', source: { ...source, notes: [] } })
  assert.deepEqual((await call('import_apply', { planId: corrected.planId })).otherPlans, [planId])
  assert.deepEqual((await imported()).map(page => [page.slug, page.provider, page.variants.length, page.notes.length]), [['pricing', 'Leadpages', 2, 1], ['trial', 'Leadpages', 2, 0]])
  await call('import_apply', { planId: corrected.planId, undo: true })
  assert.equal((await call('import_apply', { planId, undo: true })).undone, true)
  assert.equal(sqlite.prepare('SELECT count(*) n FROM tw_move_plans WHERE applied_at IS NOT NULL').get().n, 0)

  const csv = 'Variant,Date Submitted,email,first,last\r\n' +
    'a,2026-12-01 14:03:11 UTC,one@example.test,Lee,Sam\r\n' +
    'a,2026-12-01 15:03:11 +01:00,ONE@example.test,Lee,Sam\r\n' + // the same moment in another zone
    'b,2026-12-05 09:00:00 UTC,one@example.test,Lee,Sam\r\n' +
    'b,2026-12-06 09:00,two@example.test,Jo,\r\n' +
    'b,06/12/2026,three@example.test,Al,\r\n'
  const mapping = { email: 'email', name: ['first', 'last'], createdAt: 'Date Submitted' }
  await assert.rejects(call('import_plan', { kind: 'leads', leads: { namespace: 'unbounce', csv, mapping: { email: 'email' } } }), { status: 400 })
  await assert.rejects(call('import_plan', { kind: 'leads', leads: { namespace: 'unbounce', csv, mapping: { ...mapping, email: 'E-mail' } } }), /no column named "E-mail"/)
  const leads = await call('import_plan', { kind: 'leads', leads: { namespace: 'unbounce', csv, mapping } })
  assert.deepEqual([leads.review.total, leads.review.eligible, leads.review.duplicatesInFile, leads.review.datesWithoutZone], [5, 3, 1, 1])
  assert.deepEqual(leads.review.rejected.map(row => row.row), [6]) // a day and a month nobody can tell apart
  const count = () => sqlite.prepare('SELECT count(*) n FROM tw_move_leads').get().n
  assert.equal((await call('import_apply', { planId: leads.planId, csv })).staged, 3)
  assert.equal(sqlite.prepare('SELECT name FROM tw_move_leads LIMIT 1').get().name, 'Lee Sam')
  assert.doesNotMatch(sqlite.prepare('SELECT group_concat(source_id) ids FROM tw_move_leads').get().ids, /example/)
  // A dash where the name belongs is no name. The person still comes over, and a formula still does not.
  const dashed = await call('import_plan', { kind: 'leads', leads: { namespace: 'dashes', mapping, csv: 'Date Submitted,email,first,last\r\n' +
    '2026-12-07 09:00 UTC,four@example.test,-,\r\n2026-12-07 09:01 UTC,five@example.test,Kim, – \r\n' +
    '2026-12-07 09:02 UTC,six@example.test,-1+2,\r\n2026-12-07 09:03 UTC,-,Kim,Lee\r\n' } })
  assert.deepEqual([dashed.review.eligible, dashed.review.rejected.map(row => row.row)], [2, [4, 5]])
  await call('import_apply', { planId: dashed.planId, csv: 'Date Submitted,email,first,last\r\n' +
    '2026-12-07 09:00 UTC,four@example.test,-,\r\n2026-12-07 09:01 UTC,five@example.test,Kim, – \r\n' +
    '2026-12-07 09:02 UTC,six@example.test,-1+2,\r\n2026-12-07 09:03 UTC,-,Kim,Lee\r\n' })
  assert.deepEqual(sqlite.prepare("SELECT name FROM tw_move_leads WHERE namespace='dashes' ORDER BY source_created_at").all().map(row => row.name), [null, 'Kim'])
  sqlite.exec("DELETE FROM tw_move_leads WHERE namespace='dashes'")
  // Erased contacts stay erased through a repeat, an undo and another apply.
  sqlite.exec("UPDATE tw_move_leads SET email='', name=NULL WHERE email='two@example.test'")
  assert.equal((await call('import_apply', { planId: leads.planId, csv })).staged, 0)
  assert.equal((await call('import_apply', { planId: leads.planId, undo: true })).removed, 2)
  assert.equal(count(), 1)
  assert.equal((await call('import_apply', { planId: leads.planId, csv })).staged, 2)
  assert.equal(sqlite.prepare("SELECT count(*) n FROM tw_move_leads WHERE email='two@example.test'").get().n, 0)
})

function revision(id, previous = null, slug = campaign) {
  return {
    id, slug, previous, createdAt: now, actor: 'designer', rationale: 'Trial campaign',
    observation: { id: 'o-1', query: '', url: '', source: 'brief', capturedAt: now, start: '', end: '', impressions: null, clicks: null, coverage: '' },
    brief: {
      audience: 'Operators', channel: 'email', offer: 'Trial', goal: 'signup', cta: 'Try it',
      href: 'https://app.example.test/start',
      fact: { assertion: 'Trial offered', source: 'https://app.example.test/', capturedAt: now },
    },
    copy: { title: 'Trial', heading: 'Try it', answer: 'Start your trial', description: '', indexed: false },
  }
}

function unzip(content) {
  const zip = Buffer.from(content, 'base64')
  const end = zip.length - 22
  assert.equal(zip.readUInt32LE(end), 0x06054b50)
  let directory = zip.readUInt32LE(end + 16)
  const files = new Map()
  for (let index = 0; index < zip.readUInt16LE(end + 10); index++) {
    assert.equal(zip.readUInt32LE(directory), 0x02014b50)
    const offset = zip.readUInt32LE(directory + 42)
    assert.equal(zip.readUInt32LE(offset), 0x04034b50)
    assert.equal(zip.readUInt16LE(offset + 8), 0)
    const length = zip.readUInt16LE(offset + 26)
    const name = zip.toString('utf8', offset + 30, offset + 30 + length)
    const bytes = zip.subarray(offset + 30 + length, offset + 30 + length + zip.readUInt32LE(offset + 18))
    assert.equal(crc32(bytes), zip.readUInt32LE(directory + 16))
    files.set(name, bytes)
    directory += 46 + zip.readUInt16LE(directory + 28)
  }
  assert.equal(directory, end)
  return files
}

test('round-trips applied captures and common history and exports a portable released artifact', async t => {
  const original = setup(t)
  const { planId } = await original.call('import_plan', { kind: 'source', source: unbounce })
  await original.call('import_apply', { planId })
  const pending = await original.call('import_plan', { kind: 'source', source: {
    ...unbounce, pages: [{ ...unbounce.pages[0], targetPath: '/pending' }],
  } })
  const html = '<!doctype html><title>Trial — launch</title><img src="/images/hero.png" alt="Trial">' +
    '<a href="https://app.example.test/start">Try it</a>' +
    '<form action="https://forms.example.test/trial" method="post"><input name="email" type="email"></form>'
  const digest = createHash('sha256').update(html).digest('hex')
  original.store({ revision: revision('r1'), html: '<title>Draft</title>' })
  original.store({ revision: revision('r2', 'r1'), html })
  original.store({ revision: revision('another', null, 'elsewhere'), html: '<title>Other campaign</title>' })
  const release = { id: 'published', revision: 'r2', url: 'https://live.example.test/trial', actor: 'publisher', publishedAt: now, verifiedAt: now, digest }
  const prior = { ...release, id: 'first-release', revision: 'r1', publishedAt: '2026-12-12T12:00:00.000Z', verifiedAt: null,
    digest: createHash('sha256').update('<title>Draft</title>').digest('hex') }
  const exported = await original.call('export', { releases: [release, prior] })
  assert.deepEqual(exported.archive.revisions.map(item => item.revision.id), ['r1', 'r2'])
  assert.deepEqual(exported.archive.releases, [prior, release])
  assert.equal(exported.archive.selectedRevisionId, 'r2')
  const files = unzip(exported.bundle.content)
  assert.equal(files.get('index.html').toString(), html)
  assert.deepEqual(files.get('images/hero.png'), Buffer.from(png, 'base64'))
  const manifest = JSON.parse(files.get('integration-manifest.json'))
  assert.deepEqual(manifest, exported.bundle.manifest)
  assert.equal(manifest.sha256, digest)
  assert.equal(manifest.cta.foundInArtifact, true)
  assert.equal(manifest.forms[0].destination.url, 'https://forms.example.test/trial')

  const fresh = setup(t)
  const { archive } = exported
  const planned = await fresh.call('import_plan', { kind: 'archive', archive })
  assert.equal(planned.review.revisions[1].sha256, digest)
  const altered = { ...archive, selectedRevisionId: 'r1' }
  await assert.rejects(fresh.call('import_apply', { planId: planned.planId, archive: altered }), { status: 409 })
  assert.equal((await fresh.call('export')).archive.sources.length, 0)
  const applied = await fresh.call('import_apply', { planId: planned.planId, archive })
  assert.equal(applied.published, false)
  assert.equal(applied.sourcePlansRestored, 2)
  assert.equal(fresh.sqlite.prepare('SELECT count(*) n FROM tw_revisions').get().n, 0)
  for (const record of applied.restore.revisions) fresh.store(record)
  const restored = await fresh.call('export', {
    revisionId: applied.restore.selectedRevisionId, releases: applied.restore.releases,
  })
  assert.deepEqual(restored, exported)
  await fresh.call('import_apply', { planId: planned.planId, archive })
  const pendingSource = (await fresh.call('export')).archive.sources.find(source => source.id === pending.planId)
  assert.equal(pendingSource.appliedAt, null)
})
