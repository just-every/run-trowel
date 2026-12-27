import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { installation, installEditor, origin, code, done } from './agent-installation.mjs'
import { camera } from './pictures.mjs'
import { browser } from './visitor.mjs'
import { erasePicture } from '../src/trowel/look/store.ts'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { digest } from '../src/trowel/experiments/receipts.ts'
import { configuredHandoff, readHandoff } from '../src/trowel/outcomes/handoff.ts'

const { trowel } = await import('../src/trowel/http.ts')
const href = 'https://signup.example.org/start?plan=team#trial'
const goal = 'Trial signup'
const id = 'split'

function participation(html) {
  const form = html.match(/<form [^>]*id="participate"[^>]*>\s*<p[^>]*>(.*?)<\/p>/s)
  assert.ok(form)
  return form[1].replace(/<[^>]*>/g, '')
}

async function setup(t, destination = href, publicGoal = goal) {
  const leads = destination === 'lead'
  const { adopt, tool, get, sql, env, cookie } = await installation(t, () => nativeCommands)
  await adopt(autonomousPolicy())
  const editor = installEditor(sql)
  if (!leads) {
    env.TROWEL_GOAL_SECRET = randomUUID()
    env.TROWEL_GOAL_DESTINATION = href
  }
  // Only verification fetches cross the network boundary.
  t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(new URL(url).origin, origin)
    return trowel(new Request(url, init), env)
  })
  const write = (name, args, auth) => tool(name, { idempotency_key:randomUUID(), ...args }, auth)
  const question = 'A team trial?', assertion = 'Try the team plan for 14 days.'
  const fact = { source:'https://studio.example.org/plans', capturedAt:'2026-01-01T00:00:00Z', assertion }
  const { id:observationId } = done(await write('change.observe_site', { companySite:fact.source, question, fact }))
  const brief = { audience:'Private team segment', channel:'Private site channel', offer:assertion, goal:leads ? 'Native inquiry accepted' : publicGoal,
    cta:leads ? 'Send request' : 'Learn more', href:destination, fact }
  async function publish(heading, previous, slug='trial', omitGoalReference) {
    const { revision } = done(await write('change.propose', {
      observationId, slug, omitGoalReference, previous:previous?.revision ?? null, brief, rationale:'Test the trial question.',
      copy:{ title:heading, heading, answer:assertion, description:assertion, indexed:false },
    }))
    const revisionId = revision.id
    const release = done(await write('release.publish', { revisionId, expected:previous?.id ?? null, operation:revisionId }))
    assert.equal(done(await write('release.verify', { releaseId:release.id })).outcome, 'verified')
    return release
  }
  const a = await publish(question), b = await publish('Looking for a team trial?', a)
  const plan = { id, url:a.url, controlReleaseId:a.id, treatmentReleaseId:b.id, goal:brief.goal,
    hypothesis:'A shorter question helps teams start a trial.', source:'local', consentMode:'explicit',
    assignmentWindowSeconds:60, minimumSamplePerArm:10 }
  const results = async () => done(await tool('experiment.results', { id }, editor))
  const post = (path, fields, headers) => trowel(new Request(origin + path, { method:'POST',
    body:new URLSearchParams(fields), headers:{ origin, ...browser, ...headers } }), env)
  const send = async (fields, changes={}) => {
    const { releaseId, clickId, goal:name, occurredAt, eventId, timestamp } = fields
    const signature = createHmac('sha256', env.TROWEL_GOAL_SECRET)
      .update(JSON.stringify(['trowel.goal.v2',origin,releaseId,clickId,name,occurredAt,eventId,timestamp])).digest('hex')
    return (await trowel(new Request(origin + '/api/trowel/goal', { method:'POST',
      body:JSON.stringify({ ...fields, signature, ...changes }) }), env)).status
  }
  return { a,b,plan,results,write,publish,get,post,send,env,tool,editor,sql,cookie }
}

