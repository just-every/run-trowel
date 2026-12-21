import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { assessment, checks } from './hosted-worker.mjs'
import { access, fixture } from './reply-fixture.mjs'
import { autonomousPolicy } from './agent-signing.mjs'

const recover = {scope:access.scope+' trowel:lead:recover'}
const corrected = 'Your team can request a trial. Which dates are suitable?'
const refusal = () => Response.json({message:'private-edge-marker'},{status:422})
const fresh = args => ({...args,idempotency_key:randomUUID()})
const hash = key => createHash('sha256').update(key).digest('hex')
async function next(site,selection,text=corrected) {
  const state = await site.call('lead.reply_status',selection,undefined,recover)
  assert.equal(state.eligibility,'correction_required')
  const {version,precondition} = state
  return fresh({...selection,version,precondition,text})
}

test('lost refusal and lost recovery, stale edit, exact history, reports and erasure',async t=>{
  const site = await fixture(t)
  const {qualified,call,edge,send,status,messages,rebind,database,connect,decisions,page} = site
  const {args,item,selection} = await qualified()
  const history = attempt=>call('lead.reply_history',{...selection,attempt},undefined,recover)
  const {report,path} = assessment(site)
  const campaign = () => call('campaign.results',{releaseId:page.id},undefined,{scope:'trowel:campaign:read'})
  const local = await campaign()
  const before = await report(page.id)
  const lose = async args=>{
    const response = await (await connect(recover))('tools/call',{name:'trowel.lead.reply',arguments:args})
    assert.equal(response.status,200)
    await response.body.cancel()
    await rebind([])
  }
  edge.post=refusal
  await lose(args)
  const first = await status(selection)
  assert.equal(first.eligibility,'already_attempted')
  assert.equal(first.disposition,'rejected')
  const record = {attempt:1,version:1,startedAt:first.startedAt,callHash:hash(args.idempotency_key),disposition:'rejected'}
  assert.deepEqual(await history(1),{record})
  assert.deepEqual(await campaign(),local)
  await call('lead.reply_history',{...selection,attempt:1},403,access)
  assert.equal((await send(args)).disposition,'rejected')
  const retry = await next(site,selection)
  await send(fresh({...args,text:corrected}),'revision_conflict',recover)
  await send(fresh({...retry,text:args.text+' '}),'revision_conflict',recover)
  await send(fresh(retry),'revision_conflict')
  await send(fresh(retry),403,{scope:'trowel:lead:recover'})
  assert.equal(messages.length,1)
  edge.post=undefined
  await lose(retry)
  const accepted = await status(selection)
  assert.equal(accepted.attempt,2)
  assert.match(await site.view(path(item)),/Attempt 2 · Decision 1/)
  assert.equal(accepted.disposition,'accepted')
  assert.deepEqual(await history(1),{record})
  assert.equal((await history(2)).record.callHash,hash(retry.idempotency_key))
  assert.equal((await send(retry,undefined,recover)).disposition,'accepted')
  assert.equal((await send(args)).disposition,'rejected')
  await send(fresh(retry),'revision_conflict',recover)
  assert.equal(messages.length,2)
  assert.notEqual(messages[0].delivery,messages[1].delivery)
  assert.deepEqual(await report(page.id),before)
  assert.deepEqual(await campaign(),local)
  const db = await database()
  const rows = await Promise.all(['events','audit','reviews','approvals'].map(table=>
    db.prepare('SELECT * FROM agent_door_'+table).all()))
  const reads = JSON.stringify([rows,await decisions(),local,before,first,accepted,await history(1),await history(2),
    await call('lead.requests',{releaseId:page.id})])
  for (const value of ['private-edge-marker','buyer@',corrected,'Thanks for asking',...messages.flatMap(m=>[m.delivery,m.id])]) {
    assert.ok(!reads.includes(value),'private field escaped')
  }
  assert.equal(await checks(site).change('erase',{id:item.id,releaseId:item.releaseId}),303)
  assert.deepEqual(await history(1),{record:null})
  assert.equal(await db.prepare('SELECT count(*) AS n FROM lead_reply_history').first('n'),0)
  await send(fresh(retry),'revision_conflict',recover)
})

test('two managers race after refusal, winner refused again, timeout cannot reopen', {timeout:30000},async t=>{
  const site = await fixture(t)
  const {edge,qualified,connect,messages,call,send} = site
  const {args,selection} = await qualified()
  edge.post=refusal
  await send(args)
  const retry = await next(site,selection)
  const both = Promise.withResolvers()
  let count=0
  edge.verify=async()=>{
    if (++count===2) both.resolve()
    await both.promise
    return Response.json(edge.domain)
  }
  const race = async sub=>{
    const rpc = await connect({...recover,act:{sub,name:'Manager'}})
    const response = await rpc('tools/call',{name:'trowel.lead.reply',arguments:fresh({...retry,text:corrected+sub})})
    const {result} = await response.json()
    return result.structuredContent?.disposition ?? result._meta['com.runeditrun/error'].code
  }
  assert.deepEqual((await Promise.all([race('first'),race('second')])).sort(),['rejected','revision_conflict'])
  assert.equal(messages.length,2)
  edge.verify=undefined
  await send(fresh(retry),'revision_conflict',recover)
  const last = await next(site,selection)
  await send({...last,idempotency_key:args.idempotency_key},'revision_conflict',
    {...recover,act:{sub:'third',name:'Manager'}})
  edge.post=()=>new Response(null,{status:504})
  assert.equal((await send(last,undefined,recover)).disposition,'uncertain')
  const state=await call('lead.reply_status',selection,undefined,recover)
  assert.equal(state.eligibility,'already_attempted')
  assert.equal(state.attempt,3)
  await send(fresh({...last,precondition:state.precondition}),'revision_conflict',recover)
  assert.equal(messages.length,3)
})

test('fresh approval after rejection, held alternatives and a correction during verification',async t=>{
  const site=await fixture(t)
  const {adopt,qualified,edge,hold,send,messages} = site
  const {fields,save} = assessment(site)
  const {args,selection,item} = await qualified()
  const doc=autonomousPolicy()
  doc.rules.push({id:'ask',class:'external',do:'approval',approver:['person:owner'],wait:'PT1H'})
  await adopt(doc)
  edge.post=refusal
  const original=await hold(args)
  const other=await hold(fresh({...args,text:corrected}))
  assert.equal((await original()).state,'executed')
  assert.equal((await other()).code,'revision_conflict')
  assert.equal((await send(args)).disposition,'rejected')
  const retry=await next(site,selection)
  const decide=await hold(retry,recover)
  edge.verify=async()=>{
    assert.equal(await save(await fields(item),'unknown'),303)
    return Response.json(edge.domain)
  }
  assert.equal((await decide()).code,'conflict')
  assert.equal(messages.length,1)
  edge.verify=edge.post=undefined
  assert.equal(await save(await fields(item),'qualified'),303)
  await send(fresh(retry),'revision_conflict',recover)
  const current=await next(site,selection)
  assert.equal((await (await hold(current,recover))()).state,'executed')
  assert.equal((await send(current,undefined,recover)).disposition,'accepted')
  assert.equal(messages.length,2)
})
