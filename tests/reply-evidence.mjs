import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { access, contactPolicy, fixture } from './reply-fixture.mjs'
import { autonomousPolicy } from './agent-signing.mjs'
import { checks } from './hosted-worker.mjs'

const recover = {scope:access.scope+' trowel:lead:recover'}
const corrected = 'The trial lasts one week. Is that useful?'
const fresh = args=>({...args,idempotency_key:randomUUID()})
async function refusal(site) {
  const {args,selection,item}=await site.qualified()
  site.edge.post=()=>new Response('edge-private',{status:422})
  assert.equal((await site.send(args)).disposition,'rejected')
  const {precondition}=await site.call('lead.reply_status',selection,undefined,recover)
  site.edge.post=undefined
  return {args:fresh({...args,precondition,text:corrected}),selection,item}
}

test('409s, 408, redirects, malformed success, server failure and invalid delays never reopen',async t=>{
  const {qualified,edge,call,messages,send}=await fixture(t)
  const cases=[
    [409,{name:'invalid_idempotent_request'}],[409,{name:'concurrent_idempotent_requests'}],
    [409,{}],[408],[307],[200,{id:'malformed'}],[503],
    [429,{},'broken'],[422,{},'99999999999999999'],
  ]
  for (const [status,data,delay] of cases) {
    const {args,selection}=await qualified()
    edge.post=()=>Response.json(data??{},{status,headers:delay?{'Retry-After':delay}:{}})
    assert.equal((await send(args)).disposition,delay ? status===429?'rate_limited':'rejected' : 'uncertain')
    const held=await call('lead.reply_status',selection,undefined,recover)
    assert.equal(held.eligibility,'already_attempted')
    assert.equal(held.retryAfter,null)
    await send(fresh({...args,precondition:held.precondition,text:corrected}),'revision_conflict',recover)
  }
  assert.equal(messages.length,cases.length)
})

test('withdrawal, retirement, Pause, policy change, erasure and Stop during recovery leave refusal intact or erased',async t=>{
  const site=await fixture(t)
  const {adopt,retire,send,edge,post,cookie,messages,status}=site
  const {args,selection}=await refusal(site)
  const pause=paused=>post('/agents/api/pause',{paused},{cookie})
  async function race(action,auth=recover,code='revision_conflict') {
    edge.verify=async()=>{
      await action()
      return Response.json(edge.domain)
    }
    await send(fresh(args),code,auth)
    edge.verify=undefined
    assert.equal(messages.length,1)
  }
  const token={...recover,jti:randomUUID(),exp:Math.floor(Date.now()/1000)+240}
  await race(()=>retire(token),token,'unauthenticated')
  await race(()=>pause(true))
  await pause(false)
  const withdraw={...recover,consent:'removed'}
  await race(()=>adopt(contactPolicy(),{revision:2,revoked:{agents:[],consents:[withdraw.consent]}}),withdraw)
  await send(fresh(args),401,withdraw)
  await race(()=>adopt(contactPolicy(),{revoked:{agents:[],consents:[withdraw.consent]}}))
  assert.equal((await status(selection)).disposition,'rejected')
  const erased=await refusal(site)
  edge.verify=async()=>{
    const {id,releaseId}=erased.item
    assert.equal(await checks(site).change('erase',{id,releaseId}),303)
    return Response.json(edge.domain)
  }
  await send(erased.args,'revision_conflict',recover)
  assert.equal((await status(erased.selection)).eligibility,'erased')
  edge.verify=async()=>{
    await site.stop()
    return Response.json(edge.domain)
  }
  await send(fresh(args),'revision_conflict',recover)
  await send(fresh(args),401,recover)
  assert.equal(messages.length,2)
})

test('recovery approval and review disclose the intended answer only inside the decision',async t=>{
  const site=await fixture(t)
  const {adopt,hold,request,origin,cookie,send,messages,database,decisions}=site
  const first=await refusal(site), second=await refusal(site)
  const policy=mode=>{
    const doc=autonomousPolicy()
    doc.reviewers=['sponsor']
    doc.rules.push({id:'contact',class:'external',do:mode,
      ...(mode==='approval' && {approver:['person:owner'],wait:'PT1H'})})
    return doc
  }
  const queue=async name=>(await (await request(origin+'/agents/api/'+name,{headers:{cookie}})).json())[name]
  await adopt(policy('approval'))
  const decide=await hold(first.args,recover)
  const approvals=await queue('approvals')
  assert.equal(approvals.length,1)
  assert.equal((await decide()).state,'executed')
  await adopt(policy('review'))
  assert.equal((await send(second.args,undefined,recover)).disposition,'accepted')
  const reviews=await queue('reviews')
  assert.equal(reviews.length,1)
  assert.ok(reviews[0].summary.items.includes(corrected))
  const db=await database()
  const publicEvidence=JSON.stringify([await decisions(),await db.prepare('SELECT * FROM agent_door_events').all(),
    await db.prepare('SELECT * FROM agent_door_audit').all()])
  assert.ok(!publicEvidence.includes(corrected))
  const all=JSON.stringify([publicEvidence,approvals,reviews])
  for (const secret of ['buyer@','edge-private','Thanks for asking',...messages.flatMap(m=>[m.delivery,m.id])]) {
    assert.ok(!all.includes(secret),'private refusal or routing evidence escaped')
  }
  assert.equal(messages.length,4)
})

test('a refusal counts against standing external limits and never buys a new approval',async t=>{
  const site=await fixture(t)
  const {adopt,qualified,send,call,edge,messages,hold,retire}=site
  const {args,selection}=await qualified()
  // A different principal published and verified the fixture page.
  const manager={...recover,act:{sub:'manager',name:'Manager'}}
  const doc=autonomousPolicy()
  doc.rules.push({id:'block',class:'external',do:'blocked'},
    {id:'once',class:'external',do:'autonomous',seed:'trowel',agent:'manager',max_per_day:1})
  await adopt(doc)
  edge.post=()=>new Response(null,{status:422})
  assert.equal((await send(args,undefined,manager)).disposition,'rejected')
  const {precondition}=await call('lead.reply_status',selection,undefined,recover)
  const retry=fresh({...args,precondition,text:corrected})
  await send(retry,'policy_blocked',manager)
  const held=autonomousPolicy()
  held.rules.push({id:'hold',class:'external',do:'approval',approver:['person:owner'],wait:'PT1H'})
  await adopt(held)
  const auth={...manager,jti:randomUUID(),exp:Math.floor(Date.now()/1000)+240}
  const pending=await hold(fresh(retry),auth)
  await retire(auth)
  assert.equal((await pending()).code,'approval_authority_lost')
  assert.equal(messages.length,1)
})