test('a test does not start with a version whose picture was deleted', async t => {
  const { b, plan, write, publish, env } = await setup(t)
  const { photos: [photo] } = done(await write('page.set_look', { version: 0, photos: [{ data: camera, alt: 'The studio', standard: true }] }))
  const shown = await publish('What should I know about a team trial?', b)
  const live = done(await write('release.rollback', { releaseId: b.id, expected: shown.id, operation: randomUUID() }))
  assert.equal(done(await write('release.verify', { releaseId: live.id })).outcome, 'verified')
  done(await write('experiment.prepare', { ...plan, controlReleaseId: live.id, treatmentReleaseId: shown.id }))
  await erasePicture({ db: env.DB, actor: 'owner', now: new Date().toISOString() }, photo.id)
  const refused = await write('experiment.start', { id, expected: live.id })
  assert.equal(code(refused), 'revision_conflict')
  assert.match(JSON.stringify(refused), /picture of this page version was deleted/)
})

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
  const pendingPage = await pending.text()
  assert.ok(participation(pendingPage).includes(goal))
  assert.ok(pendingPage.includes('name="start" value="' + started.id + '"'))
  const consent = { start:started.id, consent:'granted', assignmentId:randomUUID(), visitId:randomUUID() }
  const show = (fields=consent, headers) => post('/p/trial?utm_source=search',fields,headers)
  for (const headers of [{ DNT:'1' }, { 'Sec-GPC':'1' }, { 'Sec-Purpose':'prefetch' }, { 'User-Agent':'curl/8.5.0' }]) {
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
  const { a,b,plan,results,write,post,send,env,tool,get,sql } = await setup(t)
  const join = async args => {
    const { expected } = done(await write('experiment.prepare',args))
    const { id:start } = done(await write('experiment.start',{id:args.id,expected}))
    const notice = participation(await (await get('/p/trial')).text())
    assert.equal(notice.includes(args.goal),args.metric !== 'clicks')
    const consent = { start,consent:'granted',assignmentId:randomUUID(),visitId:randomUUID() }
    const shown = await post('/p/trial?utm_campaign=spring',consent)
    const html = await shown.text()
    const releaseId = shown.headers.get('X-Trowel-Release')
    const clickId = html.match(/name="clickId" value="([0-9a-f]+)"/)[1]
    const path = html.match(/action="(\/go\/[^"]+)"/)[1]
    const go = await post(path,{releaseId,clickId})
    assert.equal(go.status,303)
    assert.equal(go.headers.get('Referrer-Policy'),'strict-origin')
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
  const labelled = new URL(href)
  labelled.search += '&utm_campaign=spring'
  assert.equal(clicked.url,labelled.href)
  assert.ok((await (await get('/p/trial?utm_campaign=spring')).text()).includes('href="' + labelled.href.replace('&','&amp;') + '"'))
  const links = done(await tool('experiment.results',{id:next.id})).report
  assert.equal(links.metric,'clicks')
  const arm = clicked.releaseId===a.id ? links.control : links.treatment
  assert.deepEqual([arm.exposures,arm.clicks,arm.completions],[1,1,null])

  // With the database refusing writes, an open page still leads on and a new participant sees the control.
  const logged = t.mock.method(console,'error',() => {})
  for (const [name,change] of [['visits','INSERT ON tw_experiment_visits'],['clicks','UPDATE ON tw_experiment_visits'],
    ['arms','INSERT ON tw_experiment_assignments']]) {
    sql.exec(`CREATE TRIGGER full_${name} BEFORE ${change} BEGIN SELECT RAISE(ABORT,'no more writes today'); END`)
  }
  const revision = clicked.releaseId===a.id ? a.revision : b.revision
  const go = await post('/go/'+revision,{releaseId:clicked.releaseId,clickId:clicked.clickId})
  assert.deepEqual([go.status,go.headers.get('Location')],[303,href])
  const shown = await post('/p/trial',{...clicked.consent,assignmentId:randomUUID(),visitId:randomUUID()})
  assert.deepEqual([shown.status,shown.headers.get('X-Trowel-Release')],[200,a.id])
  assert.ok(!(await shown.text()).includes('name="clickId"'))
  assert.equal(logged.mock.callCount(),2)
})

test('signed goal punctuation and entity text survive as text before consent', async t => {
  const label = `R&D <3 "$&" — 東京?! &lt;img&gt; '>`
  const { b,plan,write,get } = await setup(t,href,label)
  assert.equal(code(await write('experiment.prepare',{...plan,goal:'</p><img src=x>'})),'revision_conflict')
  done(await write('experiment.prepare',plan))
  done(await write('experiment.start',{id,expected:b.id}))
  const html = await (await get('/p/trial')).text()
  assert.ok(participation(html).includes('R&amp;D &lt;3 &quot;$&amp;&quot; — 東京?! &amp;lt;img&amp;gt; &#39;&gt;'))
  assert.ok(!html.includes(plan.hypothesis))
  assert.doesNotMatch(html,/Private team segment|Private site channel|Test the trial question|clickId|trowel_ref/)
})

