import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { pages } from './experiment-pages.mjs'

async function setup(t) {
  const { publish, write, call, screen, sql } = await pages(t)
  const a = await publish('A team trial?')
  const c = await publish('What should I know about a team trial?', a)
  const b = await publish('Looking for a team trial?', c)
  const prepare = (id, control) => write('experiment.prepare', {
    id, url: b.url, controlReleaseId: control.id, treatmentReleaseId: b.id, goal: 'Trial signup',
    hypothesis: 'Compare trial invitations', source: 'local', metric: 'clicks',
    consentMode: 'explicit', assignmentWindowSeconds: 60, minimumSamplePerArm: 10,
  })
  const read = id => call('experiment.results', { id })
  const section = async release => (await screen('/app?revision=' + release.revision + '&tab=results'))
    .match(/<section id="test"[^]*?<\/section>/)[0]
  return { a, b, c, prepare, read, section, sql, write }
}

test('Results keeps the running comparison on both arms when another plan shares the current release', async t => {
  const { a, b, c, prepare, read, section, sql, write } = await setup(t)
  const { id, expected } = await prepare('ab', a)
  assert.equal(expected, b.id)
  await write('experiment.start', { id, expected })
  const now = Date.now()
  for (const arm of ['control', 'treatment']) {
    sql.prepare('INSERT INTO tw_experiment_assignments(experiment_id,id,arm,expires_at) VALUES (?,?,?,?)')
      .run(id, arm, arm, now + 60000)
    sql.prepare('INSERT INTO tw_experiment_visits(experiment_id,id,assignment_id,exposed_at,clicked_at) VALUES (?,?,?,?,?)')
      .run(id, arm, arm, now, arm === 'treatment' ? now : null)
  }
  const running = await read(id)
  assert.equal(running.status, 'reported')
  assert.deepEqual([running.report.control.clicks, running.report.treatment.clicks], [0, 1])
  const before = [await section(a), await section(b)]
  await prepare('cb', c)
  const draft = await read('cb')
  assert.equal(draft.status, 'not_started')
  assert.equal(draft.experiment.config.controlReleaseId, c.id)
  assert.equal(draft.report, null)
  assert.doesNotMatch(await section(c), /<table>|\/app\/finish/)
  assert.deepEqual(await read(id), running)
  for (const [i, arm] of [a, b].entries()) {
    const html = await section(arm)
    assert.equal(html, before[i])
    const rows = [...html.matchAll(/<th>([^<]+)<\/th><td>(\d+)<\/td><td>(\d+)<\/td>/g)]
    assert.deepEqual(rows.map(([, label, views, clicks]) => [label.slice(-8), +views, +clicks]),
      [[a.revision.slice(0, 8), 1, 0], [b.revision.slice(0, 8), 1, 1]])
    const form = html.match(/<form action="\/app\/finish"[^]*?<\/form>/)[0]
    assert.deepEqual(Object.fromEntries([...form.matchAll(/name="(\w+)" value="([^"]+)"/g)].map(([, k, v]) => [k, v])),
      { id, releaseId: arm.id, expected: b.id })
  }
})

for (const superseded of [false, true]) {
  test('Results preserves an older draft and ' + (superseded ? 'superseded' : 'completed') + ' history', async t => {
    const { a, b, c, prepare, read, section, write } = await setup(t)
    await prepare('cb', c)
    const draft = await read('cb'), draftSection = await section(b)
    const { id, expected } = await prepare('ab', a)
    await write('experiment.start', { id, expected })
    if (superseded) await write('release.rollback', { expected, releaseId: a.id, operation: randomUUID() })
    else await write('experiment.finish', { id, expected, releaseId: b.id })
    const history = await read(id)
    assert.equal(history.status, 'reported')
    assert.equal(!!history.experiment.finished.superseded, superseded)
    assert.equal(history.experiment.finished.revision, superseded ? a.revision : b.revision)
    assert.deepEqual(await read('cb'), draft)
    assert.equal(await section(b), draftSection)
    const previous = await section(a)
    assert.match(previous, /<table>/)
    assert.doesNotMatch(previous, /\/app\/finish/)
    assert.equal(previous.split('</table>')[1].includes(b.revision.slice(0, 8)), !superseded)
  })
}
