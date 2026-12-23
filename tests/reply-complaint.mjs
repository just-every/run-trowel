import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { checks } from './hosted-worker.mjs'
import { access, contactPolicy, fixture } from './reply-fixture.mjs'
import { autonomousPolicy } from './agent-signing.mjs'

const block = {scope:'trowel:lead:suppress'}
const recover = {scope:access.scope+' trowel:lead:recover'}
const key = selection => ({...selection,idempotency_key:randomUUID()})

test('complaint through scoped intake, lost suppression response, erasure and later intake',async t=>{
  const site = await fixture(t)
  const {call,qualified,send,status,discovery,edge,connect,database,rebind,messages} = site
  const {selection,item,args} = await qualified('Buyer@example.invalid')
  const {releaseId} = item
  const second = await qualified()
  assert.equal((await send(args)).disposition,'accepted')
  edge.event='complained'
  assert.equal((await status({...selection,checkDelivery:true})).delivery,'complained')
  assert.deepEqual((await discovery(block)).map(tool=>tool.name),['trowel.lead.suppress'])
  const intake = await call('lead.requests',{releaseId},undefined,{scope:block.scope+' trowel:lead:read'})
  assert.equal(intake.items.find(row=>row.id===item.id).replyRef,selection.replyRef)
  assert.doesNotMatch(JSON.stringify(intake),/buyer@|callHash|decision|disposition/i)
  for (const scope of [access.scope,recover.scope,'trowel:lead:manage','trowel:lead:*','*']) {
    await call('lead.suppress',key(selection),403,{scope})
  }
  await send(second.args,403,block)
  await call('lead.reply_status',selection,403,block)
  await call('lead.suppress',{...selection,releaseId:randomUUID()},'record_unavailable',block)
  for (const extra of [{email:'buyer@example.invalid'},{unsuppress:true},{replyRef:item.id},{id:item.id}]) {
    await call('lead.suppress',{...selection,...extra},'invalid_arguments',block)
  }
  await call('lead.suppress',{...selection,idempotency_key:'buyer@example.invalid'},'idempotency_key_required',block)
  const action=key(selection)
  const response=await (await connect(block))('tools/call',{name:'trowel.lead.suppress',arguments:action})
  assert.equal(response.status,200)
  await response.body.cancel()
  await rebind([])
  assert.deepEqual(await call('lead.suppress',action,undefined,block),{status:'suppressed'})
  await call('lead.suppress',key(selection),'revision_conflict',block)
  assert.equal((await status(second.selection)).eligibility,'suppressed')
  await send(second.args,'revision_conflict')
  assert.equal(await checks(site).change('erase',{id:item.id,releaseId}),303)
  await call('lead.suppress',key(selection),'revision_conflict',block)
  assert.equal((await status((await qualified()).selection)).eligibility,'suppressed')
  const db=await database()
  assert.equal(await db.prepare('SELECT count(*) AS n FROM lead_reply_suppressions').first('n'),1)
  assert.equal(messages.length,1)
})

test('standing suppression review stops a recovery during verification without exposing contact',async t=>{
  const site=await fixture(t)
  const {edge,qualified,send,call,adopt,messages,request,origin,cookie} = site
  const {args,selection}=await qualified()
  edge.post=()=>new Response('private-refusal',{status:422})
  await send(args)
  const {precondition}=await call('lead.reply_status',selection,undefined,recover)
  const doc=contactPolicy()
  doc.reviewers=['sponsor']
  doc.rules.push({id:'complaint',class:'destructive',do:'review'})
  await adopt(doc)
  edge.verify=async()=>{
    assert.deepEqual(await call('lead.suppress',key(selection),undefined,block),{status:'suppressed'})
    return Response.json(edge.domain)
  }
  await send(key({...args,precondition,text:'Corrected details'}),'revision_conflict',recover)
  assert.equal(messages.length,1)
  const {reviews}=await (await request(origin+'/agents/api/reviews',{headers:{cookie}})).json()
  const review=reviews.find(r=>r.tool==='trowel.lead.suppress')
  assert.equal(review.state,'open')
  assert.equal(review.summary.target.id,selection.replyRef)
  assert.equal(review.undo.available,false)
  assert.doesNotMatch(JSON.stringify(reviews),/buyer@|private-refusal/)
})

test('opt-out before qualification, stale approval after address edit, no redirection',async t=>{
  const site=await fixture(t)
  const {call,adopt,capture,plan,post,origin,request,cookie,database,status,calls}=site
  const first=await plan(await capture())
  assert.equal((await status(first.selection)).eligibility,'not_qualified')
  await call('lead.suppress',key(first.selection),undefined,block)
  const second=await plan(await capture('other@example.invalid'))
  const doc=autonomousPolicy()
  doc.rules.push({id:'hold',class:'destructive',do:'approval',approver:['person:owner'],wait:'PT1H'})
  await adopt(doc)
  const id=await call('lead.suppress',key(second.selection),'approval_required',block)
  const path='/agents/api/approvals/'+id
  const {approval}=await (await request(origin+path,{headers:{cookie}})).json()
  assert.doesNotMatch(JSON.stringify(approval.summary),/@/)
  const db=await database()
  for (const address of ['third@example.invalid','other@example.invalid']) {
    await db.prepare('UPDATE lead_receipts SET email=? WHERE id=?').bind(address,second.item.id).run()
  }
  const {revision,summary_sha256}=approval
  const result=await (await post(path+'/approve',{revision,summary_sha256},{cookie})).json()
  assert.equal(result.approval.state,'refused')
  assert.equal(await db.prepare('SELECT count(*) AS n FROM lead_reply_suppressions').first('n'),1)
  assert.equal(calls.length,0)
})