async function clickBothArms(t, name) {
  const { a,b,plan,results,write,get,post,send,tool,sql,env } = await setup(t,href,name)
  const { expected } = done(await write('experiment.prepare',plan))
  const { id:start } = done(await write('experiment.start',{id,expected}))
  const pending = await (await get('/p/trial')).text()
  assert.ok(participation(pending).includes(name))
  assert.ok(pending.includes('href="' + href + '"'))
  assert.doesNotMatch(pending,/clickId|trowel_ref/)
  assert.equal((await post('/p/trial',{start,consent:'denied',assignmentId:randomUUID()})).status,303)
  const { report } = await results()
  assert.equal(report.control.assignments + report.treatment.assignments,0)
  async function clicked(arm,release) {
    // Seed both arms deterministically, then expose and click through the public forms.
    const assignmentId = randomUUID()
    sql.prepare('INSERT INTO tw_experiment_assignments(experiment_id,id,arm,expires_at) VALUES(?,?,?,?)')
      .run(id,await digest(id,'assignment',assignmentId),arm,Date.now()+60000)
    const shown = await post('/p/trial',{start,consent:'granted',assignmentId,visitId:randomUUID()})
    assert.equal(shown.headers.get('X-Trowel-Release'),release.id)
    const clickId = (await shown.text()).match(/name="clickId" value="([0-9a-f]+)"/)[1]
    const fields = { releaseId:release.id,clickId }
    const response = await post('/go/'+release.revision,fields)
    assert.equal(response.status,303)
    const target = new URL(response.headers.get('Location'))
    assert.deepEqual(await readHandoff(target,origin,configuredHandoff(env)),fields)
    return fields
  }
  const control = await clicked('control',a)
  const treatment = await clicked('treatment',b)
  return { a,b,control,treatment,results,send,tool,sql }
}

test('both arms link only the disclosed paid start to their own click', async t => {
  const paid = 'First paid start'
  const { control,treatment,send,results } = await clickBothArms(t,paid)
  for (const fields of [control,treatment]) {
    const event = { ...fields,eventId:randomUUID(),occurredAt:new Date().toISOString(),timestamp:Math.floor(Date.now()/1000) }
    assert.equal(await send({...event,goal}),409)
    assert.equal(await send({...event,goal:paid}),204)
  }
  const { report } = await results()
  for (const arm of [report.control,report.treatment]) {
    assert.deepEqual([arm.exposures,arm.clicks,arm.completions],[1,1,1])
  }
})

test('a late release-only trial cannot be credited again on the other arm', async t => {
  const { a,b,control,treatment,results,send,tool,sql } = await clickBothArms(t,goal)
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

async function leadSplit(t) {
  const installation = await setup(t,'lead')
  const { post } = installation
  const metric = 'leads'
  const page = '/p/trial'
  const read = async response => {
    assert.equal(response.status,200)
    const html = await response.text()
    const [,path,body] = html.match(/<form method="post" action="(\/lead\/[^"]+)">([\s\S]*?)<\/form>/)
    const fields = Object.fromEntries([...body.matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g)]
      .map(([,key,value]) => [key,value]))
    assert.equal(fields.release,response.headers.get('X-Trowel-Release'))
    assert.doesNotMatch(body,/assignmentId|visitId|clickId|participate/)
    return { path, fields, html }
  }
  const submit = ({path,fields}, changes={}, headers) => post(path,{
    ...fields,email:'visitor@example.invalid',consent:'on',...changes,
  },headers)
  return { ...installation, metric, page, read, submit }
}

