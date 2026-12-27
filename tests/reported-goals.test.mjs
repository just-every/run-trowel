// A confirmed goal comes from another server. Where none is connected the count is unknown, and unknown is never zero.
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { origin } from './agent-installation.mjs'
import { href, pages, trowel } from './experiment-pages.mjs'
import { campaignOutput } from '../src/trowel/agent/input.ts'
import { receiptHash } from '../src/trowel/outcomes/receipts.ts'
import { goalReceiver } from '../src/trowel/outcomes/reported-goals.ts'
import { validateSchema } from '../src/modules/agent-door/json-schema.ts'

const shown = html => /<dt>Confirmed goals<\/dt><dd[^>]*>([^<]*)<\/dd>/.exec(html)?.[1]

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
  assert.match(report.goalNote, /not zero/)
  assert.ok(validateSchema(campaignOutput, report))
  assert.equal((await call('workspace.read', {})).totals.goals, null)
  assert.deepEqual([(await live()).counts.goals, (await live()).releases[0].counts.goals], [null, null])
  let html = await screen('/app?revision=' + a.revision + '&tab=results')
  assert.equal(shown(html), 'Not reported')
  assert.match(html, /No receiver is connected, so nobody confirms a goal here/)

  // Connected and nothing confirmed yet is a measured zero.
  env.TROWEL_GOAL_SECRET = randomUUID()
  report = await results({ releaseId: a.id })
  assert.deepEqual([report.current.counts.goals, report.goalReceiver], [0, 'connected'])
  assert.ok(validateSchema(campaignOutput, report))
  html = await screen('/app?revision=' + a.revision + '&tab=results')
  assert.equal(shown(html), '0')
  assert.doesNotMatch(html, /No receiver is connected/)

  // What was confirmed stays counted after the receiver is taken away. The next release has none to compare it with.
  await confirm(a.id)
  delete env.TROWEL_GOAL_SECRET
  assert.equal((await results({ releaseId: a.id })).current.counts.goals, 1)
  html = await screen('/app?revision=' + a.revision + '&tab=results')
  assert.equal(shown(html), '1')
  assert.match(html, /These goals were confirmed before/)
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
  assert.equal(table.match(/<td>Not reported<\/td>/g).length, 2)
  assert.match(table, /a confirmed goal can happen without showing here/)
})

const day = 86_400_000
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
  assert.doesNotMatch(await table(), /-?\d+\.\d{3} to -?\d+\.\d{3}/)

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
