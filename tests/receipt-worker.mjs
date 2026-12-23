// The installed harness runs the emitted Worker against disposable, migrated D1.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { listEvents } from '../src/modules/agent-door/events.ts'
import { operatorAuthPeople } from '../src/modules/agent-door/operator-people.ts'
import { autonomousPolicy, seconds } from './agent-signing.mjs'
import { grant, manager } from './delegated-qualification.mjs'
import { apartFromReference, checks, requestFixture, step, worker } from './hosted-worker.mjs'

function policy(action) {
  const document = autonomousPolicy()
  document.reviewers = ['sponsor']
  document.rules.push({id:'private',class:'sensitive',do:action,
    ...(action==='approval' && {approver:['sponsor'],wait:'PT1H'})})
  return document
}

const decision = 'com.runeditrun/decision'
const receipt = 'com.runeditrun/receipt'
const problem = 'com.runeditrun/error'
const values = [7318921345,4583218926]

function withheld(response, code) {
  const {result,error} = response
  assert.equal(result?._meta?.[problem]?.code ?? error?.data?.code,code)
  assert.equal(result?.structuredContent,undefined)
  for (const item of result?._meta?.[decision]?.classes ?? []) assert.deepEqual(item.facts,{})
  assert.doesNotMatch(JSON.stringify(response),/7318921345|4583218926|com.runeditrun\/receipt|impressions/)
  const {rest,classes} = apartFromReference(response)
  assert.doesNotMatch(JSON.stringify(rest),/\\?"(?:measure|kind)\\?"|search evidence report/)
  for (const {facts} of classes) assert.deepEqual(Object.keys(facts).filter(key=>!['measure','kind'].includes(key)),[])
}

async function fixture(t,setup=()=>worker(t,undefined,undefined,{fixturePreparation:true})) {
  const site = await setup(t)
  const params = (name,args) => ({name:'trowel.'+name,arguments:args})
  const attempt = async (query,auth) => (await site.rpc('tools/call',query,auth)).json()
  const view = async path => (await site.request(site.origin+path,{headers:{cookie:site.cookie}})).json()
  async function hold(query,auth) {
    const answer = await attempt(query,auth)
    withheld(answer,'approval_required')
    assert.ok(answer.result._meta[decision].classes.length)
    const id = answer.result._meta[problem].approval.id
    const path = '/agents/api/approvals/'+id
    const {approval} = await view(path)
    const {revision,summary_sha256} = approval
    assert.equal(approval.state,'pending')
    assert.equal(approval.decision_id,answer.result._meta[decision].id)
    const retry = query.arguments.idempotency_key ? query : {...query,requestState:answer.result.requestState}
    const decide = async (action='approve') => {
      const res = await site.post(path+'/'+action,{revision,summary_sha256},{cookie:site.cookie})
      assert.equal(res.status,200)
      return (await res.json()).approval
    }
    return {approval,retry,decide}
  }
  return {...site,params,attempt,view,hold}
}

test('retained reports keep owner evidence and one usage while retries disclose only on success',async t=>{
  const {call,params,adopt,hold,attempt,view,rebind,database,origin} = await fixture(t)
  for (const impressions of values) await call('search.snapshot_import',{...step('search.snapshot_import'),impressions})
  await adopt(policy('review'))
  await call('page.list_drafts',{limit:37})
  const reviews = async () => (await view('/agents/api/reviews')).reviews
  const [review] = await reviews()
  assert.deepEqual([review.state,review.version,review.classes[0].facts.measure],['open',0,37])
  await adopt(policy('approval'))
  const read = params('search.observations',{})
  const held = await hold(read)
  assert.equal(held.approval.classes[0].facts.kind,'search evidence report')
  const other = await hold(params('page.list_drafts',{limit:83}))
  assert.equal(other.approval.classes[0].facts.measure,83)
  await rebind([])
  assert.deepEqual((await reviews())[0],review)
  for (const {retry,approval} of [held,other]) {
    const again = await attempt(retry)
    withheld(again,'approval_required')
    assert.equal(again.result._meta[problem].approval.id,approval.id)
  }
  assert.equal((await other.decide('reject')).state,'rejected')
  withheld(await attempt(other.retry),'approval_rejected')
  assert.equal((await held.decide()).state,'executed')
  const db = await database()
  const stored = JSON.parse(await db.prepare('SELECT result FROM agent_door_approvals WHERE id=?').bind(held.approval.id).first('result'))
  const usage = async () => (await db.prepare('SELECT * FROM agent_door_usage WHERE decision_id=?').bind(stored.execution_id).all()).results
  const counted = await usage()
  assert.equal(counted.length,1)
  assert.deepEqual(JSON.parse(counted[0].classes),held.approval.classes)
  for (let i=0;i<2;i++) {
    const {result} = await attempt(held.retry)
    assert.deepEqual(result.structuredContent.items.map(row=>row.impressions).sort(),[...values].sort())
    assert.deepEqual(result._meta[receipt],{...stored.receipt,decision:stored.decision})
    assert.equal(result._meta[receipt].decision_id,held.approval.decision_id)
    assert.notEqual(result._meta[decision].id,held.approval.decision_id)
  }
  // Events are outside Trowel's declared MCP subset. Exercise the copy's
  // delivery projection over actual retained Worker events without adding scope.
  const people = operatorAuthPeople({db})
  const person = await people.person(held.approval.prepared_by.for.id)
  const {events} = await listEvents({options:{db,origin,people}}, {person}, undefined,100)
  const approvals = events.filter(event=>event.type.startsWith('approval.'))
  assert.equal(approvals.length,4)
  for (const event of approvals) assert.deepEqual(event.classes,[{class:'sensitive'}])
  assert.doesNotMatch(JSON.stringify(approvals),/7318921345|4583218926|measure|facts|receipt/)
  await adopt(policy('blocked'))
  withheld(await attempt(read),'policy_blocked')
  withheld(await attempt(held.retry),'policy_blocked')
  assert.deepEqual(await usage(),counted)
  const audit = JSON.parse(await db.prepare('SELECT evidence FROM agent_door_audit WHERE id=?').bind(stored.execution_id).first('evidence'))
  assert.deepEqual(audit.classes,held.approval.classes)
})

