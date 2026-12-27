import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  commands, createExperimentCommands, recordExperimentConversion, recordExperimentExposure, routeExperiment,
} from '../src/trowel/experiments/index.ts'

const migration = readFileSync(new URL('../migrations/core/0024_experiments.sql', import.meta.url), 'utf8')
const url = 'https://campaign.example/launch'
const at = (seconds = 0) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString()
const plan = {
  id: 'launch', url, hypothesis: 'A shorter landing page improves signup.', goal: 'signup',
  controlReleaseId: 'control', treatmentReleaseId: 'treatment',
  source: 'local', consentMode: 'explicit', assignmentWindowSeconds: 60, minimumSamplePerArm: 10,
}

function installation(t) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  sqlite.exec('CREATE TABLE tw_releases (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
  sqlite.exec(migration)
  sqlite.exec(readFileSync(new URL('../migrations/core/0032_experiment_clicks.sql', import.meta.url), 'utf8'))
  for (const [id, destination, verifiedAt] of [
    ['control', url, at()], ['treatment', url, at()], ['elsewhere', url + '/other', at()], ['draft', url, null],
  ]) {
    sqlite.prepare('INSERT INTO tw_releases VALUES (?, ?)').run(id, JSON.stringify({
      id, revision: 'rev-' + id, url: destination, digest: 'digest-' + id,
      actor: 'operator', publishedAt: at(), verifiedAt,
    }))
  }

  // Translate the D1 statement interface to SQLite. All writes, constraints,
  // queries and transaction behavior are exercised against the real migration.
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql)
      return { bind(...values) {
        const args = /\?\d/u.test(sql) ? [Object.fromEntries(values.map((value, i) => [i + 1, value]))] : values
        return {
          first: () => statement.get(...args) ?? null,
          all: () => ({ results: statement.all(...args) }),
          run: () => ({ meta: statement.run(...args) }),
        }
      } }
    },
    batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results = []
        for (const [i, statement] of statements.entries()) {
          results.push(i === statements.length - 1 ? statement.all() : statement.run())
        }
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  const ctx = (seconds = 0) => ({ db, goalReceiver: true, actor: 'operator', origin: 'https://app.example', now: at(seconds) })
  return { sqlite, ctx, run: (name, input = { id: plan.id }, seconds = 0) => commands['experiment.' + name](ctx(seconds), input) }
}

function visit(assignmentId = crypto.randomUUID()) {
  return { assignmentId, visitId: crypto.randomUUID() }
}

test('prepares verified releases and makes start and finish replayable at the stable URL', async t => {
  const { ctx, run } = installation(t)
  assert.equal(await routeExperiment(ctx(), 'pending', { url }), null)
  for (const [treatmentReleaseId, status] of [['missing', 404], ['draft', 409], ['elsewhere', 409], ['control', 400]]) {
    await assert.rejects(run('prepare', { ...plan, treatmentReleaseId }), { status })
  }
  await assert.rejects(run('prepare', { ...plan, url: url + '?utm_source=ads' }), { status: 400 })
  const prepared = await run('prepare', plan)
  assert.deepEqual(await run('prepare', plan, 1), prepared)
  await assert.rejects(run('prepare', { ...plan, goal: 'other' }), { status: 409 })
  assert.equal((await run('results')).status, 'not_started')
  await assert.rejects(run('finish', { id: plan.id, releaseId: 'control' }), { status: 409 })

  await run('prepare', { ...plan, id: 'next' })
  const [started, replay] = await Promise.all([run('start'), run('start', undefined, 1)])
  assert.deepEqual(replay, started)
  await assert.rejects(run('start', { id: 'next' }), { status: 409 })
  assert.equal((await routeExperiment(ctx(), 'pending', { url: url + '?utm_source=ads' })).releaseId, 'control')
  assert.equal(await routeExperiment(ctx(), 'pending', { url: url + '/other' }), null)

  const choice = { id: plan.id, releaseId: 'treatment' }
  const finished = await run('finish', choice, 3)
  assert.deepEqual(await run('finish', choice, 4), finished)
  assert.equal(finished.event, 'experiment.ended')
  assert.equal(finished.revision, 'rev-treatment')
  assert.equal(finished.actor, 'operator')
  await assert.rejects(run('finish', { ...choice, releaseId: 'control' }), { status: 409 })
  assert.deepEqual(await routeExperiment(ctx(4), 'pending', { url }), {
    kind: 'finished', experimentId: plan.id, releaseId: 'treatment',
  })
  await run('start', { id: 'next' }, 4)
  assert.equal((await routeExperiment(ctx(4), 'pending', { url })).experimentId, 'next')
})

