// A confirmed goal comes from another server. Where none is connected the count is unknown, and unknown is never zero.
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { origin } from './agent-installation.mjs'
import { href, pages, trowel } from './experiment-pages.mjs'
import { manager, yes, no } from './delegated-qualification.mjs'
import { campaignOutput } from '../src/trowel/agent/input.ts'
import { configuredHandoff, readGoalReference } from '../src/trowel/outcomes/handoff.ts'
import { receiptHash } from '../src/trowel/outcomes/receipts.ts'
import { goalNote, goalReceiver } from '../src/trowel/outcomes/reported-goals.ts'
import { validateSchema } from '../src/modules/agent-door/json-schema.ts'

function shown(html) {
  const [, attributes, value] = /<dd data-metric="goals"([^>]*)>([^<]+)<\/dd>/.exec(html)
  if (!attributes.includes('class="unreported"')) return value
  assert.ok(value.trim())
  assert.doesNotMatch(value, /\d/)
  return null
}
function receiverNotice(html) {
  const notice = /<small id="goal-receiver">([^<]+)<\/small>/.exec(html)?.[1]
  assert.equal(/<dd data-metric="goals"[^>]*aria-describedby="goal-receiver"/.test(html), !!notice)
  return notice
}

test('a receiver is connected once it has the secret that signs goals', () => {
  for (const secret of [undefined, '', 'x'.repeat(31)]) assert.equal(goalReceiver({ TROWEL_GOAL_SECRET: secret }), false)
  assert.equal(goalReceiver({ TROWEL_GOAL_SECRET: 'x'.repeat(32) }), true)
})

test('goals nobody can confirm are not reported on any screen or in any result', async t => {
  const { env, call, publish, confirm, screen } = await pages(t)
  const a = await publish('A team trial?')
  const results = args => call('campaign.results', args)
  const live = async () => (await call('workspace.read', { view: 'pages' })).items[0]

  let report = await results({ releaseId: a.id })
  assert.deepEqual([report.current.counts.goals, report.goalReceiver], [null, 'none'])
  assert.equal(report.goalNote, goalNote)
  assert.ok(validateSchema(campaignOutput, report))
  assert.equal((await call('workspace.read', {})).totals.goals, null)
  assert.deepEqual([(await live()).counts.goals, (await live()).releases[0].counts.goals], [null, null])
  let html = await screen('/app?revision=' + a.revision + '&tab=results')
  assert.equal(shown(html), null)
  const missing = receiverNotice(html)
  assert.ok(missing)

  // Connected and nothing confirmed yet is a measured zero.
  env.TROWEL_GOAL_SECRET = randomUUID()
  report = await results({ releaseId: a.id })
  assert.deepEqual([report.current.counts.goals, report.goalReceiver], [0, 'connected'])
  assert.ok(validateSchema(campaignOutput, report))
  html = await screen('/app?revision=' + a.revision + '&tab=results')
  assert.equal(shown(html), '0')
  assert.equal(receiverNotice(html), undefined)

  // What was confirmed stays counted after the receiver is taken away. The next release has none to compare it with.
  await confirm(a.id)
  delete env.TROWEL_GOAL_SECRET
  assert.equal((await results({ releaseId: a.id })).current.counts.goals, 1)
  html = await screen('/app?revision=' + a.revision + '&tab=results')
  assert.equal(shown(html), '1')
  const retained = receiverNotice(html)
  assert.ok(retained && retained !== missing)
  const b = await publish('Looking for a team trial?', a)
  const compared = await call('search.compare', { releaseId: b.id, previousReleaseId: a.id })
  assert.deepEqual([compared.previous.counts.goals, compared.current.counts.goals, compared.delta.goals], [1, null, null])
  assert.equal(compared.delta.clicks, 0)
})