test('approved write keeps the original decision under new admission and cannot be collected under a block',async t=>{
  const {params,adopt,hold,attempt,database,rebind} = await fixture(t)
  await adopt(policy('approval'))
  const query = params('search.snapshot_import',{...step('search.snapshot_import'),impressions:values[0],idempotency_key:randomUUID()})
  const {approval,retry,decide} = await hold(query)
  // Whoever is asked reads what will be recorded, not only that something will.
  assert.match(approval.summary.text,new RegExp('Impressions '+values[0]+' · clicks .+ · average position unknown'))
  assert.equal((await decide()).state,'executed')
  await rebind([])
  await adopt(autonomousPolicy())
  const db = await database()
  const saved = JSON.parse(await db.prepare('SELECT result FROM agent_door_approvals WHERE id=?').bind(approval.id).first('result'))
  const {result} = await attempt(retry)
  assert.equal(saved.receipt.approval_id,approval.id)
  assert.equal(result.structuredContent.impressions,values[0])
  assert.deepEqual(result._meta[receipt],{...saved.receipt,decision:saved.decision})
  assert.equal(saved.decision.revision,approval.revision)
  assert.equal(result._meta[decision].disposition,'autonomous')
  assert.equal(saved.decision.disposition,'approval')
  await adopt(policy('blocked'))
  withheld(await attempt(retry),'policy_blocked')
  assert.equal(await db.prepare('SELECT count(*) AS n FROM tw_observations').first('n'),1)
  assert.equal(await db.prepare('SELECT count(*) AS n FROM agent_door_usage').first('n'),1)
})

test('retirement, Pause and Stop permanently close original Business holds',async t=>{
  const {params,adopt,hold,attempt,retire,stop,database,rebind} = await fixture(t)
  const query = params('page.list_drafts',{limit:47})
  const rules = policy('approval')
  await adopt(rules)
  const auth = {jti:randomUUID(),exp:seconds()+240}
  const retired = await hold(query,auth)
  assert.equal(retired.approval.classes[0].facts.measure,47)
  await retire(auth)
  assert.equal((await retired.decide()).code,'approval_authority_lost')
  withheld(await attempt(retired.retry),'approval_authority_lost')
  const paused = await hold(query)
  await adopt(rules,{paused:true})
  for (const call of [query,paused.retry]) withheld(await attempt(call),'agents_paused')
  await adopt(rules)
  assert.equal((await paused.decide()).code,'approval_authority_lost')
  const stopped = await hold(query)
  await stop()
  for (const call of [query,stopped.retry]) withheld(await attempt(call),'unauthenticated')
  await rebind([])
  await (await database()).prepare('UPDATE bs_settings SET stopped=0').run()
  assert.equal((await stopped.decide()).code,'sponsor_unavailable')
  assert.equal(await (await database()).prepare('SELECT count(*) AS n FROM agent_door_usage').first('n'),0)
})

test('a native refusal after approval cannot return an erased assessment or its receipt',async t=>{
  const site = await fixture(t,requestFixture)
  const {capture,params,adopt,hold,attempt} = site
  const item = await capture()
  const selection = await manager(site).select(item)
  await adopt(policy('approval'))
  const {retry,decide} = await hold(params('lead.assessment',selection),grant)
  assert.equal((await decide()).state,'executed')
  const {result} = await attempt(retry,grant)
  assert.equal(result.structuredContent.criterion,'fit-v1')
  assert.ok(result._meta[receipt].id)
  assert.equal(await checks(site).change('erase',{id:item.id,releaseId:item.releaseId}),303)
  for (let i=0;i<2;i++) {
    const response = await attempt(retry,grant)
    withheld(response,'record_unavailable')
    assert.doesNotMatch(JSON.stringify(response),/fit-v1|recordedBy|assessmentRef/)
    assert.match(JSON.parse(response.result.content[0].text).next,/Do not repeat/)
  }
})
