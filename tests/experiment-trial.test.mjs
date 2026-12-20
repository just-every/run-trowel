import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { installation, installEditor, origin, code, done } from './agent-installation.mjs'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { digest } from '../src/trowel/experiments/receipts.ts'
import { configuredHandoff, readHandoff } from '../src/trowel/outcomes/handoff.ts'

const { trowel } = await import('../src/trowel/http.ts')
const href = 'https://signup.example.org/start?plan=team#trial'
const goal = 'Trial signup'
const id = 'split'

async function setup(t) {
  const { adopt, tool, get, sql, env } = await installation(t, () => nativeCommands)
  await adopt(autonomousPolicy())
  const editor = installEditor(sql)
  env.TROWEL_GOAL_SECRET = randomUUID()
  env.TROWEL_GOAL_DESTINATION = href
  // Only verification fetches cross the network boundary.
  t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(new URL(url).origin, origin)
    return trowel(new Request(url, init), env)
  })
  const write = (name, args, auth) => tool(name, { idempotency_key:randomUUID(), ...args }, auth)
  const question = 'A team trial?', assertion = 'Try the team plan for 14 days.'
  const fact = { source:'https://studio.example.org/plans', capturedAt:'2026-01-01T00:00:00Z', assertion }
  const { id:observationId } = done(await write('change.observe_site', { companySite:fact.source, question, fact }))
  const brief = { audience:'Teams', channel:'Site', offer:assertion, goal, cta:'Learn more', href, fact }
  async function publish(heading, previous, slug='trial') {
    const { revision } = done(await write('change.propose', {
      observationId, slug, previous:previous?.revision ?? null, brief, rationale:'Test the trial question.',
      copy:{ title:heading, heading, answer:assertion, description:assertion, indexed:false },
    }))
    const revisionId = revision.id
    const release = done(await write('release.publish', { revisionId, expected:previous?.id ?? null, operation:revisionId }))
    assert.equal(done(await write('release.verify', { releaseId:release.id })).outcome, 'verified')
    return release
  }
  const a = await publish(question), b = await publish('Looking for a team trial?', a)
  const plan = { id, url:a.url, controlReleaseId:a.id, treatmentReleaseId:b.id, goal,
    hypothesis:'A shorter question helps teams start a trial.', source:'local', consentMode:'explicit',
    assignmentWindowSeconds:60, minimumSamplePerArm:10 }
  const results = async () => done(await tool('experiment.results', { id }, editor))
  const post = (path, fields, headers) => trowel(new Request(origin + path, { method:'POST',
    body:new URLSearchParams(fields), headers:{ origin, ...headers } }), env)
  const send = async (fields, changes={}) => {
    const { releaseId, clickId, goal:name, occurredAt, eventId, timestamp } = fields
    const signature = createHmac('sha256', env.TROWEL_GOAL_SECRET)
      .update(JSON.stringify(['trowel.goal.v2',origin,releaseId,clickId,name,occurredAt,eventId,timestamp])).digest('hex')
    return (await trowel(new Request(origin + '/api/trowel/goal', { method:'POST',
      body:JSON.stringify({ ...fields, signature, ...changes }) }), env)).status
  }
  return { a,b,plan,results,write,publish,get,post,send,env,tool,editor,sql }
}