test('a test on confirmed goals decides nothing while no receiver reports them', async t => {
  const { env, call, write, publish, screen } = await pages(t)
  env.TROWEL_GOAL_SECRET = randomUUID()
  env.TROWEL_GOAL_DESTINATION = href
  const a = await publish('A team trial?'), b = await publish('Looking for a team trial?', a)
  const plan = await write('experiment.prepare', { id: 'trial', url: a.url, hypothesis: 'A shorter question brings more trials.', goal: 'Trial signup',
    controlReleaseId: a.id, treatmentReleaseId: b.id, source: 'local', consentMode: 'explicit', assignmentWindowSeconds: 60, minimumSamplePerArm: 1 })
  await write('experiment.start', { id: 'trial', expected: plan.expected })
  const report = async () => (await call('experiment.results', { id: 'trial' })).report
  assert.deepEqual([(await report()).control.completions, (await report()).goalReceiver], [0, 'connected'])
  delete env.TROWEL_GOAL_SECRET
  const silent = await report()
  assert.deepEqual([silent.control.completions, silent.control.matureConverted, silent.treatment.matureCompletionRate, silent.interval], [null, null, null, null])
  assert.deepEqual([silent.decision, silent.goalReceiver, silent.reasons.includes('goals_not_reported')], ['inconclusive', 'none', true])
  const table = /<section id="test"[\s\S]*?<\/section>/.exec(await screen('/app?revision=' + b.revision + '&tab=results'))[0]
  const completions = [...table.matchAll(/<td>([^<]+)<\/td><\/tr>/g)].map(match => match[1])
  assert.equal(completions.length, 2)
  assert.ok(completions.every(value => value.trim() && !/\d/.test(value)))
  assert.ok(silent.goalCoverage && table.includes(silent.goalCoverage))
})

const day = 86_400_000

test('a replacement keeps quiet requests separate from the earlier offer’s late confirmation across restart and restore', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'trowel-campaign-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const midnight = (Math.floor(Date.now() / day) + 2) * day
  t.mock.timers.enable({ apis: ['Date'], now: midnight - 600_000 })
  const { env, sql, publish, call, write, get, inquire, confirm, renew, screen } = await pages(t, join(dir, 'installation.db'))
  env.TROWEL_GOAL_SECRET = randomUUID()
  env.TROWEL_GOAL_DESTINATION = href
  const trial = await publish('A team trial?')
  const html = await (await get('/p/trial')).text()
  const click = await get(/href="(\/go\/[^"]+)"/.exec(html)[1].replaceAll('&amp;', '&'))
  assert.equal(click.status, 303)
  const original = await readGoalReference(new URL(click.headers.get('location')), origin, configuredHandoff(env))
  assert.equal(original, trial.id)

  t.mock.timers.tick(60_000)
  const demo = await publish('A team demo?', trial, { form: true, goal: 'Demo request',
    offer: { source: 'https://studio.example.org/plans', capturedAt: new Date().toISOString(), assertion: 'Book a guided demo for your team.' } })
  const pair = { releaseId: demo.id, previousReleaseId: trial.id }
  const read = (args, name = 'campaign.results') => call(name, args, { scope: 'trowel:campaign:read trowel:search:read' })
  for (let i = 0; i < 50; i++) {
    for (let j = 0; j < 3; j++) assert.equal((await get('/p/trial?utm_campaign=busy-' + i)).status, 200)
  }
  const labels = { utm_source: 'bulletin', utm_campaign: 'workshop' }
  async function check(leads) {
    const report = await read(pair)
    assert.ok(validateSchema(campaignOutput, report))
    const { named, others, othersWithLeads } = report.campaigns
    assert.equal(named.length, 50)
    assert.ok(named.every(row => row.visits === 3 && row.leads === 0))
    assert.deepEqual(others, { visits: leads, clicks: 0, leads })
    assert.deepEqual(othersWithLeads, {
      items: [{ ...labels, utm_medium: null, utm_content: null, ...others }], more: false,
    })
    assert.equal(sql.prepare('SELECT count(*) AS n FROM lead_receipts WHERE release_id=?').get(demo.id).n, leads)
    assert.equal(report.inquiryRelay.localOnly, leads)
    assert.deepEqual(report.current.counts, { visits: 150 + leads, clicks: 0, leads, goals: 0 })
    assert.deepEqual([report.previous.goal, report.current.goal], ['Trial signup', 'Demo request'])
    assert.deepEqual([report.delta.leads, report.delta.goals], [leads, null])
    return report
  }
  const replay = await inquire(demo, 1, { labels })
  await check(1)
  sql.close()
  sql.open()
  await replay()
  await check(1)
  // A fresh form from the same address is a distinct request.
  await inquire(demo, 1, { labels })
  const before = await check(2)
  assert.equal(before.previous.counts.goals, 0)

  t.mock.timers.setTime(midnight + 60_000)
  await renew()
  const event = randomUUID()
  await confirm(original, event)
  await confirm(original, event)
  const after = await check(2)
  assert.deepEqual(after.campaigns, before.campaigns)
  assert.deepEqual(after.previous.counts, { visits: 1, clicks: 1, leads: 0, goals: 1 })
  assert.equal((await read({ ...pair, days: 1 })).previous.counts.goals, 0)
  assert.deepEqual(await read(pair, 'search.compare'), after)

  const restored = await write('release.rollback', { releaseId: trial.id, expected: demo.id, operation: randomUUID() })
  assert.equal(restored.revision, trial.revision)
  assert.notEqual(restored.id, trial.id)
  const returned = await read({ releaseId: restored.id, previousReleaseId: demo.id })
  assert.deepEqual(returned.current.counts, { visits: 0, clicks: 0, leads: 0, goals: 0 })
  assert.deepEqual(returned.previous, after.current)
  assert.deepEqual(returned.campaigns.othersWithLeads, { items: [], more: false })
  assert.deepEqual((await read({ releaseId: returned.previous.releaseId })).campaigns, after.campaigns)
  assert.deepEqual(await read(pair), after)
  const results = '/app?revision=' + trial.revision + '&tab=results'
  assert.equal(shown(await screen(results)), '0')
  assert.equal(shown(await screen(results + '&release=' + trial.id)), '1')
})