test('native forms count accepted inquiries once and attribute only consented exposures', async t => {
  const { a,b,plan,results,write,get,post,tool,editor,metric,page,read,submit,cookie } = await leadSplit(t)
  const stale = await read(await get(page))
  assert.equal(code(await write('experiment.prepare',{...plan,metric:'clicks'})),'revision_conflict')
  const { expected } = done(await write('experiment.prepare',{...plan,metric},editor))
  assert.equal(expected,b.id)
  assert.equal(code(await write('experiment.start',{id,expected:a.id})),'revision_conflict')
  assert.equal(code(await write('experiment.start',{id,expected},editor)),'forbidden')
  const { id:start } = done(await write('experiment.start',{id,expected}))
  assert.equal((await submit(stale)).status,409)
  const pending = await read(await get(page))
  assert.match(pending.html,/Allow measurement/)
  assert.match(participation(pending.html),/compare offer fit and interest in follow-up/)
  assert.ok(!participation(pending.html).includes(plan.goal))
  assert.equal(pending.fields.release,a.id)
  assert.equal((await submit(pending)).status,200)
  assert.equal((await submit(pending)).status,200)
  assert.equal((await submit(pending,{email:'corrected@example.invalid'})).status,200)
  const join = () => ({ start,consent:'granted',assignmentId:randomUUID(),visitId:randomUUID() })
  const blocked = await read(await post(page,join(),{'Sec-GPC':'1'}))
  assert.doesNotMatch(blocked.html,/participate|assignmentId/)
  assert.equal((await submit(blocked)).status,200)
  const check = async (accepted,unattributed,assignments,exposures) => {
    const result = await results()
    assert.doesNotMatch(JSON.stringify(result),/visitor@example|marketing|delivery_id|form_hash/)
    const {report} = result
    assert.equal(report.metric,metric)
    assert.equal(report.decision,'inconclusive')
    assert.deepEqual([report.acceptedInquiries,report.unattributedInquiries],[accepted,unattributed])
    assert.equal(report.control.assignments+report.treatment.assignments,assignments)
    assert.equal(report.control.exposures+report.treatment.exposures,exposures)
    assert.equal(report.control.completions+report.treatment.completions,accepted-unattributed)
    return report
  }
  await check(2,2,0,0)

  const arms = new Map()
  let assignments = 0
  while (arms.size < 2 && assignments < 64) {
    const consent = join()
    const shown = await read(await post(page,consent))
    arms.set(shown.fields.release,{shown,consent})
    assignments++
  }
  assert.equal(arms.size,2)
  const {shown:control,consent} = arms.get(a.id)
  const {shown:treatment} = arms.get(b.id)
  assert.equal(control.path,'/lead/'+a.revision)
  assert.equal(treatment.path,'/lead/'+b.revision)
  assert.deepEqual((await read(await post(page,consent))).fields,control.fields)
  assert.equal((await submit(control,{consent:'off'})).status,400)
  assert.equal((await submit(control,{email:'broken'})).status,400)
  assert.equal((await submit(treatment,{request:control.fields.request})).status,409)
  assert.equal((await submit(control,{start:randomUUID()})).status,409)
  assert.equal((await submit(control,{}, {origin:'https://other.test'})).status,403)
  await check(2,2,assignments,assignments)
  for (const form of [control,treatment]) {
    assert.equal((await submit(form)).status,200)
    assert.equal((await submit(form)).status,200)
  }
  const repeat = async () => read(await post(page,{...consent,visitId:randomUUID()}))
  assert.equal((await submit(await repeat())).status,200)
  const privateForm = await repeat()
  assert.equal((await submit(privateForm,{}, {DNT:'1'})).status,200)
  assert.equal((await submit(privateForm)).status,200)
  const withdrawn = await repeat()
  assert.equal((await post(page,{...consent,consent:'denied'})).status,303)
  assert.equal((await submit(withdrawn)).status,200)
  const report = await check(7,4,assignments,assignments+3)
  for (const [arm,release,leads] of [[report.control,a,2],[report.treatment,b,1]]) {
    assert.deepEqual([arm.releaseId,arm.revisionId],[release.id,release.revision])
    assert.deepEqual([arm.acceptedInquiries,arm.convertedAssignments,arm.clicks],[leads,1,0])
    const counts = done(await tool('campaign.results',{releaseId:release.id})).current.counts
    assert.deepEqual([counts.leads,counts.goals,counts.clicks],[leads,null,0])
  }
  const compared = done(await tool('search.compare',{releaseId:b.id,previousReleaseId:a.id}))
  assert.equal(compared.delta.leads,-1)
  const view = await get('/app?revision='+a.revision+'&tab=results',{cookie})
  const table = (await view.text()).match(/<section id="test"[\s\S]*?<\/section>/)[0]
  assert.match(table,/Assignments/)
  assert.match(table,/Accepted inquiries/)
  assert.match(table,/7 accepted in total, including 4 unattributed/)
  assert.doesNotMatch(table,/visitor@example|Confirmed goals/)
})