test('a consented experiment attributes a delayed trial to the exposed arm, including after a guarded finish', async t => {
  const { a,b,plan,results,write,publish,get,post,send,env,tool,editor } = await setup(t)
  const prepared = done(await write('experiment.prepare',plan,editor))
  assert.equal(prepared.expected,b.id)
  const start = { id, expected:b.id }
  assert.equal(code(await write('experiment.start',start,editor)),'forbidden')
  assert.equal(code(await write('experiment.start',{id,expected:a.id})),'revision_conflict')
  const started = done(await write('experiment.start',start))
  const pending = await get('/p/trial')
  assert.equal(pending.headers.get('X-Trowel-Release'),a.id)
  assert.ok(!pending.headers.has('set-cookie'))
  assert.ok((await pending.text()).includes('name="start" value="' + started.id + '"'))
  const consent = { start:started.id, consent:'granted', assignmentId:randomUUID(), visitId:randomUUID() }
  const show = (fields=consent, headers) => post('/p/trial?utm_source=search',fields,headers)
  for (const headers of [{ DNT:'1' }, { 'Sec-GPC':'1' }, { 'Sec-Purpose':'prefetch' }]) {
    assert.doesNotMatch(await (await show(consent,headers)).text(), /clickId|participate/)
  }
  assert.equal((await show(consent,{origin:'https://other.test'})).status,403)
  const empty = (await results()).report
  assert.equal(empty.control.assignments + empty.treatment.assignments,0)

  const exposed = await show()
  const releaseId = exposed.headers.get('X-Trowel-Release')
  const arm = releaseId === a.id ? 'control' : 'treatment'
  const selected = arm === 'control' ? a : b
  assert.equal(releaseId,selected.id)
  const readClick = async response => {
    assert.equal(response.headers.get('X-Trowel-Release'),releaseId)
    const html = await response.text()
    assert.ok(html.includes('action="/go/' + selected.revision + '"'))
    return html.match(/name="clickId" value="([0-9a-f]+)"/)[1]
  }
  const first = await readClick(exposed)
  assert.equal(await readClick(await show()),first)
  const second = await readClick(await show({...consent,visitId:randomUUID()}))
  assert.notEqual(first,second)
  const check = async (clicks, completions) => {
    const { report } = await results()
    assert.equal(report.decision,'inconclusive')
    const counts = report[arm]
    assert.deepEqual([counts.assignments,counts.exposures,counts.clicks,counts.completions],[1,2,clicks,completions])
    const native = done(await tool('campaign.results',{releaseId})).current.counts
    assert.deepEqual(native,{visits:2,clicks,leads:0,goals:completions})
    const comparison = done(await tool('search.compare',{releaseId:b.id,previousReleaseId:a.id}))
    assert.deepEqual((arm==='control'?comparison.previous:comparison.current).counts,native)
    assert.equal(comparison.delta.goals,arm==='control' && completions ? -completions : completions)
    assert.equal(comparison.searchDelta,null)
  }
  await check(0,0)
  const trial = clickId => ({ releaseId,clickId,goal,eventId:randomUUID(),
    occurredAt:new Date().toISOString(),timestamp:Math.floor(Date.now()/1000) })
  assert.equal(await send(trial(first)),409)
  const click = async (clickId,headers) => {
    const response = await post('/go/'+selected.revision,{ releaseId,clickId },headers)
    assert.equal(response.status,303)
    const url = new URL(response.headers.get('Location'))
    if (headers) return assert.equal(url.href,href)
    assert.ok(!url.href.includes(consent.visitId) && !url.href.includes(consent.assignmentId))
    const config = configuredHandoff(env)
    const ref = await readHandoff(url,origin,config)
    assert.ok(ref?.clickId === clickId && ref.releaseId === releaseId)
    assert.equal(await readHandoff(new URL(url.href.replace(clickId,'0'.repeat(64))),origin,config),null)
  }
  await click(first,{DNT:'1'})
  await check(0,0)
  await click(first)
  await click(first)
  await click(second)
  await check(2,0)
  await publish('A team trial?',null,'unrelated')
  const receipt = trial(first)
  assert.equal(await send(receipt,{ clickId:second }),401)
  assert.equal(await send({...receipt,goal:'Other'}),409)
  assert.equal(await send({...receipt,occurredAt:'2026-01-01T00:00:00.000Z'}),409)
  assert.equal(await send(receipt),204)
  assert.equal(await send(receipt),204)
  assert.equal(await send({...receipt,clickId:second}),204)
  await check(2,1)

  const choice = { ...start, releaseId:a.id }
  assert.equal(code(await write('experiment.finish',choice,editor)),'forbidden')
  assert.equal(code(await write('experiment.finish',{...choice,expected:a.id})),'revision_conflict')
  assert.equal((await results()).experiment.finished,null)
  const finish = done(await write('experiment.finish',choice))
  assert.deepEqual(done(await write('experiment.finish',choice)),finish)
  assert.equal(finish.revision,a.revision)
  assert.notEqual(finish.publishedReleaseId,a.id)
  assert.equal(done(await write('release.verify',{releaseId:finish.publishedReleaseId})).outcome,'verified')
  assert.equal((await get('/p/trial')).headers.get('X-Trowel-Release'),finish.publishedReleaseId)
  assert.equal(code(await write('experiment.finish',{...choice,releaseId:b.id})),'revision_conflict')
  await check(2,1)
  assert.equal(await send(trial(second)),204)
  await check(2,2)
  const restored = done(await write('release.rollback',{expected:finish.publishedReleaseId,releaseId:b.id,operation:randomUUID()}))
  assert.equal(restored.revision,b.revision)
  assert.equal((await get('/p/trial')).headers.get('X-Trowel-Release'),restored.id)
  await check(2,2)
})