test('a late signup stays on its original page and release, independent of requests and corrections', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-04T23:50:00Z') })
  const { env, call, publish, get, inquire, confirm, screen, renew } = await pages(t)
  async function at(time) {
    t.mock.timers.setTime(Date.parse(time))
    await renew()
  }
  env.TROWEL_GOAL_SECRET = randomUUID()
  env.TROWEL_GOAL_DESTINATION = href
  const atlas = await publish('A team trial?', null, { slug: 'atlas' })
  const birch = await publish('Looking for a team trial?', null, { slug: 'birch' })
  async function visits(page, clicks) {
    let reference
    for (let i = 0; i < 4; i++) {
      const html = await (await get(new URL(page.url).pathname)).text()
      if (i >= clicks) continue
      const path = /href="(\/go\/[^"]+)"/.exec(html)[1].replaceAll('&amp;', '&')
      const redirect = await get(path)
      assert.equal(redirect.status, 303)
      reference = await readGoalReference(new URL(redirect.headers.get('location')), origin, configuredHandoff(env))
      assert.equal(reference, page.id)
    }
    return reference
  }
  await visits(atlas, 3)
  const signup = await visits(birch, 1)

  await at('2027-01-04T23:55:00Z')
  const request = { goal: 'Demo request', form: true }
  const a = await publish('A team trial?', atlas, { ...request, slug: 'atlas' })
  const b = await publish('Looking for a team trial?', birch, { ...request, slug: 'birch' })
  await inquire(a, 1)
  await inquire(a, 2)
  const { items } = await call('lead.requests', { releaseId: a.id }, { scope: 'trowel:lead:read' })
  await inquire(a, 3, { headers: { DNT: '1' } })
  await inquire(b, 4)
  const assessor = manager({ call: (name, args, _, auth) => call(name, args, auth) })
  const decide = async ({ id }, evidence) => assessor.submit(await assessor.prepare({ releaseId: a.id, id }, evidence))
  for (const item of items) await decide(item, yes)
  const reviewer = sub => (name, args) => call(name, args, { act: { sub, name: 'Report reader', specialist: 'acquisition' },
    scope: 'trowel:lead:quality trowel:campaign:read trowel:workspace:read' })
  const first = reviewer('first-reviewer'), second = reviewer('second-reviewer')
  const quality = async read => (await read('lead.qualification', { releaseId: a.id, compareReleaseId: b.id }))
    .releases.map(r => [r.total, r.qualified, r.ruledOut, r.unknown])
  assert.deepEqual(await quality(first), [[3, 2, 0, 1], [1, 0, 0, 1]])
  const result = page => screen('/app?revision=' + page.revision + '&tab=results')
  for (const page of [atlas, birch]) assert.equal((await first('campaign.results', { releaseId: page.id })).current.counts.goals, 0)
  assert.equal(shown(await result(birch)), '0')

  // The signup server confirms one event after midnight, then retries it.
  await at('2027-01-05T00:05:00Z')
  const event = randomUUID()
  await confirm(signup, event)
  await confirm(signup, event)
  const report = (page, days) => second('campaign.results', { releaseId: page.id, days })
  assert.equal((await report(birch, 1)).current.counts.goals, 0)
  assert.deepEqual((await report(birch)).current.counts, { visits: 4, clicks: 1, leads: 0, goals: 1 })
  assert.deepEqual((await report(atlas)).current.counts, { visits: 4, clicks: 3, leads: 0, goals: 0 })
  assert.deepEqual((await report(a)).current.counts, { visits: 2, clicks: 0, leads: 2, goals: 0 })
  assert.deepEqual((await report(b)).current.counts, { visits: 1, clicks: 0, leads: 1, goals: 0 })
  assert.equal((await second('campaign.results', { releaseId: birch.id, previousReleaseId: atlas.id })).delta, null)
  assert.equal(shown(await result(birch)), '1')
  assert.equal(shown(await result(b)), '0')
  const history = await screen('/app?revision=' + b.revision + '&tab=checks')
  const path = '/app?revision=' + birch.revision + '&tab=results&release=' + birch.id
  const links = [...history.matchAll(/<a href="([^"]+)">[^<]+<\/a>/g)].map(m => m[1].replaceAll('&amp;', '&'))
  assert.ok(links.includes(path))
  const original = await screen(path)
  assert.ok(original.includes('data-release="' + birch.id + '" data-current="false"'))
  assert.ok(original.replace(/<[^>]+>/g, '').includes(birch.id.slice(0, 8)))
  assert.ok((await result(b)).includes('data-release="' + b.id + '" data-current="true"'))
  assert.equal(shown(original), '1')
  await screen(path.replace(birch.id, b.id), 404)
  const summary = await second('workspace.read', { revisionId: birch.revision })
  assert.equal(summary.totals.goals, 0)
  assert.deepEqual([summary.page.id, summary.current.release.id], [birch.revision, b.id])
  assert.ok(summary.goalNote.endsWith(goalNote) && summary.goalNote !== goalNote)
  await at('2027-01-05T12:05:00Z')
  await decide(items[1], no)
  await confirm(signup, event)
  assert.deepEqual(await quality(second), [[3, 1, 1, 1], [1, 0, 0, 1]])
  assert.equal((await report(birch)).current.counts.goals, 1)
  delete env.TROWEL_GOAL_SECRET
  assert.equal(shown(await result(birch)), '1')
  assert.equal(shown(await result(b)), null)
  const review = await second('workspace.read', { view: 'pages', start: '2027-01-05', end: '2027-01-05' })
  const page = review.items.find(p => p.slug === 'birch')
  assert.deepEqual(page.releases.map(r => [r.releaseId, r.goal, r.counts.goals]),
    [[birch.id, 'Trial signup', 1], [b.id, 'Demo request', null]])
})

