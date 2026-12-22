// A search agent's working week, 14 to 18 June 2027, against the built Worker on a disposable store.
// After build: node --test tests/week-worker.mjs. WEEK_TRACE=file keeps every call and answer as JSON lines.
// The dates lie ahead of the calendar because SQLite keeps the real time. Once they are past, the whole
// story moves on by whole weeks. The agent uses only its tools and the company's own pages. The script plays
// the visitors, and Ines where a line says so.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { worker } from './hosted-worker.mjs'
import * as story from './week-company.mjs'

const RealDate = Date
const weeks = Math.max(0, Math.ceil((RealDate.now() - Date.parse(story.published)) / (7 * 86400000)))
const moved = value => JSON.parse(JSON.stringify(value).replace(/\b20\d\d-\d\d-\d\d/g,
  day => new RealDate(RealDate.parse(day) + weeks * 7 * 86400000).toISOString().slice(0, 10)))
const { company, footfall, livePages } = story
const { published, raised, earlier, inquiries } = moved({ ...story })
const siteText = (source, at) => story.siteText(source, at, raised)
const [mondayExport, thursdayExport] = [story.mondayExport, story.thursdayExport].map(rows => origin => moved(rows(origin)))

let offset = 0
// The same clock runs in this process and, through the wrapper below, in the Worker.
const shifted = `const Real = Date
globalThis.Date = class Date extends Real {
  constructor(...args) { super(...(args.length ? args : [Real.now() + clock.offset])) }
  static now() { return Real.now() + clock.offset }
}`
new Function('clock', shifted)({ get offset() { return offset } })
const setClock = at => { offset = RealDate.parse(moved(at)) - RealDate.now() }
const clockUrl = 'https://clock.example.invalid/'
// The build itself is copied unchanged. Only its entry is wrapped, to read the time first.
async function build(t) {
  const dir = await mkdtemp('.week-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  await cp('dist', dir, { recursive: true })
  const path = dir + '/server/wrangler.json'
  const config = JSON.parse(await readFile(path, 'utf8'))
  await writeFile(dir + '/server/week-clock.js', 'export const clock = { offset: 0 }\n' + shifted)
  await writeFile(dir + '/server/week-entry.js', `import { clock } from './week-clock.js'
import app from './${config.main}'
export * from './${config.main}'
const tick = async () => { clock.offset = Number(await (await fetch('${clockUrl}')).text()) }
export default { ...app, async fetch(...args) { await tick(); return app.fetch(...args) },
  async scheduled(...args) { await tick(); return app.scheduled(...args) } }`)
  await writeFile(path, JSON.stringify({ ...config, main: 'week-entry.js' }))
  return path
}
const trace = entry => process.env.WEEK_TRACE &&
  appendFileSync(process.env.WEEK_TRACE, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n')
const say = text => { trace({ by: 'agent', says: text }); console.log(new Date().toISOString().slice(0, 16) + '  ' + text) }

test('a search agent runs one week', async t => {
  setClock(published + 'T08:00:00Z')
  const site = await worker(t, undefined, undefined, { wrangler: await build(t), fixturePreparation: true,
    mail: { fetch: ({ url }) => new Response(url === clockUrl ? String(offset) : null, { status: url === clockUrl ? 200 : 403 }) } })
  const { rpc, request, origin, adopt, database } = site
  const scopes = ['workspace:read', 'search:read', 'search:write', 'change:write', 'page:read', 'release:write',
    'release:manage', 'campaign:read', 'lead:read', 'lead:qualify', 'lead:quality'].map(scope => 'trowel:' + scope).join(' ')
  const cost = { calls: 0, bytes: 0, refused: 0 }
  // The agent's only route in. Every answer it uses comes from here.
  async function ask(name, args = {}, { key = randomUUID(), refusal } = {}) {
    const read = /^(?:workspace|page|campaign)\.|\.(?:observations|compare|requests|assessment|qualification)$/.test(name)
    const response = await rpc('tools/call', { name: 'trowel.' + name, arguments: read ? args : { ...args, idempotency_key: key } }, { scope: scopes })
    const text = await response.text()
    const { result, error } = JSON.parse(text)
    const problem = result?.isError ? JSON.parse(result.content[0].text) : error?.data
    cost.calls++
    cost.bytes += JSON.stringify(args).length + JSON.stringify(result?.structuredContent ?? problem ?? null).length
    trace({ by: 'agent', tool: name, args, ...(problem ? { refused: problem } : { answer: result.structuredContent }) })
    if (problem) cost.refused++
    assert.equal(problem?.code, refusal, name + ' ' + JSON.stringify(problem))
    return problem ?? result.structuredContent
  }
  const step = async (label, work) => {
    const before = { ...cost }
    const value = await work()
    const spent = { calls: cost.calls - before.calls, tokens: Math.round((cost.bytes - before.bytes) / 4) }
    trace({ by: 'agent', step: label, ...spent })
    console.log(`                  [${label}: ${spent.calls} calls, about ${spent.tokens} tokens]`)
    return value
  }
  // Visitors use the public page and nothing else.
  async function visit(slug, headers = {}) {
    const response = await request(origin + '/p/' + slug, { headers })
    assert.equal(response.status, 200, slug)
    return { html: await response.text(), release: response.headers.get('x-trowel-release') }
  }
  async function inquire({ slug, email, quiet }) {
    const headers = quiet ? { DNT: '1' } : {}
    const { html, release } = await visit(slug, headers)
    const action = html.match(/action="(\/lead\/[^"]+)"/)[1]
    const response = await request(origin + action, { method: 'POST', headers: { origin, ...headers },
      body: new URLSearchParams({ release, request: html.match(/name="request" value="([^"]+)"/)[1], email, consent: 'on' }) })
    assert.equal(response.status, 200)
    trace({ by: 'visitor', slug, does: 'sends the form' })
  }
  const due = structuredClone(inquiries)
  /** Let visitors arrive until the agent next sits down. */
  async function until(at) {
    while (due.length && due[0].at < at) {
      const next = due.shift()
      setClock(next.at)
      await inquire(next)
    }
    setClock(at)
    await adopt(autonomousPolicy()) // Business renews the company's standing policy.
  }
  async function day(at) {
    await until(at)
    for (const [slug, visits] of Object.entries(footfall)) {
      if (slug === 'how-often-tune-a-piano' && moved(at) < moved("2027-06-16")) continue
      for (let i = 0; i < visits; i++) await visit(slug)
    }
  }
  const operation = name => 'week-' + name
  // One answer from one quotation: the first sentence is the offer and the whole quotation is the answer.
  async function write({ slug, observationId, previous = null, question, readFor = question, source, audience, goal, rationale }) {
    const at = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString()
    const assertion = siteText(source, at) // the agent opens the company's page
    const read = await ask('change.observe_site', { companySite: company.site, question: readFor + '?', fact: { source, capturedAt: at, assertion } })
    const offer = assertion.slice(0, assertion.indexOf('. ') + 1)
    const { revision } = await ask('change.propose', {
      observationId, previous, slug, rationale,
      brief: { audience, channel: 'Organic search', goal, offer, cta: 'Send request', href: 'lead',
        fact: { assertion, source: read.url, capturedAt: read.capturedAt } },
      copy: { title: question + '?', heading: question + '?', answer: assertion, description: offer, indexed: true },
      support: { siteReadId: read.id, citations: { title: assertion, heading: assertion, offer, answer: assertion, description: offer, cta: null } },
    })
    const preview = await ask('page.preview', { revisionId: revision.id })
    assert.equal(preview.staleEvidence, false)
    const { expected } = await ask('release.prepare', { revisionId: revision.id })
    const release = await ask('release.publish', { revisionId: revision.id, expected, operation: operation(slug + '-' + at.slice(0, 10)) })
    assert.equal((await ask('release.verify', { releaseId: release.id })).outcome, 'verified')
    return { ...release, previousRelease: expected }
  }

  // Before the week: the six pages have been live since 3 May.
  const first = {}
  for (const { slug, query, source, audience, goal } of livePages) {
    const seed = await ask('search.snapshot_import', { query, url: origin + '/p/' + slug, source: 'Search Console',
      capturedAt: '2027-05-03T07:30:00Z', start: '2027-04-04', end: '2027-05-01', impressions: null, clicks: null, coverage: 'All devices' })
    first[slug] = await write({ slug, observationId: seed.id, question: capital(query), source, audience, goal, rationale: 'First page for ' + query })
  }
  for (const [at, pages] of earlier) {
    setClock(at)
    for (const [slug, [visits, asks]] of Object.entries(pages)) {
      for (let i = 0; i < visits; i++) await visit(slug)
      for (let i = 0; i < asks; i++) await inquire({ slug, email: `${slug}-${i}@mail.example.org` })
    }
  }
  Object.assign(cost, { calls: 0, bytes: 0, refused: 0 })
  // Ines reads contacts in Requests and keeps a case for each. She gives the agent what it may know about a
  // request: its IDs, the two findings and the quoted value. Her sign-in is not part of this script, so it reads
  // the same retained rows from the disposable store.
  async function cases() {
    const { results } = await (await database()).prepare('SELECT id, release_id AS releaseId, email, captured_at AS at FROM lead_receipts').all()
    return inquiries.map(({ at, email, fit, value }) => {
      const { id, releaseId } = results.find(row => row.email === email && row.at.slice(0, 16) === at.slice(0, 16))
      return { id, releaseId, fit, value }
    })
  }
  await week({ ask, step, until, day, write, origin, cost, cases })
})

const capital = text => text[0].toUpperCase() + text.slice(1).replace('bristol', 'Bristol')
const on = value => new Date(value).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const today = () => new Date().toISOString()
const pounds = value => '£' + value.toLocaleString('en-GB')
const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0)

async function week({ ask, step, until, day, write, origin, cost, cases }) {
  const coverage = 'Web search, all devices, United Kingdom'
  const report = (rows, start, end) => ask('search.report_import', { source: 'Search Console', coverage, capturedAt: rows[0].capturedAt,
    start: moved(start), end: moved(end), rows: rows.map(({ capturedAt, ...row }) => row) })
  const ranked = (start, end, args) => ask('search.observations', { view: 'ranked', start: moved(start), end: moved(end), limit: 100, ...args })
  const pages = async (start, end) => {
    const { items, next } = await ask('workspace.read', { view: 'pages', start: moved(start), end: moved(end) })
    assert.equal(next, null)
    return Object.fromEntries(items.map(item => [item.slug, item]))
  }

  // Monday. What is live, what does it bring, and which searches deserve work?
  await day('2027-06-14T09:00:00Z')
  const start = await step('Mon: find live pages, claims and counts', () => pages('2027-05-17', '2027-06-13'))
  assert.equal(Object.keys(start).length, 6)
  for (const page of Object.values(start)) say(`${page.slug}: ${page.counts.visits} visits, ${page.counts.leads} inquiries in four weeks`)
  const saved = await step('Mon: record 306 search rows', () => report(mondayExport(origin), '2027-05-16', '2027-06-12'))
  assert.deepEqual([saved.rows, saved.recorded], [306, 306])
  const top = await step('Mon: rank them', () => ranked('2027-05-16', '2027-06-12', { limit: 25 }))
  assert.equal(top.total, 306)
  // The agent reads the company's site and judges fit. No count does that for it.
  const judged = {
    'piano chords for beginners': 'no. The company tunes, repairs, moves and rents pianos. It teaches nobody',
    'how often should a piano be tuned': 'new page. The care page answers it in one sentence and the asker owns a piano',
    'piano for sale bristol': 'no. The company sells no pianos',
    'why does my piano feel heavy to play': 'better page. The regulation page appears for it but never uses the words of the question',
    'what is my old piano worth': 'no. The company values no pianos, and a restoration price is not a valuation',
    'piano tuner cardiff': 'no. The company works in Bristol and Bath',
  }
  for (const row of top.items.filter(row => judged[row.query])) {
    say(`"${row.query}", ${row.impressions} shown, ${row.clicks} clicks, position ${row.position}, ${row.page?.slug ?? 'no page here'}: ${judged[row.query]}`)
  }
  const find = query => top.items.find(row => row.query === query)
  const often = find('how often should a piano be tuned'), heavy = find('why does my piano feel heavy to play')
  assert.deepEqual([often.page, heavy.page.slug], [null, 'piano-regulation'])
  const reason = row => `${row.impressions} impressions and ${row.clicks} clicks from ${row.start} to ${row.end}, average position ${row.position}.`

  // Tuesday and Wednesday. One new page and one better page.
  await day('2027-06-15T09:30:00Z')
  const created = await step('Tue: publish the new page', () => write({ slug: 'how-often-tune-a-piano', observationId: often.id,
    question: capital(often.query), source: company.site + 'care', audience: 'Piano owners at home', goal: 'Tuning request', rationale: reason(often) }))
  await day('2027-06-16T10:00:00Z')
  const better = await step('Wed: publish the better page', () => write({ slug: 'piano-regulation', previous: heavy.page.revisionId,
    observationId: heavy.id, question: capital(heavy.query), source: company.site + 'regulation', audience: 'Pianists with a heavy touch',
    goal: 'Regulation request', rationale: reason(heavy) }))

  // Thursday. New daily rows, one lost place and one claim that no longer holds.
  await day('2027-06-17T09:30:00Z')
  assert.equal((await step('Thu: record 18 daily rows', () => report(thursdayExport(origin), '2027-06-13', '2027-06-15'))).recorded, 18)
  const lost = await step('Thu: did any page lose its place?', async () => {
    const before = await ranked('2027-06-06', '2027-06-12'), now = await ranked('2027-06-13', '2027-06-15')
    return Object.values(start).flatMap(({ slug, query }) => {
      const [was] = before.items.filter(row => row.query === query), days = now.items.filter(row => row.query === query)
      say(`"${query}": position ${was.position} last week, ${days.map(row => row.position).sort((a, b) => a - b).join(', ')} on the three days since`)
      return Math.min(...days.map(row => row.position)) > was.position + 5 ? [{ slug, query, was, days }] : []
    })
  })
  assert.deepEqual(lost.map(row => row.slug), ['piano-moving'])
  const changed = await step('Thu: do the claims still hold?', async () => {
    const live = Object.values(await pages('2027-06-14', '2027-06-17'))
    assert.equal(live.length, 7)
    // Trowel records readings and never opens the site, so the agent opens each source itself.
    return live.filter(page => siteText(page.claim.source, today()) !== page.claim.assertion)
  })
  assert.deepEqual(changed.map(page => page.slug), ['piano-tuning-cost'])
  const [stale] = changed
  say(`${stale.slug} says "${stale.claim.assertion}" The company's page now says "${siteText(stale.claim.source, today())}"`)
  const corrected = await step('Thu: correct the page', async () => {
    const { revision } = await ask('page.preview', { revisionId: stale.revisionId })
    const { audience, goal } = revision.brief
    return write({ slug: stale.slug, previous: stale.revisionId, observationId: revision.observation.id, question: revision.copy.heading.slice(0, -1),
      source: stale.claim.source, audience, goal, rationale: 'The company raised its tuning price. The page still gave the old one.' })
  })

  // Friday. Inquiries, what may be said about the changes, and the report to Ines.
  await until('2027-06-18T15:00:00Z')
  const known = await cases()
  const { live, asked } = await step('Fri: which pages brought inquiries this week?', async () => {
    const live = await pages('2027-06-14', '2027-06-18'), asked = []
    for (const { slug, releases } of Object.values(live)) for (const { releaseId } of releases) {
      const { items, next } = await ask('lead.requests', { releaseId, limit: 100 })
      assert.equal(next, null)
      asked.push(...items.filter(item => item.capturedAt >= moved('2027-06-14')).map(item => ({ slug, releaseId, ...item })))
    }
    return { live, asked }
  })
  assert.equal(asked.length, 12)
  assert.equal(sum(Object.values(live), page => page.counts.leads), 11) // one visitor declined measurement
  await step('Fri: record what Ines found about each inquiry', async () => {
    for (const item of asked) {
      Object.assign(item, known.find(entry => entry.id === item.id && entry.releaseId === item.releaseId))
      if (item.fit === 'unknown') continue
      const target = { releaseId: item.releaseId, assessmentRef: item.assessmentRef }
      const { version, criterion } = await ask('lead.assessment', target)
      await ask('lead.qualify', { ...target, version, criterion, decision: item.fit === 'yes' ? 'qualified' : 'ruled_out',
        evidence: { fit: item.fit, followUp: item.fit, basis: 'company_record' } })
    }
  })
  const early = await step('Fri: did the changes work?', async () => {
    const page = await ask('campaign.results', { releaseId: created.id, days: 7 })
    const compared = await ask('search.compare', { releaseId: better.id, previousReleaseId: better.previousRelease, days: 7 })
    return { page, compared }
  })
  assert.deepEqual([early.page.elapsed, early.compared.elapsed, early.compared.delta, early.compared.searchDelta], [false, false, null, null])

  const fit = asked.filter(item => item.fit === 'yes'), junk = asked.filter(item => item.fit === 'no')
  const old = asked.filter(item => item.slug === stale.slug && item.capturedAt >= raised && item.capturedAt < corrected.publishedAt)
  assert.deepEqual([fit.length, junk.length, sum(fit, item => item.value), old.length], [7, 4, 2611, 1])
  const due = release => on(Date.parse(release.publishedAt) + 7 * 86400000)
  const table = Object.values(live).map(({ slug, query, counts }) => {
    const mine = asked.filter(item => item.slug === slug), good = mine.filter(item => item.fit === 'yes')
    return { mine, text: `- ${slug}, for "${query}": ${mine.length} ${mine.length === 1 ? 'inquiry' : 'inquiries'}, ${good.length} fit, ${pounds(sum(good, item => item.value))} quoted, ${counts.visits} visits. ${start[slug] ? `Four weeks before: ${start[slug].counts.leads} and ${start[slug].counts.visits}` : 'New this week'}` }
  }).sort((a, b) => b.mine.length - a.mine.length).map(row => row.text)
  const [{ query: movingQuery, was, days }] = lost
  say(['Ines, this is the week to ' + on(today()) + '.', '',
    `Inquiries: ${asked.length}. ${fit.length} fit what you sell, ${junk.length} were junk and ${asked.length - fit.length - junk.length} has not answered you yet.`,
    `The ${fit.length} are worth ${pounds(sum(fit, item => item.value))} at your quoted prices. None of that is recorded as paid.`, ...table,
    'The search beside a page is the one it was written for. No record says what each person typed.', '',
    'What I changed',
    `- ${on(created.publishedAt)}: a new page for "${often.query}". ${reason(often)}`,
    `- ${on(better.publishedAt)}: the regulation page now answers "${heavy.query}". ${reason(heavy)}`,
    `- ${on(corrected.publishedAt)}: the tuning page gave £85. Your site says £92, so I corrected it.`,
    `  ${old.length} request came from the old page after you raised the price. Which price will you honour?`, '',
    'What I am waiting to learn',
    `- Whether the two changes work. Each page has one inquiry so far, which proves nothing. Seven full days end ${due(created)} and ${due(better)}.`,
    `- Why "${movingQuery}" fell from position ${was.position} to about ${Math.round(sum(days, row => row.position) / days.length)}. It was shown ${sum(days, row => row.impressions)} times in three days with ${sum(days, row => row.clicks)} clicks. The cause is unknown.`, '',
    'What I would do next',
    '- Read the moving page and the results above it on Monday, then import the new dates before touching it.',
    '- Compare both changed pages after their seven days, with a fresh search report.',
    '- Leave chords, pianos for sale, valuations and Cardiff alone. You do not offer them.'].join('\n'))
  say(`${cost.calls} calls, about ${Math.round(cost.bytes / 4)} tokens, ${cost.refused} refusals`)
  assert.equal(cost.refused, 0)
}