test('another publication on the experiment URL supersedes the split and blocks a stale choice', async t => {
  const { a,b,plan,results,write,get,env } = await setup(t)
  env.TROWEL_GOAL_DESTINATION = href + '-different'
  assert.equal(code(await write('experiment.prepare',plan)),'revision_conflict')
  env.TROWEL_GOAL_DESTINATION = href
  done(await write('experiment.prepare',plan))
  done(await write('experiment.start',{id,expected:b.id}))
  const replacement = done(await write('release.rollback',{releaseId:a.id,expected:b.id,operation:randomUUID()}))
  assert.equal((await results()).experiment.finished.superseded,true)
  for (const expected of [b.id,replacement.id]) {
    assert.equal(code(await write('experiment.finish',{id,expected,releaseId:b.id})),'revision_conflict')
  }
  assert.equal((await get('/p/trial')).headers.get('X-Trowel-Release'),replacement.id)
})

test('withdrawal stops attribution and an explicit click test never reports a confirmed trial', async t => {
  const { a,b,plan,results,write,post,send,env,tool } = await setup(t)
  const join = async args => {
    const { expected } = done(await write('experiment.prepare',args))
    const { id:start } = done(await write('experiment.start',{id:args.id,expected}))
    const consent = { start,consent:'granted',assignmentId:randomUUID(),visitId:randomUUID() }
    const shown = await post('/p/trial',consent)
    const html = await shown.text()
    const releaseId = shown.headers.get('X-Trowel-Release')
    const clickId = html.match(/name="clickId" value="([0-9a-f]+)"/)[1]
    const path = html.match(/action="(\/go\/[^"]+)"/)[1]
    const go = await post(path,{releaseId,clickId})
    assert.equal(go.status,303)
    return { consent, releaseId, clickId, url:go.headers.get('Location') }
  }
  const { consent,releaseId,clickId } = await join(plan)
  assert.equal((await post('/p/trial',{...consent,consent:'denied'})).status,303)
  assert.equal((await post('/p/trial',consent)).status,409)
  assert.equal(await send({releaseId,clickId,goal,eventId:randomUUID(),occurredAt:new Date().toISOString(),
    timestamp:Math.floor(Date.now()/1000)}),204)
  const report = (await results()).report
  assert.equal(report.control.completions + report.treatment.completions,0)
  assert.equal(done(await tool('campaign.results',{releaseId})).current.counts.goals,0)

  const { publishedReleaseId } = done(await write('experiment.finish',{id,expected:b.id,releaseId:b.id}))
  assert.equal(done(await write('release.verify',{releaseId:publishedReleaseId})).outcome,'verified')
  delete env.TROWEL_GOAL_SECRET
  const next = {...plan,id:'links',metric:'clicks',treatmentReleaseId:publishedReleaseId}
  const clicked = await join(next)
  assert.equal(clicked.url,href)
  const links = done(await tool('experiment.results',{id:next.id})).report
  assert.equal(links.metric,'clicks')
  const arm = clicked.releaseId===a.id ? links.control : links.treatment
  assert.deepEqual([arm.exposures,arm.clicks,arm.completions],[1,1,null])
})

test('a late release-only trial cannot be credited again on the other arm', async t => {
  const { a,b,plan,results,write,post,send,tool,sql } = await setup(t)
  const { expected } = done(await write('experiment.prepare',plan))
  const { id:start } = done(await write('experiment.start',{id,expected}))
  async function clicked(arm,release) {
    // Seed both arms deterministically, then expose and click through the public forms.
    const assignmentId = randomUUID()
    sql.prepare('INSERT INTO tw_experiment_assignments(experiment_id,id,arm,expires_at) VALUES(?,?,?,?)')
      .run(id,await digest(id,'assignment',assignmentId),arm,Date.now()+60000)
    const shown = await post('/p/trial',{start,consent:'granted',assignmentId,visitId:randomUUID()})
    assert.equal(shown.headers.get('X-Trowel-Release'),release.id)
    const clickId = (await shown.text()).match(/name="clickId" value="([0-9a-f]+)"/)[1]
    const fields = { releaseId:release.id,clickId }
    assert.equal((await post('/go/'+release.revision,fields)).status,303)
    return fields
  }
  const control = await clicked('control',a)
  const treatment = await clicked('treatment',b)
  const event = { goal,eventId:randomUUID(),occurredAt:new Date().toISOString(),timestamp:Math.floor(Date.now()/1000) }
  sql.prepare("UPDATE tw_experiment_assignments SET expires_at=? WHERE experiment_id=? AND arm='control'")
    .run(Date.now(),id)
  const goals = async releaseId => done(await tool('campaign.results',{releaseId})).current.counts.goals
  assert.equal(await send({...event,...control}),204)
  assert.equal(await goals(a.id),1)
  assert.equal(await send({...event,...treatment}),204)
  assert.equal(await goals(b.id),0)
  const { report } = await results()
  assert.equal(report.control.completions + report.treatment.completions,0)
})