test('compare signed receipts only for the same declared goal', async t => {
  const { env, call, publish, confirm } = await pages(t)
  env.TROWEL_GOAL_SECRET = randomUUID()
  const first = await publish('A team trial?')
  const second = await publish('Looking for a team trial?', first)
  const third = await publish('A team trial?', second, { goal: 'Demo booking' })
  await confirm(second.id)
  for (const name of ['campaign.results', 'search.compare']) {
    const same = await call(name, { releaseId: second.id, previousReleaseId: first.id })
    assert.equal(same.delta.goals, 1)
    const changed = await call(name, { releaseId: third.id, previousReleaseId: second.id })
    assert.deepEqual(changed.delta, { visits: 0, clicks: 0, leads: 0, goals: null })
    assert.deepEqual([changed.previous.goal, changed.current.goal], ['Trial signup', 'Demo booking'])
    assert.ok(changed.interpretation.startsWith(same.interpretation))
    assert.ok(changed.interpretation.length > same.interpretation.length)
    assert.deepEqual([changed.previous.counts.goals, changed.current.counts.goals], [1, 0])
    assert.ok(validateSchema(campaignOutput, changed))
  }
})

const parts = report => [report.decision, report.reasons.includes('goals_not_reported'), report.goalReceiver, report.goalReceiverAtFinish]
const higher = 'treatment_higher'

