// A confirmed goal comes from another server. Where none is connected the count is unknown, and unknown is never zero.
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { installation, origin, done } from './agent-installation.mjs'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { campaignOutput } from '../src/trowel/agent/input.ts'
import { goalReceiver } from '../src/trowel/outcomes/reported-goals.ts'
import { validateSchema } from '../src/modules/agent-door/json-schema.ts'

const { trowel } = await import('../src/trowel/http.ts')
const href = 'https://signup.example.org/start'
const assertion = 'Try the team plan for 14 days.'
const fact = { source: 'https://studio.example.org/plans', capturedAt: '2026-01-01T00:00:00Z', assertion }

async function pages(t) {
  const { adopt, tool, get, env, cookie } = await installation(t, () => nativeCommands)
  await adopt(autonomousPolicy())
  // Only verification fetches cross the network boundary.
  t.mock.method(globalThis, 'fetch', (url, init) => trowel(new Request(url, init), env))
  const call = async (name, args) => done(await tool(name, args))
  const write = (name, args) => call(name, { ...args, idempotency_key: randomUUID() })
  const { id: observationId } = await write('change.observe_site', { companySite: fact.source, question: 'A team trial?', fact })
  async function publish(heading, prior) {
    const { revision } = await write('change.propose', { observationId, slug: 'trial', previous: prior?.revision ?? null, rationale: 'Test the question',
      brief: { audience: 'Teams', channel: 'Site', offer: assertion, goal: 'Trial signup', cta: 'Learn more', href, fact },
      copy: { title: heading, heading, answer: assertion, description: assertion, indexed: false } })
    const release = await write('release.publish', { revisionId: revision.id, expected: prior?.id ?? null, operation: revision.id })
    assert.equal((await write('release.verify', { releaseId: release.id })).outcome, 'verified')
    return release
  }
  async function confirm(releaseId) {
    const eventId = randomUUID(), timestamp = Math.floor(Date.now() / 1000)
    const signature = createHmac('sha256', env.TROWEL_GOAL_SECRET).update(JSON.stringify(['trowel.goal.v1', origin, releaseId, eventId, timestamp])).digest('hex')
    assert.equal((await trowel(new Request(origin + '/api/trowel/goal', { method: 'POST', body: JSON.stringify({ releaseId, eventId, timestamp, signature }) }), env)).status, 204)
  }
  const screen = async path => (await get(path, { cookie })).text()
  return { env, call, write, publish, confirm, screen }
}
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
