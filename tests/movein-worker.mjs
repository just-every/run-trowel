// A company leaves Unbounce, Search Console and a spreadsheet for the built Worker, on a disposable store.
// After build: node --test tests/movein-worker.mjs. MOVEIN_TRACE=file keeps every call and answer as JSON lines.
// The agent knows only the tools, their guides, the files it is given and what the owner answers. The script plays the
// owner, the visitors and Joss's ads where a line says so.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { worker } from './hosted-worker.mjs'
import * as story from './movein-company.mjs'

const { company, moveDay, plus } = story
const RealDate = Date
let offset = 0
// One clock runs in this process and in the Worker. Its entry also lets a visitor arrive at the old host name.
const shifted = `const Real = Date
globalThis.Date = class Date extends Real {
  constructor(...args) { super(...(args.length ? args : [Real.now() + clock.offset])) }
  static now() { return Real.now() + clock.offset }
}`
new Function('clock', shifted)({ get offset() { return offset } })
const setClock = at => { offset = RealDate.parse(at) - RealDate.now() }
const clockUrl = 'https://clock.example.invalid/'
async function build(t) {
  const dir = await mkdtemp('.movein-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  await cp('dist', dir, { recursive: true })
  const path = dir + '/server/wrangler.json'
  const config = JSON.parse(await readFile(path, 'utf8'))
  await writeFile(dir + '/server/movein-clock.js', 'export const clock = { offset: 0 }\n' + shifted)
  await writeFile(dir + '/server/movein-entry.js', `import { clock } from './movein-clock.js'
import app from './${config.main}'
export * from './${config.main}'
const tick = async () => { clock.offset = Number(await (await fetch('${clockUrl}')).text()) }
export default { ...app, async fetch(request, ...rest) { await tick()
  const old = request.headers.get('x-old-address')
  return app.fetch(old ? new Request(old, { method: request.method }) : request, ...rest) },
  async scheduled(...args) { await tick(); return app.scheduled(...args) } }`)
  await writeFile(path, JSON.stringify({ ...config, main: 'movein-entry.js' }))
  return path
}
const trace = entry => process.env.MOVEIN_TRACE &&
  appendFileSync(process.env.MOVEIN_TRACE, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n')
const say = (text, by = 'agent') => { trace({ by, says: text }); console.log(new Date().toISOString().slice(0, 16) + '  ' + (by === 'agent' ? '' : by.toUpperCase() + ': ') + text) }

/** The agent's own reading of a CSV file. */
function table(text) {
  const rows = [[]]
  let cell = '', quoted = false
  for (let i = text.startsWith('\ufeff') ? 1 : 0; i < text.length; i++) {
    const letter = text[i]
    if (quoted) { if (letter !== '"') cell += letter; else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
    else if (letter === '"') quoted = true
    else if (letter === ',' || letter === '\n') { rows.at(-1).push(cell); cell = ''; if (letter === '\n') rows.push([]) }
    else if (letter !== '\r') cell += letter
  }
  rows.pop()
  const [head, ...body] = rows
  return body.map(row => Object.fromEntries(head.map((name, i) => [name, row[i]])))
}
const total = (rows, pick) => rows.reduce((sum, row) => sum + pick(row), 0)

test('a company moves in and works its first week', async t => {
  setClock(moveDay + 'T08:00:00Z')
  const site = await worker(t, undefined, undefined, { wrangler: await build(t), fixturePreparation: true,
    mail: { fetch: ({ url }) => new Response(url === clockUrl ? String(offset) : null, { status: url === clockUrl ? 200 : 403 }) } })
  const { rpc, request, origin, cookie, adopt, database } = site
  const scopes = ['workspace:read', 'search:read', 'search:write', 'change:write', 'page:read', 'page:write', 'page:manage', 'release:write',
    'release:manage', 'campaign:read', 'lead:read'].map(scope => 'trowel:' + scope).join(' ') + ' stops:write'
  const cost = { calls: 0, bytes: 0, refused: 0, questions: 0, ownerSteps: 0 }
  async function ask(name, args = {}, { key = randomUUID(), tentative = false } = {}) {
    const read = /^workspace\.|^page\.preview$|^campaign\.|\.(?:observations|compare|requests)$/.test(name)
    const response = await rpc('tools/call', { name: 'trowel.' + name, arguments: read ? args : { ...args, idempotency_key: key } }, { scope: scopes })
    const { result, error } = JSON.parse(await response.text())
    const problem = result?.isError ? JSON.parse(result.content[0].text) : error?.data
    cost.calls++
    cost.bytes += JSON.stringify(args).length + JSON.stringify(result?.structuredContent ?? problem ?? null).length
    // The trace keeps no copy of a file it can read beside it.
    const shown = JSON.parse(JSON.stringify(args, (_, value) => typeof value === 'string' && value.length > 400 ? `${value.length} characters` : Array.isArray(value) && value.length > 30 ? [...value.slice(0, 3), `and ${value.length - 3} more`] : value))
    trace({ by: 'agent', tool: name, args: shown, ...(problem ? { refused: problem } : { answer: result.structuredContent }) })
    if (problem) cost.refused++
    if (!tentative || problem?.code !== 'invalid_arguments') assert.equal(problem ?? error, undefined, name + ' ' + JSON.stringify(problem ?? error))
    return problem ?? result.structuredContent
  }
  const step = async (label, work) => {
    const before = { ...cost }
    const value = await work()
    console.log(`                  [${label}: ${cost.calls - before.calls} calls, about ${Math.round((cost.bytes - before.bytes) / 4)} tokens]`)
    return value
  }
  // Marta, signed in to her own screen.
  async function owner(path, fields) {
    cost.ownerSteps++
    const response = await request(origin + path, fields ? { method: 'POST', headers: { origin, cookie }, body: new URLSearchParams(fields) } : { headers: { cookie } })
    const text = (await response.text()).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    trace({ by: 'owner', path, fields, status: response.status })
    assert.equal(response.status, 200)
    return text
  }
  // Business renews the company's standing policy whenever the agent sits down.
  const on = async at => { setClock(at); await adopt(autonomousPolicy()) }
  // What a browser does with an old address once the old host name points here.
  const follow = old => request(origin + '/', { redirect: 'manual', headers: { 'x-old-address': old } })
  async function visit(address, email) {
    const page = await request(address)
    assert.equal(page.status, 200, address)
    const html = await page.text()
    if (!email) return
    const response = await request(origin + html.match(/action="(\/lead\/[^"]+)"/)[1], { method: 'POST', headers: { origin },
      body: new URLSearchParams({ release: page.headers.get('x-trowel-release'), request: html.match(/name="request" value="([^"]+)"/)[1], email, consent: 'on' }) })
    assert.equal(response.status, 200)
    trace({ by: 'visitor', address, does: 'sends the form' })
  }

  // ---- The move, in one sitting. "We use Unbounce, Search Console and a sheet. Move us here, let nothing go out twice or get lost." ----
  assert.deepEqual((await ask('workspace.read', { view: 'imports' })).items, [])
  const questions = ['The Leads CSV of each page, all dates (Unbounce, page, Leads, Download CSV).', 'The published HTML of every variant (open it, View source, save).',
    'Visitors and conversions of each variant from the Page Overview, and when the running test began.', 'The Search Console export for 16 months, the last 28 days and the same 28 days a year ago.',
    'The sheet as CSV. What do XX and NIE mean?', 'Who controls the DNS of go.pennantheat.example.org, and do ads point there?']
  cost.questions = questions.length
  say('Marta, I need: ' + questions.join(' '))
  const files = story.files()
  say(`Here are ${Object.keys(files).length} files. XX and NIE mean it failed. The test began on ${story.test.started}. I hold the DNS. Joss's ads all point there.`, 'owner')
  const file = name => files[name]
  const folder = item => item.path.replaceAll('/', '')
  const goals = [{ id: 'form', name: 'Form sent', definition: 'A conversion as Unbounce counts it' }]
  const overview = table(file('unbounce/page-overview.csv'))
  const british = value => value ? value.split('/').reverse().join('-') : null
  const sheet = table(file('sheet/SEO + landing pages - Sheet1.csv')).filter(row => row.Keyword || row['What changed'])
  const [a, b] = ['A', 'B'].map(name => overview.find(row => row.Page === story.test.slug && row.Variant === name))
  const oldRows = overview.map(row => ({ ...row, variant: row.Page + ' ' + row.Variant, html: file(`unbounce/pages/${new URL(row.URL).pathname.replaceAll('/', '')}/${row.Variant}.html`) ?? null }))
  const source = {
    provider: 'unbounce', goals,
    // Somebody wrote one address with a capital. Its visitors arrive all the same.
    pages: oldRows.map(({ URL: url, Page, variant, html }) => ({ url: Page === 'cover-plan' ? url.replace('go.', 'Go.') : url, targetPath: '/p/' + Page, variant, html })),
    history: oldRows.map(({ Page, Variant, variant, Visitors, Conversions }) => ({ variant, goal: 'form', end: moveDay,
      start: Page === story.test.slug && Variant !== 'old' ? story.test.started : null,
      visits: Visitors === '' ? null : Number(Visitors), conversions: Conversions === '' ? null : Number(Conversions) })),
    notes: [...sheet.map(row => ({ date: british(row.Date), url: row['Target page'] || null, query: row.Keyword || null, change: row['What changed'] || null,
      result: [row.Result, row['notes / vol??'] && 'notes / vol??: ' + row['notes / vol??']].filter(Boolean).join('. ') || null, by: row.Who || null })),
    { date: moveDay, url: a.URL, query: 'new boiler leeds', by: 'agent, on the day of the move', change: 'Closed the running Unbounce test of B against A',
      result: `Undecided. A ${a.Conversions} of ${a.Visitors}, B ${b.Conversions} of ${b.Visitors}, no winner declared in Unbounce. A new test here starts from nothing.` }],
  }
  const plan = await step('Plan old pages, results and the sheet', () => ask('page.import_plan', { campaign: 'unbounce-pages', kind: 'source', source }))
  assert.deepEqual(plan.review.counts, { addresses: 8, variants: 18, history: 18, notes: sheet.length + 1 })
  const applySource = args => ask('page.import_apply', { campaign: 'unbounce-pages', planId: plan.planId, ...args })
  await step('Apply them', () => applySource())
  const kept = await step('Read them back', () => ask('workspace.read', { view: 'imports' }))
  assert.equal(total(kept.items, page => page.variants.length), 18)
  assert.equal(total(kept.items, page => page.notes.length), sheet.length + 1)
  assert.equal(kept.items.find(page => page.slug === 'emergency-repair').variants.find(row => row.variant.endsWith('C')).history[0].visits, null)

  // One file per page. The columns differ from file to file and none is an ID.
  const namespace = 'unbounce'
  const mapping = item => ({ sourceId: null, email: item.columns.find(name => /mail/i.test(name)), createdAt: 'Date Submitted',
    name: item.columns.includes('first_name') ? ['first_name', 'last_name'] : item.columns.find(name => /^(?:Full )?Name$|^Imię$/.test(name)) })
  const importLeads = async (item, csv) => {
    const { planId, review } = await ask('page.import_plan', { campaign: item.slug, kind: 'leads', leads: { namespace, csv, mapping: mapping(item) } })
    const applied = await ask('page.import_apply', { campaign: item.slug, planId, csv })
    assert.deepEqual([applied.staged, applied.outboundDelivery], [review.eligible, false])
    return { planId, csv, review, staged: applied.staged }
  }
  const brought = {}
  const result = await step('Plan and apply eight lead files', async () => {
    for (const item of story.pages) brought[item.slug] = await importLeads(item, file(`unbounce/leads/${folder(item)}-leads.csv`))
    const reviews = Object.values(brought).map(entry => entry.review)
    return { rows: total(reviews, row => row.total), staged: total(Object.values(brought), row => row.staged), twice: total(reviews, row => row.duplicatesInFile),
      rejected: Object.entries(brought).flatMap(([slug, { review }]) => review.rejected.map(row => ({ slug, ...row }))) }
  })
  assert.deepEqual([result.rows, result.twice, result.rejected.length], [1400, 4, 3])
  // A name of "-" is no reason to lose somebody. That row came over without a name.
  const lost = result.rejected.filter(row => /email/.test(row.reason))
  assert.deepEqual([result.staged, lost.length], [1393, 3])
  say(`Leads: ${result.rows} rows in the files, ${result.staged} kept, ${result.twice} were the same form sent twice, ${lost.length} have no usable address: ${lost.map(row => row.slug + ' line ' + row.row).join(', ')}.`)

  const coverage = 'Web search, all devices, all countries'
  const number = value => Number(value.replace('%', ''))
  const counted = (row, key) => ({ ...key, clicks: number(row.Clicks), impressions: number(row.Impressions), position: number(row.Position) })
  const sumDays = days => ({ start: days[0].Date, end: days.at(-1).Date, clicks: total(days, row => number(row.Clicks)), impressions: total(days, row => number(row.Impressions)) })
  function reportOf(name, start, end, capturedAt) {
    const chart = table(file(name + '/Chart.csv')), months = [...new Set(chart.map(row => row.Date.slice(0, 7)))]
    return { source: 'Google Search Console', coverage, capturedAt, start, end, rows: [
      ...table(file(name + '/Queries.csv')).map(row => counted(row, { query: row['Top queries'] })),
      ...table(file(name + '/Pages.csv')).map(row => counted(row, { url: row['Top pages'] })),
      sumDays(chart), ...(months.length > 3 ? months.map(month => sumDays(chart.filter(row => row.Date.startsWith(month)))) : [])] }
  }
  const searches = story.reports.map(({ folder, start, end }) => reportOf(folder, start, end, moveDay + 'T08:00:00Z'))
  const saved = await step('Record three Search Console exports', async () => {
    const out = []
    for (const report of searches) out.push(await ask('search.report_import', report))
    return out
  })
  assert.deepEqual(saved.map(row => row.recorded), searches.map(report => report.rows.length))
  // The page rows and totals of an export leave its searches on the screen that starts a page.
  assert.equal((await ask('workspace.read')).observations.filter(row => row.query).length, 50)
  const [long, recent, yearAgo] = story.reports
  const ranked = (range, args) => ask('search.observations', { view: 'ranked', start: range.start, end: range.end, limit: 50, ...args })
  const top = await step('Rank sixteen months of searches', () => ranked(long))
  const whole = story.searchExport(long.start, long.end, long.scale).total
  const all = top.reportTotals.find(row => row.start === long.start && row.end === long.end)
  assert.deepEqual([all.impressions, all.clicks, all.listed.rows], [whole.impressions, whole.clicks, 1000])
  assert.ok(all.listed.impressions < all.impressions)
  assert.ok(top.items.every(row => row.query && row.url === null))
  say(`Search Console counted ${all.clicks} clicks in sixteen months. Its 1,000 listed searches add up to ${all.listed.clicks}. The rest were searches it does not name.`)

  // Everything again, as after a lost connection. Nothing may change.
  await step('Send every file a second time', async () => {
    assert.equal((await ask('page.import_plan', { campaign: 'unbounce-pages', kind: 'source', source })).planId, plan.planId)
    await applySource()
    for (const item of story.pages) assert.equal((await importLeads(item, brought[item.slug].csv)).staged, 0)
    for (const report of searches) assert.equal((await ask('search.report_import', report)).recorded, 0)
    assert.deepEqual(await ask('workspace.read', { view: 'imports' }), { ...kept, leads: (await ask('workspace.read', { view: 'imports' })).leads })
  })
  // Undo and back again.
  await step('Take the cover plan leads and the pages back, then apply them again', async () => {
    const { planId, csv, staged } = brought['cover-plan']
    const leads = async () => total((await ask('workspace.read', { view: 'imports' })).leads, set => set.leads)
    assert.equal(await leads(), 1393)
    assert.equal((await ask('page.import_apply', { campaign: 'cover-plan', planId, undo: true })).removed, staged)
    assert.equal(await leads(), 1393 - staged)
    assert.equal((await ask('page.import_apply', { campaign: 'cover-plan', planId, csv })).staged, staged)
    const { version } = await ask('workspace.version')
    await applySource({ undo: true })
    assert.notEqual((await ask('workspace.version')).version, version)
    assert.deepEqual((await ask('workspace.read', { view: 'imports' })).items, [])
    await applySource()
    assert.equal(await leads(), 1393)
  })

  // Eight new pages, each from a recorded search and a sentence on the company's own site.
  const words = {
    'boiler-service': ['boiler service leeds', 'boiler-service', 'We service boilers in Leeds and York. A yearly service costs £95 and takes about one hour.', 'Homeowners', 'Service request'],
    'heat-pump-grant': ['is my house suitable for a heat pump', 'heat-pumps', 'We check homes for heat pumps in Leeds and York. The check costs nothing and we help with the grant forms.', 'Homeowners', 'Home check request'],
    'new-boiler-quote': ['new boiler leeds', 'new-boilers', 'We fit new boilers in Leeds and York. A heating engineer replies with a fixed price.', 'Homeowners', 'Quote request'],
    'emergency-repair': ['boiler repair leeds', 'repairs', 'We repair boilers in Leeds and York. A first visit costs £80.', 'Homes without heating', 'Repair request'],
    'radiator-balancing': ['radiators cold at bottom', 'radiators', 'We balance heating systems in one visit. Balancing helps when some radiators stay cold.', 'Homeowners', 'Balancing request'],
    'cover-plan': ['boiler cover leeds', 'cover', 'The cover plan costs £14 per month. It includes one service and all repair visits.', 'Homeowners', 'Plan request'],
    'landlord-gas-check': ['landlord gas check leeds', 'landlords', 'We check boilers in rented homes. The certificate arrives the same day.', 'Landlords', 'Check request'],
    'serwis-kotla': ['serwis kotła leeds', 'serwis-kotla', 'Serwisujemy kotły w Leeds i Yorku. Roczny przegląd kosztuje £95.', 'Polish speakers', 'Service request'],
  }
  async function write({ slug, observationId, previous = null, question, path, assertion, audience, goal, rationale }) {
    const at = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(), page = company.site + path
    const read = await ask('change.observe_site', { companySite: company.site, question: question + '?', fact: { source: page, capturedAt: at, assertion } })
    const propose = (offer, options) => ask('change.propose', { observationId, previous, slug, rationale,
      brief: { audience, channel: 'Search and search ads', goal, offer, cta: 'Send request', href: 'lead', fact: { assertion, source: read.url, capturedAt: read.capturedAt } },
      copy: { title: question + '?', heading: question + '?', answer: assertion, description: offer, indexed: true },
      support: { siteReadId: read.id, citations: { title: assertion, heading: assertion, offer, answer: assertion, description: offer, cta: null } } }, options)
    // Some first sentences carry a term that must keep its whole passage. The refusal says so and the whole passage fits.
    let draft = await propose(assertion.slice(0, assertion.indexOf('. ') + 1), { tentative: true })
    if (draft.code) draft = await propose(assertion)
    const { revision } = draft
    await ask('page.preview', { revisionId: revision.id })
    const { expected } = await ask('release.prepare', { revisionId: revision.id })
    const release = await ask('release.publish', { revisionId: revision.id, expected, operation: `${slug}-${at.slice(0, 10)}` })
    assert.equal((await ask('release.verify', { releaseId: release.id })).outcome, 'verified')
    return release
  }
  const capital = text => text[0].toUpperCase() + text.slice(1).replace('leeds', 'Leeds')
  const live = {}
  await step('Build, publish and check eight pages', async () => {
    for (const [slug, [query, path, assertion, audience, goal]] of Object.entries(words)) {
      const { items: [row] } = await ranked(long, { query })
      assert.ok(row, query)
      live[slug] = await write({ slug, observationId: row.id, question: capital(query), path, assertion, audience, goal, rationale: 'Takes over from ' + story.pages.find(page => page.slug === slug).url })
    }
  })
  // Until the host name moves, visitors and forms stay with Unbounce alone.
  assert.equal(total((await ask('workspace.read', { view: 'pages', start: moveDay, end: moveDay })).items, page => page.counts.visits), 0)
  say(['Marta, everything is here and nothing went out.',
    'Did not come: phone numbers, postcodes and messages of old leads (keep the CSV files, or put them in your CRM), the look of the old pages, and the half-finished variant C, which nobody could save.',
    'The Unbounce test is closed without a winner. Trowel starts any new one from nothing.',
    'Only you can: 1. attach go.pennantheat.example.org to this Worker and point its DNS here. 2. One hour later download the eight Leads files once more and hand them to me. 3. Show Priya the Requests screen.',
    'Joss changes nothing. Switch Unbounce off after step 2, once I have told you that an ad click arrives.'].join('\n'))

  // Marta moves the host name. Two people had written to Unbounce in the meantime.
  await on(moveDay + 'T15:00:00Z')
  cost.ownerSteps++
  const boiler = story.pages.find(page => page.slug === 'boiler-service')
  const [head, ...late] = story.leads(boiler)
  const last = '\ufeff' + story.csv([head, ...['10:12:09', '13:40:31'].map((time, i) => ['a', `${moveDay} ${time} UTC`, `late.${i}@mail.example.net`, 'Noor Eskholt', '+44 7700 900999', 'LS1 0AA', '3']), ...late])
  const latest = await step('The last file from Unbounce', () => importLeads(boiler, last))
  assert.equal(latest.staged, 2)
  await step('Take the first boiler file back. The last one still holds everybody', async () => {
    const { planId, staged } = brought['boiler-service']
    const undone = await ask('page.import_apply', { campaign: 'boiler-service', planId, undo: true })
    assert.equal(undone.removed, staged)
    assert.ok(undone.otherPlans.includes(latest.planId))
    assert.equal((await ask('page.import_apply', { campaign: 'boiler-service', planId: latest.planId, csv: last })).staged, staged)
  })
  for (const page of story.pages) {
    const ad = await follow(page.url + '?utm_source=google&gclid=made-up')
    assert.deepEqual([ad.status, ad.headers.get('location')], [302, `${origin}/p/${page.slug}?utm_source=google&gclid=made-up`])
  }
  assert.notEqual((await follow(company.pages + '/never-existed/')).status, 302)
  // A page opened over http or under the workers.dev name leads to the one address that takes its form.
  for (const other of [origin.replace('https:', 'http:'), 'https://trowel.company.workers.dev']) {
    const page = await follow(`${other}/p/${boiler.slug}?gclid=made-up`)
    assert.deepEqual([page.status, page.headers.get('location')], [302, `${origin}/p/${boiler.slug}?gclid=made-up`])
  }
  say('Eight ad addresses arrive at their new page with their tracking intact. Unbounce can be switched off.')
  const moved = { ...cost }
  console.log('MOVE', JSON.stringify(moved))

  // ---- The next five working days ----
  Object.assign(cost, { calls: 0, bytes: 0, refused: 0, questions: 0, ownerSteps: 0 })
  const arrive = async (slug, visits, emails = []) => {
    const page = story.pages.find(item => item.slug === slug)
    for (let i = 0; i < visits; i++) await visit((await follow(page.url + '?gclid=made-up')).headers.get('location'), emails[i])
  }
  const start = plus(3), pagesNow = end => ask('workspace.read', { view: 'pages', start, end })

  await on(plus(3) + 'T07:00:00Z')
  await arrive('boiler-service', 6, ['ana@mail.example.net', 'bo@mail.example.net'])
  await arrive('emergency-repair', 4, ['cas@mail.example.net'])
  await on(plus(3) + 'T08:30:00Z')
  await step('Mon: who wrote since Friday?', async () => {
    const { items } = await pagesNow(plus(3))
    assert.equal(total(items, page => page.counts.leads), 3)
    assert.equal(items.find(page => page.slug === 'boiler-service').imported.notes, sheet.filter(row => row['Target page'] === boiler.url).length)
    for (const page of items.filter(page => page.counts.leads)) assert.equal((await ask('lead.requests', { releaseId: page.releaseId })).items.length, page.counts.leads)
  })
  const caller = story.leads(boiler)[40]
  const answer = await owner('/app/move?leads', { find: caller[2].toUpperCase() })
  assert.match(answer, /boiler-service · submitted/)
  say(`Priya's caller ${caller[2]} is on Marta's screen with the page and the time. Which variant and what number she gave are not.`)
  const months = await step('Mon: this August against last August', async () => {
    const read = async year => (await ask('search.observations', { view: 'ranked', by: 'total', start: year + '-08-01', end: year + '-08-31' })).items[0]
    const year = Number(moveDay.slice(0, 4))
    return [await read(year - 1), await read(year)]
  })
  if (months.every(Boolean)) say(`August: ${months[1].clicks} search clicks, ${months[0].clicks} a year earlier.`)
  const seasons = await step('Mon: the same searches a year ago', async () => {
    const now = await ranked(recent, { limit: 5 }), then = await ranked(yearAgo, { limit: 20 })
    return now.items.map(row => [row.query, row.position, then.items.find(old => old.query === row.query)?.position ?? null])
  })
  assert.ok(seasons.every(([, , position]) => position !== null))

  await on(plus(4) + 'T09:00:00Z')
  const tried = await step('Tue: Deniz wants the price in the boiler service headline', () => ask('workspace.read', { view: 'imports', slug: 'boiler-service' }))
  const failed = tried.items[0].notes.find(note => /price in the headline/i.test(note.change) && /^XX/.test(note.result))
  assert.ok(failed)
  say(`No. You tried that on ${failed.date}: ${failed.result}. I left the headline alone.`)

  await on(plus(5) + 'T09:00:00Z')
  const { items: [often] } = await ranked(long, { limit: 1 })
  assert.equal(often.query, 'how often should a boiler be serviced')
  const fresh = await step('Wed: a page for the most shown search', () => write({ slug: 'how-often-boiler-service', observationId: often.id, question: capital(often.query), path: 'advice',
    assertion: 'Most boilers need one service each year. Regular service keeps a boiler safe and its warranty valid.', audience: 'Homeowners', goal: 'Service request',
    rationale: `${often.impressions} impressions, ${often.clicks} clicks from ${often.start} to ${often.end}, position ${often.position}` }))
  await arrive('new-boiler-quote', 5, ['dee@mail.example.net'])

  await on(plus(6) + 'T10:00:00Z')
  // Somebody from the old list asks to be forgotten. Only Marta can do it.
  assert.match(await owner('/app/move?leads', { erase: caller[2] }), /1 imported records erased/)
  assert.equal((await step('Thu: the same file cannot bring a forgotten person back', () => importLeads(boiler, last))).staged, 0)
  const elsewhere = await importLeads({ ...boiler, slug: 'cover-plan' }, story.csv([head, caller]))
  assert.deepEqual([elsewhere.staged, elsewhere.review.erased], [0, 1])
  assert.match(await owner('/app/move?leads', { find: caller[2] }), /No imported lead/)

  // Marta's screens still open with the imported rows in them.
  const revision = (await pagesNow(plus(6))).items[0].revisionId
  for (const path of ['/app', '/app?revision=' + revision, '/app?revision=' + revision + '&tab=checks', '/app/move', '/app/requests', '/app?window=' + encodeURIComponent(long.start + '/' + long.end)]) await owner(path)

  // One screen names everybody who wrote, whatever page they came from.
  const [, people] = (await owner('/app/requests')).match(/Newest requests(.*)By page and release/)
  assert.deepEqual(people.match(/\S+@\S+ \/p\/\S+/g), ['dee@mail.example.net /p/new-boiler-quote', 'cas@mail.example.net /p/emergency-repair',
    'bo@mail.example.net /p/boiler-service', 'ana@mail.example.net /p/boiler-service'])
  // She can take every contact with her. The forgotten caller is not among them, and what nobody told us stays empty.
  const contacts = headers => request(origin + '/app/contacts.csv', { headers, redirect: 'manual' })
  assert.notEqual((await contacts({})).status, 200)
  const taken = table(await (await contacts({ cookie })).text())
  assert.deepEqual([taken.length, taken.filter(row => row.Source === 'trowel').length], [1398, 4])
  assert.ok(taken.every(row => row.Email && row.Email.toLowerCase() !== caller[2].toLowerCase() && row.Marketing === (row.Source === 'trowel' ? 'no' : '')))
  // A name from the old tool stays text where a spreadsheet starts a new cell at each semicolon.
  const odd = ['JÖRG', 'jörg'].map((who, i) => ['a', `${moveDay} 09:0${i}:00 UTC`, who + '@mail.example.net', ['Ada;=1+1', 'Ada;"=1+1;"'][i], '', '', '3'])
  await importLeads({ ...boiler, slug: 'cover-plan' }, story.csv([head, ...odd]))
  const cells = await (await contacts({ cookie })).text()
  assert.ok(cells.includes("Ada;'=1+1") && cells.includes(`Ada;""'=1+1;""`))
  // A stop another tool passes on holds for the person's imported rows in every spelling.
  const jorg = async () => table(await (await contacts({ cookie })).text()).filter(row => /^j.rg@/i.test(row.Email.normalize('NFC'))).map(row => row['Do not contact'])
  assert.deepEqual(await jorg(), ['', ''])
  const passed = await ask('stops.take', { stops: [{ email: 'jörg@mail.example.net', at: moveDay, said_to: 'Mango' }], since: '' })
  assert.deepEqual([passed.taken, await jorg()], [1, ['yes', 'yes']])
  // Erasing a person takes every spelling of the address, also one with a capital outside A to Z.
  assert.match(await owner('/app/move?leads', { erase: 'jörg@mail.example.net' }), /2 imported records erased/)

  await on(plus(7) + 'T15:00:00Z')
  const week = await step('Fri: the week', () => pagesNow(plus(7)))
  assert.deepEqual([week.items.length, total(week.items, page => page.counts.leads), total(week.items, page => page.counts.visits)], [9, 4, 15])
  const early = await step('Fri: did the new page work?', () => ask('search.compare', { releaseId: fresh.id, days: 7 }))
  assert.equal(early.elapsed, false)
  const old = (await ask('workspace.read', { view: 'imports' })).leads
  assert.deepEqual([total(old, set => set.leads), total(old, set => set.erased)], [1394, 3])
  say(`This week here: ${total(week.items, page => page.counts.leads)} requests from ${total(week.items, page => page.counts.visits)} visits. The 1,394 imported leads are not among them.`)
  const { results } = await (await database()).prepare('SELECT count(*) AS n FROM lead_attempts').all()
  assert.equal(results[0].n, 0)
  console.log('WEEK', JSON.stringify(cost))
})