// One consented test on fictional visitors. Each has one assignment, one exposure and, unless told otherwise, one click.
async function trial(t, metric) {
  const site = await pages(t)
  const { env, sql, call, write, publish, screen } = site
  const secret = env.TROWEL_GOAL_SECRET = randomUUID()
  env.TROWEL_GOAL_DESTINATION = href
  const a = await publish('A team trial?'), b = await publish('Looking for a team trial?', a)
  const plan = await write('experiment.prepare', { id: 'trial', url: a.url, hypothesis: 'A shorter question brings more trials.', goal: 'Trial signup', metric,
    controlReleaseId: a.id, treatmentReleaseId: b.id, source: 'local', consentMode: 'explicit', assignmentWindowSeconds: 60, minimumSamplePerArm: 10 })
  await write('experiment.start', { id: 'trial', expected: plan.expected })
  async function seed(arm, count, { goals = 0, clicked = true, open = false } = {}) {
    const release = arm === 'control' ? a : b, now = Date.now(), clicks = []
    for (let i = 0; i < count; i++) {
      const visit = randomUUID(), clickId = randomUUID().replaceAll('-', '').repeat(2)
      sql.prepare('INSERT INTO tw_experiment_assignments(experiment_id,id,arm,expires_at) VALUES(?,?,?,?)').run('trial', visit, arm, open ? now + day : now - 1000)
      sql.prepare('INSERT INTO tw_experiment_visits(experiment_id,id,assignment_id,exposed_at,clicked_at,click_hash,goal_receipt) VALUES(?,?,?,?,?,?,?)')
        .run('trial', visit, visit, now - 3000, clicked ? now - 2000 : null, await receiptHash(release.id, 'click', clickId), i < goals ? visit : null)
      clicks.push({ releaseId: release.id, clickId })
    }
    return clicks
  }
  // The visitor's signup server, which signs with its own copy of the secret.
  async function report({ releaseId, clickId }) {
    const event = { releaseId, clickId, goal: 'Trial signup', occurredAt: new Date().toISOString(), eventId: randomUUID(), timestamp: Math.floor(Date.now() / 1000) }
    const signature = createHmac('sha256', secret).update(JSON.stringify(['trowel.goal.v2', origin, ...Object.values(event)])).digest('hex')
    return (await trowel(new Request(origin + '/api/trowel/goal', { method: 'POST', body: JSON.stringify({ ...event, signature }) }), env)).status
  }
  return { ...site, a, b, seed, report,
    results: () => call('experiment.results', { id: 'trial' }),
    read: async () => (await call('experiment.results', { id: 'trial' })).report,
    finish: (release = a) => write('experiment.finish', { id: 'trial', expected: plan.expected, releaseId: release.id }),
    connect: () => { env.TROWEL_GOAL_SECRET = secret },
    disconnect: () => { delete env.TROWEL_GOAL_SECRET },
    table: async () => /<section id="test"[\s\S]*?<\/section>/.exec(await screen('/app?revision=' + a.revision + '&tab=results'))[0],
  }
}

test('finishing a test without a receiver proves no winner, then or after a receiver is connected again', async t => {
  const { seed, read, results, finish, connect, disconnect, report, table } = await trial(t)
  await seed('control', 48)
  await seed('treatment', 48, { goals: 48 })
  const [late] = await seed('control', 1, { open: true })
  disconnect()
  const running = await read()
  assert.deepEqual(parts(running), ['inconclusive', true, 'none', undefined])
  assert.deepEqual([running.interval, running.control.matureCompletionRate, running.treatment.matureCompletionRate], [null, null, null])
  assert.equal((await finish()).goalReceiver, 'none')
  const finished = await read()
  assert.deepEqual(parts(finished), ['inconclusive', true, 'none', 'none'])
  // The goals that arrived stay counted. Without the others there is no rate and nothing to compare.
  assert.deepEqual([finished.control, finished.treatment, finished.interval], [running.control, running.treatment, null])
  assert.deepEqual([finished.control.completions, finished.treatment.completions, finished.treatment.matureConverted], [0, 48, 48])
  assert.deepEqual([finished.control.matureCompletionRate, finished.control.interval, finished.treatment.interval], [null, null, null])
  assert.ok(finished.goalCoverage && (await table()).includes(finished.goalCoverage))
  assert.doesNotMatch(await table(), /-?\d+\.\d{3}\D+-?\d+\.\d{3}/)

  assert.equal(await report(late), 404)
  connect()
  assert.deepEqual(parts(await read()), ['inconclusive', true, 'connected', 'none'])
  assert.equal(await report(late), 204)
  const later = await read()
  assert.deepEqual([later.control.completions, ...parts(later)], [1, 'inconclusive', true, 'connected', 'none'])
  assert.equal(later.goalCoverage, finished.goalCoverage)
  assert.ok((await table()).includes(later.goalCoverage))
  assert.equal((await finish()).goalReceiver, 'none')
  assert.equal((await results()).experiment.finished.goalReceiver, 'none')
})