test('explicit consent, stable assignments, visit deduplication and verified goal order', async t => {
  const { ctx, run } = installation(t)
  await run('prepare', plan)
  await run('start')
  const first = visit()
  for (const consent of ['pending', 'interacted', 'denied']) {
    assert.equal((await routeExperiment(ctx(), consent, { url, ...first })).kind, 'control')
  }
  const empty = (await run('results')).report
  assert.equal(empty.control.assignments + empty.treatment.assignments, 0)

  const route = () => routeExperiment(ctx(1), 'granted', { url, ...first })
  const [assigned, replay] = await Promise.all([route(), route()])
  assert.equal(assigned.kind, 'assigned')
  assert.deepEqual(replay, assigned)
  assert.deepEqual(await routeExperiment(ctx(2), 'granted', { url, ...first }), assigned)
  await assert.rejects(routeExperiment(ctx(2), 'granted', {
    url, ...visit(), visitId: first.visitId,
  }), { status: 409 })
  const second = visit(first.assignmentId)
  const returned = await routeExperiment(ctx(2), 'granted', { url, ...second })
  assert.equal(returned.releaseId, assigned.releaseId)
  assert.equal(returned.expiresAt, assigned.expiresAt)

  const attrs = { experimentId: plan.id, ...first }
  const exposure = { ...attrs, releaseId: assigned.releaseId }
  const conversion = { ...attrs, goal: plan.goal, eventId: 'goal-1', occurredAt: at(3) }
  const expose = (input, consent = 'granted') => recordExperimentExposure(ctx(3), consent, input)
  const convert = (input, consent = 'granted') => recordExperimentConversion(ctx(4), consent, input)
  assert.equal(await convert(conversion), false)
  assert.equal(await expose(exposure, 'denied'), false)
  assert.equal(await expose({ ...exposure, releaseId: assigned.arm === 'control' ? 'treatment' : 'control' }), false)
  assert.equal(await expose(exposure), true)
  assert.equal(await expose(exposure), false)
  assert.equal(await expose({ ...exposure, ...second }), true)
  assert.equal(await convert(conversion, 'denied'), false)
  assert.equal(await convert({ ...conversion, goal: 'other' }), false)
  assert.equal(await convert({ ...conversion, occurredAt: at(2) }), false)
  assert.equal(await convert(conversion), true)
  assert.equal(await convert(conversion), false)
  assert.equal(await convert({ ...conversion, ...second }), false)
  assert.equal(await convert({ ...conversion, eventId: 'goal-2' }), false)

  await run('finish', { id: plan.id, releaseId: 'control' }, 5)
  // This host records exposures without native clicks. The second one can still convert.
  const withoutReceiver = async seconds => (await commands['experiment.results']({ ...ctx(seconds), goalReceiver: false }, { id: plan.id })).report
  assert.ok((await withoutReceiver(5)).reasons.includes('goals_not_reported'))
  assert.equal(await recordExperimentConversion(ctx(6), 'granted', {
    ...conversion, ...second, eventId: 'goal-2', occurredAt: at(6),
  }), true)
  assert.ok(!(await withoutReceiver(7)).reasons.includes('goals_not_reported'))
  const report = (await run('results', undefined, 62)).report
  const arm = report[assigned.arm]
  assert.equal(report.assignmentWindowSeconds, 60)
  assert.equal(arm.exposures, 2)
  assert.equal(arm.completions, 2)
  assert.equal(arm.matureAssignments, 1)
  assert.equal(arm.matureConverted, 1)
  assert.equal(report.decision, 'inconclusive')
  assert.ok(report.reasons.includes('minimum_sample'))
})

test('interaction consent opens a bounded assignment window and expired receipts stop counting', async t => {
  const { ctx, run } = installation(t)
  await run('prepare', { ...plan, consentMode: 'interaction' })
  await run('start')
  const ids = visit()
  const routed = await routeExperiment(ctx(), 'interacted', { url, ...ids })
  assert.equal(routed.kind, 'assigned')
  assert.equal(routed.expiresAt, at(60))
  const event = { experimentId: plan.id, releaseId: routed.releaseId, ...ids }
  assert.equal(await recordExperimentExposure(ctx(1), 'interacted', event), true)
  assert.equal(await recordExperimentConversion(ctx(60), 'interacted', {
    ...event, goal: plan.goal, eventId: 'late', occurredAt: at(59),
  }), false)
  await assert.rejects(routeExperiment(ctx(60), 'interacted', { url, ...visit(ids.assignmentId) }), { status: 409 })
  assert.equal((await routeExperiment(ctx(60), 'interacted', { url, ...visit() })).kind, 'assigned')
})