test('an in-flight form cannot cross a guarded finish or a superseding rollback', async t => {
  const { a,b,plan,results,write,get,post,tool,editor,env,metric,page,read,submit } = await leadSplit(t)
  const { expected } = done(await write('experiment.prepare',{...plan,metric}))
  const join = async (id,expected) => {
    const { id:start } = done(await write('experiment.start',{id,expected}))
    return read(await post(page,{start,consent:'granted',assignmentId:randomUUID(),visitId:randomUUID()}))
  }
  const exposed = await join(id,expected)
  const finish = {id,expected,releaseId:a.id}
  assert.equal(code(await write('experiment.finish',{...finish,expected:a.id})),'revision_conflict')
  assert.equal(code(await write('experiment.finish',finish,editor)),'forbidden')
  // Pause the body before acceptance, then change publication under the request.
  const hold = async form => {
    const waiting = Promise.withResolvers(), resume = Promise.withResolvers()
    const body = new ReadableStream({ async pull(controller) {
      waiting.resolve()
      await resume.promise
      const fields = new URLSearchParams({...form.fields,email:'late@example.invalid',consent:'on'})
      controller.enqueue(new TextEncoder().encode(fields.toString()))
      controller.close()
    } },{highWaterMark:0})
    const response = trowel(new Request(origin+form.path,{ method:'POST',body,duplex:'half',
      headers:{origin,...browser,'Content-Type':'application/x-www-form-urlencoded'} }),env)
    await waiting.promise
    return async () => {
      resume.resolve()
      assert.equal((await response).status,409)
    }
  }
  const crossingFinish = await hold(exposed)
  const end = done(await write('experiment.finish',finish))
  assert.equal(end.revision,a.revision)
  assert.ok(!('goalReceiver' in end))
  const verify = async releaseId => assert.equal(done(await write('release.verify',{releaseId})).outcome,'verified')
  await verify(end.publishedReleaseId)
  await crossingFinish()
  assert.equal((await submit(exposed)).status,409)
  assert.equal((await results()).report.acceptedInquiries,0)
  const chosen = await read(await get(page))
  assert.equal(chosen.fields.release,end.publishedReleaseId)
  assert.equal((await submit(chosen)).status,200)
  const reverse = expected => write('release.rollback',{expected,releaseId:b.id,operation:randomUUID()})
  assert.equal(code(await reverse(b.id)),'revision_conflict')
  const next = done(await write('experiment.prepare',{
    ...plan,metric,id:'again',controlReleaseId:end.publishedReleaseId,
  }))
  const crossingRollback = await hold(await join(next.id,next.expected))
  const restored = done(await reverse(end.publishedReleaseId))
  await verify(restored.id)
  await crossingRollback()
  assert.equal((await submit(chosen)).status,409)
  assert.equal((await read(await get(page))).path,'/lead/'+b.revision)
  const superseded = done(await tool('experiment.results',{id:next.id}))
  assert.equal(superseded.experiment.finished.superseded,true)
  assert.equal(superseded.report.acceptedInquiries,0)
  assert.equal((await results()).report.acceptedInquiries,0)
  assert.equal(done(await tool('campaign.results',{releaseId:end.publishedReleaseId})).current.counts.leads,1)
})

test('an authorised publisher can omit a configured reference without fabricating trial attribution', async t => {
  const {b,plan,write,publish,get,tool} = await setup(t)
  assert.equal(done(await tool('page.preview',{revisionId:b.revision})).goalHandoff,'trowel_ref')
  const c = await publish('A team trial?',b,'trial',true)
  assert.equal(done(await tool('page.preview',{revisionId:c.revision})).goalHandoff,null)
  assert.equal((await get('/go/'+c.revision)).headers.get('Location'),href)
  const counts = done(await tool('campaign.results',{releaseId:c.id})).current.counts
  assert.deepEqual([counts.clicks,counts.goals],[1,0])
  const pair = {...plan,treatmentReleaseId:c.id}
  assert.equal(code(await write('experiment.prepare',pair)),'revision_conflict')
  const prepared = done(await write('experiment.prepare',{...pair,metric:'clicks'}))
  assert.equal(prepared.expected,c.id)
})