test('a fully measured test keeps its direction after the receiver is taken away', async t => {
  const { seed, read, finish, disconnect, table } = await trial(t)
  await seed('control', 48)
  await seed('treatment', 48, { goals: 48 })
  // Nobody can confirm a trial for a visitor who never clicked, so this open window leaves nothing to miss.
  await seed('control', 1, { open: true, clicked: false })
  const running = await read()
  assert.deepEqual(parts(running), [higher, false, 'connected', undefined])
  assert.equal((await finish()).goalReceiver, 'connected')
  const finished = await read()
  assert.deepEqual(parts(finished), [higher, false, 'connected', 'connected'])
  disconnect()
  const removed = await read()
  assert.deepEqual(parts(removed), [higher, false, 'none', 'connected'])
  for (const report of [finished, removed]) {
    assert.deepEqual([report.control, report.treatment, report.interval], [running.control, running.treatment, running.interval])
  }
  const html = await table()
  assert.ok(removed.goalCoverage && html.includes(removed.goalCoverage))
  for (const bound of ['lower', 'upper']) assert.ok(html.includes(removed.interval[bound].toFixed(3)))
})

test('a trial that could still arrive after the finish holds the direction until a receiver is there for it', async t => {
  const { seed, read, finish, connect, disconnect, report } = await trial(t)
  await seed('control', 48)
  await seed('treatment', 48, { goals: 48 })
  const [late] = await seed('control', 1, { open: true })
  await finish()
  assert.deepEqual(parts(await read()), [higher, false, 'connected', 'connected'])
  disconnect()
  assert.deepEqual(parts(await read()), ['inconclusive', true, 'none', 'connected'])
  assert.equal(await report(late), 404)
  connect()
  assert.equal(await report(late), 204)
  assert.deepEqual([(await read()).control.completions, ...parts(await read())], [1, higher, false, 'connected', 'connected'])
  // The last open trial has arrived, so nothing is left to miss.
  disconnect()
  assert.deepEqual(parts(await read()), [higher, false, 'none', 'connected'])
})

test('no goals in a measured test is zero, and in a test that nobody measured it is not reported', async t => {
  for (const measured of [true, false]) {
    const { seed, read, finish, connect, disconnect } = await trial(t)
    await seed('control', 48)
    await seed('treatment', 48)
    if (!measured) disconnect()
    await finish()
    if (measured) disconnect()
    else connect()
    const report = await read()
    assert.equal(report.decision, 'inconclusive')
    assert.deepEqual([report.control.completions, report.treatment.matureCompletionRate], measured ? [0, 0] : [null, null])
    assert.deepEqual([report.interval === null, report.reasons.includes('interval_includes_parity')], [!measured, measured])
    t.mock.restoreAll()
  }
})

test('a finish with no recorded receiver state needs a receiver now to compare goals', async t => {
  for (const superseded of [false, true]) {
    const { a, b, sql, seed, read, results, write, finish, connect, disconnect, table } = await trial(t)
    await seed('control', 48)
    await seed('treatment', 48, { goals: 48 })
    if (superseded) await write('release.rollback', { releaseId: a.id, expected: b.id, operation: randomUUID() })
    else {
      await finish()
      // What every version before this one stored.
      sql.exec("UPDATE tw_experiments SET finished=json_remove(finished,'$.goalReceiver')")
    }
    const { experiment: { finished } } = await results()
    assert.deepEqual([!!finished.superseded, 'goalReceiver' in finished], [superseded, false])
    const historical = await read()
    assert.deepEqual(parts(historical), [higher, false, 'connected', 'not_recorded'])
    assert.ok(historical.goalCoverage && (await table()).includes(historical.goalCoverage))
    disconnect()
    assert.deepEqual(parts(await read()), ['inconclusive', true, 'none', 'not_recorded'])
    connect()
    assert.equal((await read()).decision, higher)
    t.mock.restoreAll()
  }
})

test('a click test finishes the same with or without a receiver', async t => {
  const { seed, read, finish, disconnect } = await trial(t, 'clicks')
  await seed('control', 48, { clicked: false })
  await seed('treatment', 48)
  disconnect()
  const running = await read()
  assert.equal(running.decision, higher)
  assert.ok(!('goalReceiver' in await finish()))
  assert.deepEqual(await read(), running)
  assert.ok(!Object.keys(running).some(key => key.startsWith('goal')))
})