test('reports parity, exposure imbalance and directional evidence from mature units', async t => {
  const { sqlite, run } = installation(t)
  for (const example of [
    { id: 'null', control: [80, 40], treatment: [80, 40], decision: 'inconclusive' },
    { id: 'imbalance', control: [80, 0], treatment: [20, 20], decision: 'inconclusive' },
    { id: 'uplift', control: [80, 0], treatment: [80, 80], decision: 'treatment_higher' },
  ]) {
    await run('prepare', { ...plan, id: example.id })
    await run('start', { id: example.id })
    // Small deterministic sample receipts for each reporting scenario.
    const assign = sqlite.prepare('INSERT INTO tw_experiment_assignments(experiment_id,id,arm,expires_at) VALUES (?, ?, ?, ?)')
    const show = sqlite.prepare('INSERT INTO tw_experiment_visits(experiment_id,id,assignment_id,exposed_at,goal_receipt) VALUES (?, ?, ?, ?, ?)')
    for (const arm of ['control', 'treatment']) {
      for (let i = 0; i < 80; i++) {
        const id = arm + i
        assign.run(example.id, id, arm, Date.parse(at(60)))
        if (i < example[arm][0]) {
          show.run(example.id, id, id, Date.parse(at(1)), i < example[arm][1] ? 'goal-' + id : null)
        }
      }
    }

    const pending = (await run('results', { id: example.id }, 59)).report
    assert.equal(pending.interval, null)
    assert.equal(pending.decision, 'inconclusive')
    const { report } = await run('results', { id: example.id }, 60)
    assert.equal(report.decision, example.decision)
    assert.equal(report.imbalance.flagged, example.id === 'imbalance')
    assert.equal(report.control.exposures, example.control[0])
    assert.equal(report.treatment.completions, example.treatment[1])
    if (example.id === 'null') {
      assert.ok(report.interval.lower < 0 && report.interval.upper > 0)
    }
    await run('finish', { id: example.id, releaseId: 'treatment' }, 61)
  }
})

test('Vane controls assignment and aggregates without retaining local visitor receipts', async t => {
  const { sqlite, ctx, run } = installation(t)
  const delegated = {
    ...plan, source: 'vane', vaneSiteId: 'site', vaneExperimentId: 'split', vaneGoalId: 'signup-vane',
    vaneControlVariantId: 'base', vaneTreatmentVariantId: 'shorter',
  }
  const counts = {
    assignmentWindowSeconds: 120, control: { exposures: 19, completions: 1 },
    treatment: { exposures: 16, completions: 6 }, interval: null, minimumSample: 50,
    imbalance: false, decision: 'collecting', coverage: 'Provider report',
  }
  const calls = []
  let report = null
  const vane = {
    async assign(mapping, ids) {
      calls.push(['assign', mapping, ids])
      return { variantId: 'shorter', expiresAt: at(120) }
    },
    async expose(mapping, payload) {
      calls.push(['expose', mapping, payload])
      return true
    },
    async convert(mapping, payload) {
      calls.push(['convert', mapping, payload])
      return true
    },
    async results(mapping) {
      calls.push(['results', mapping])
      return report
    },
  }
  const mapped = createExperimentCommands(vane)
  const experiment = await run('prepare', delegated)
  const mapping = experiment.config.measurement.mapping
  await assert.rejects(run('start'), { status: 503 })
  await mapped['experiment.start'](ctx(), { id: plan.id })
  assert.equal((await run('results')).status, 'unavailable')
  const ids = visit()
  assert.equal((await routeExperiment(ctx(), 'denied', { url, ...ids }, vane)).kind, 'control')
  assert.equal(calls.length, 0)
  const routed = await routeExperiment(ctx(), 'granted', { url, ...ids }, vane)
  assert.equal(routed.releaseId, 'treatment')
  const common = { experimentId: plan.id, ...ids }
  const goal = { goal: plan.goal, eventId: 'goal-vane', occurredAt: at(1) }
  await recordExperimentExposure(ctx(1), 'granted', { ...common, releaseId: routed.releaseId }, vane)
  await recordExperimentConversion(ctx(1), 'granted', { ...common, ...goal }, vane)
  assert.deepEqual(calls, [
    ['assign', mapping, ids],
    ['expose', mapping, { ...ids, variantId: 'shorter' }],
    ['convert', mapping, { ...ids, eventId: goal.eventId, occurredAt: goal.occurredAt }],
  ])
  assert.equal((await mapped['experiment.results'](ctx(), { id: plan.id })).status, 'unavailable')
  report = counts
  assert.deepEqual((await mapped['experiment.results'](ctx(), { id: plan.id })).report, counts)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM tw_experiment_assignments').get().n, 0)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM tw_experiment_visits').get().n, 0)
})
