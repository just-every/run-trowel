// Run after build. TROWEL_V045_DIST is the untouched build from 2b2caa187739d08d3aa255739b9dcb6e693d014d.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { worker } from './hosted-worker.mjs'

const href = 'https://signup.example.org/start'
const secret = 'TROWEL_GOAL_SECRET'
const higher = 'treatment_higher'
const parts = report => [report.decision, report.goalReceiver, report.goalReceiverAtFinish]

test('a confirmed test reads the same store before the update, after it, after an undo and after the return', async t => {
  const old = process.env.TROWEL_V045_DIST
  assert.ok(old)
  const dir = await mkdtemp('.coverage-return-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  await cp('dist', dir, { recursive: true })
  await cp(old, dir, { recursive: true })
  const { call, database, origin, request, rebind, cookie } = await worker(t, undefined, undefined, { wrangler: dir + '/server/wrangler.json',
    bindings: { [secret]: randomUUID(), TROWEL_GOAL_DESTINATION: href } })
  const swap = async build => {
    await cp(build, dir, { recursive: true })
    await rebind([])
    assert.equal((await request(origin + '/health')).status, 200)
  }
  const assertion = 'Try the team plan for 14 days.'
  const fact = { source: 'https://studio.example.org/plans', capturedAt: '2026-01-01T00:00:00Z', assertion }
  const { id: observationId } = await call('change.observe_site', { companySite: fact.source, question: 'A team trial?', fact })
  const experiment = id => call('experiment.results', { id })
  const read = async id => (await experiment(id)).report

  // 48 fictional visitors in each arm, all with a closed window. Only the treatment has goals, or clicks in a click test.
  async function trial(id, metric = 'confirmed') {
    const publish = async (heading, prior) => {
      const { revision } = await call('change.propose', { observationId, slug: id, previous: prior?.revision ?? null, rationale: 'Test the question',
        brief: { audience: 'Teams', channel: 'Site', offer: assertion, goal: 'Trial signup', cta: 'Learn more', href, fact },
        copy: { title: heading, heading, answer: assertion, description: assertion, indexed: false } })
      const release = await call('release.publish', { revisionId: revision.id, expected: prior?.id ?? null, operation: revision.id })
      assert.equal((await call('release.verify', { releaseId: release.id })).outcome, 'verified')
      return release
    }
    const a = await publish('A team trial?'), b = await publish('Looking for a team trial?', a)
    const { expected } = await call('experiment.prepare', { id, url: a.url, hypothesis: 'A shorter question brings more trials.', goal: 'Trial signup', metric,
      controlReleaseId: a.id, treatmentReleaseId: b.id, source: 'local', consentMode: 'explicit', assignmentWindowSeconds: 60, minimumSamplePerArm: 10 })
    await call('experiment.start', { id, expected })
    const db = await database(), now = Date.now(), goals = metric === 'confirmed'
    for (const arm of ['control', 'treatment']) {
      const visits = JSON.stringify(Array.from({ length: 48 }, () => randomUUID()))
      await db.prepare('INSERT INTO tw_experiment_assignments(experiment_id,id,arm,expires_at) SELECT ?,value,?,? FROM json_each(?)')
        .bind(id, arm, now - 1000, visits).run()
      await db.prepare(`INSERT INTO tw_experiment_visits(experiment_id,id,assignment_id,exposed_at,clicked_at,click_hash,goal_receipt)
        SELECT ?,value,value,?,?,value,CASE WHEN ? THEN value END FROM json_each(?)`)
        .bind(id, now - 3000, goals || arm === 'treatment' ? now - 2000 : null, Number(goals && arm === 'treatment'), visits).run()
    }
    return { finish: () => call('experiment.finish', { id, expected, releaseId: a.id }),
      screen: async () => (await request(origin + '/app?revision=' + a.revision + '&tab=results', { headers: { cookie } })).text() }
  }

  // On 0.1.45 the finish alone turns a missing receiver into a winner.
  const before = await trial('before'), clicks = await trial('clicks', 'clicks'), next = await trial('next')
  let connect = await rebind([secret])
  const running = await read('before')
  assert.deepEqual(parts(running), ['inconclusive', 'none', undefined])
  assert.ok(!('goalReceiver' in await before.finish()))
  const claimed = await read('before')
  assert.equal(claimed.decision, higher)
  assert.equal(claimed.control.completions, running.control.completions)
  await clicks.finish()
  const clicked = await read('clicks')
  assert.equal(clicked.decision, higher)

  // Updated on the same store, still without a receiver.
  await swap('dist')
  assert.deepEqual(parts(await read('before')), ['inconclusive', 'none', 'not_recorded'])
  assert.deepEqual(await read('clicks'), clicked)
  assert.deepEqual(parts(await read('next')), ['inconclusive', 'none', undefined])
  assert.equal((await next.finish()).goalReceiver, 'none')
  assert.deepEqual(parts(await read('next')), ['inconclusive', 'none', 'none'])
  await connect()
  assert.deepEqual(parts(await read('next')), ['inconclusive', 'connected', 'none'])
  assert.ok((await next.screen()).includes((await read('next')).goalCoverage))
  // The older finish left no record, so only what is known now can be said beside its direction.
  assert.deepEqual(parts(await read('before')), [higher, 'connected', 'not_recorded'])
  assert.ok((await before.screen()).includes((await read('before')).goalCoverage))
  const full = await trial('full'), back = await trial('back')
  const measured = await read('full')
  assert.equal((await full.finish()).goalReceiver, 'connected')
  connect = await rebind([secret])
  assert.deepEqual(parts(await read('full')), [higher, 'none', 'connected'])
  assert.deepEqual((await read('full')).interval, measured.interval)
  const stored = await experiment('next')

  // Undone, 0.1.45 reads the store and keeps the record it does not know, but claims the direction again.
  await swap(old)
  assert.deepEqual((await experiment('next')).experiment, stored.experiment)
  assert.equal((await read('next')).decision, higher)
  assert.ok(!('goalReceiver' in await back.finish()))

  await swap('dist')
  assert.deepEqual((await experiment('next')).report, stored.report)
  assert.deepEqual(parts(await read('back')), ['inconclusive', 'none', 'not_recorded'])
  assert.deepEqual(await read('clicks'), clicked)
  await connect()
  assert.deepEqual(parts(await read('full')), [higher, 'connected', 'connected'])
})
