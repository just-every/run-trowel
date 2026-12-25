// Built Worker, native visitor forms and Requests, real policy, approval and MCP doors.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { answered } from './agent-answer.mjs'
import { autonomousPolicy, seconds } from './agent-signing.mjs'
import { assessment, checks, requestFixture } from './hosted-worker.mjs'
import { manager, grant, yes, no, clear } from './delegated-qualification.mjs'
import { maxBodyBytes } from '../src/trowel/agent/qualification-wire.ts'

const names = ['trowel.lead.assessment','trowel.lead.qualify','trowel.lead.record_elsewhere']
const policy = () => {
  const document = autonomousPolicy()
  document.rules.push({id:'hold',class:'sensitive',do:'approval',approver:['person:owner'],wait:'PT1H'})
  return document
}

test('only explicit delegation identifies the exact private assessment, independent of intake and totals',async t=>{
  const site = await requestFixture(t)
  const {capture,page,call,connect,posts,database} = site
  const {select,prepare,read,submit} = manager(site)
  const {report,fields,save,path} = assessment(site)
  const first = await capture(), other = await capture()
  const releaseId = page.id
  const listed = async auth => {
    const rpc = await connect(auth)
    const {result} = await (await rpc('tools/list')).json()
    assert.equal(result.cacheScope,'private')
    assert.equal(result.ttlMs,0)
    return result.tools.map(item=>item.name)
  }
  const old = 'trowel:lead:read trowel:lead:quality trowel:lead:manage trowel:lead:confirm trowel:experiment:read'
  const original = await call('lead.requests',{releaseId},undefined,{scope:old})
  assert.doesNotMatch(JSON.stringify(original),/assessmentRef|decision|qualified|criterion|buyer@/)
  assert.equal(await save(await fields(first),'ruled_out'),303)
  assert.deepEqual(await call('lead.requests',{releaseId},undefined,{scope:old}),original)
  assert.deepEqual(await listed(grant),names)
  const target = await select(first)
  assert.notEqual(target.assessmentRef,(await select(other)).assessmentRef)
  const args = await prepare(first,yes)
  assert.equal(args.version,1)
  const oversized = {name:names[1],arguments:{...args,notes:'x'.repeat(maxBodyBytes)}}
  assert.equal((await site.rpc('tools/call',oversized,grant)).status,413)
  assert.equal((await site.post('/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:oversized})).status,401)
  assert.equal((await read(target)).recordedBy,'owner')
  for (const scope of ['*','trowel:*','trowel:lead:*',old,'trowel:lead:quality','trowel:lead:read']) {
    assert.deepEqual((await listed({scope})).filter(name=>names.includes(name)),[])
    await call('lead.assessment',target,403,{scope})
    await call('lead.qualify',args,403,{scope})
  }
  for (const name of ['lead.requests','lead.qualification','lead.handoff','lead.confirm']) {
    await call(name,{releaseId},403,grant)
  }
  assert.equal((await site.request(site.origin+path(first))).status,303)
  await read({...target,releaseId:randomUUID()},'record_unavailable')
  await read({...target,assessmentRef:first.id},'invalid_arguments')
  await submit({...args,releaseId:randomUUID()},'revision_conflict')
  await submit({...args,version:0},'revision_conflict')
  for (const edit of [{version:-1},{version:'1'},{criterion:'fit-v2'},{decision:'sold'},
    {evidence:{fit:'yes'}},{evidence:{...yes.evidence,note:'private-marker'}},
    {evidence:{...yes.evidence,basis:'delivered'}},{evidence:{...yes.evidence,basis:'unverified'}}]) {
    await submit({...args,...edit},'invalid_arguments')
  }
  for (const fit of ['yes','no','unknown']) for (const followUp of ['yes','no','unknown']) {
    const valid = fit==='no' || followUp==='no' ? no : fit==='yes' && followUp==='yes' ? yes : clear
    for (const choice of [yes,no,clear]) if (choice!==valid) {
      await submit({...args,decision:choice.decision,evidence:{fit,followUp,basis:'company_record'}},'invalid_arguments')
    }
  }
  assert.deepEqual((await report(releaseId)).releases,[{releaseId,total:2,qualified:0,ruledOut:1,unknown:1}])
  assert.deepEqual(await submit(args),{status:'recorded',version:2})
  await read(target,'record_unavailable')
  const actual = await read(await select(first))
  assert.equal(actual.recordedBy,'agent')
  assert.equal(actual.decision,'qualified')
  assert.equal(actual.version,2)
  assert.equal((await read(await select(other))).recordedBy,'none')
  assert.match(await site.view(path(first)),/Agent .*company record[\s\S]*Need fits offer · yes · Wants follow-up · yes/)
  const db = await database()
  const row = await db.prepare('SELECT * FROM lead_qualifications WHERE lead_id=? AND version=2').bind(first.id).first()
  assert.equal(row.agent_id,'writer')
  assert.ok(row.sponsor && row.operation_id)
  assert.equal(row.basis,'company_record')
  assert.equal(row.fit,'yes')
  assert.equal(row.follow_up,'yes')
  assert.equal(posts.length,0)
})

test('lost acknowledgement, duplicate keys and concurrent corrections preserve one ordered history',async t=>{
  const site = await requestFixture(t)
  const {capture,page,connect,rebind,database,posts} = site
  const {select,prepare,read,submit} = manager(site)
  const {fields,save,report} = assessment(site)
  const item = await capture(), old = await fields(item)
  const args = await prepare(item,yes)
  const rpc = await connect(grant)
  const invoke = input => rpc('tools/call',{name:names[1],arguments:input})
  const lost = await invoke(args)
  assert.equal(lost.status,200)
  await lost.body?.cancel()
  await rebind([])
  assert.deepEqual(await submit(args),{status:'recorded',version:1})
  await submit({...args,...no},'idempotency_conflict')
  await submit({...args,idempotency_key:randomUUID()},'revision_conflict')
  assert.equal(await save(old,'ruled_out'),409)
  const correction = await prepare(item,no)
  const same = await Promise.all([invoke(correction),invoke(correction)])
  for (const response of same) {
    const {result} = await response.json()
    if (result.isError) assert.equal(result._meta['com.runeditrun/error'].code,'call_in_progress')
    else assert.deepEqual(answered(result),{status:'recorded',version:2})
  }
  assert.deepEqual(await submit(correction),{status:'recorded',version:2})
  const fresh = await prepare(item,clear)
  const competing = await Promise.all([fresh,{...fresh,...yes,idempotency_key:randomUUID()}].map(invoke))
  const answers = await Promise.all(competing.map(response=>response.json()))
  assert.equal(answers.filter(({result})=>result.structuredContent?.version===3).length,1)
  assert.equal(answers.filter(({result})=>result._meta['com.runeditrun/error']?.code==='revision_conflict').length,1)
  const owner = await fields(item)
  const current = await read(await select(item))
  assert.equal(current.version,3)
  const [human,agent] = await Promise.all([save(owner,'ruled_out'),invoke(await prepare(item,no))])
  const {result} = await agent.json()
  assert.equal(human,result.isError?303:409)
  if (result.isError) assert.equal(result._meta['com.runeditrun/error'].code,'revision_conflict')
  const after = await read(await select(item))
  assert.equal(after.version,4)
  assert.equal(after.recordedBy,human===303?'owner':'agent')
  assert.equal(after.decision,'ruled_out')
  assert.deepEqual(await submit(await prepare(item,clear)),{status:'recorded',version:5})
  assert.deepEqual(await submit(args),{status:'recorded',version:1})
  assert.equal((await read(await select(item))).decision,'unknown')
  const db = await database()
  const history = await db.prepare('SELECT version,decision FROM lead_qualifications ORDER BY version').all()
  assert.deepEqual(history.results.map(r=>r.version),[1,2,3,4,5])
  assert.deepEqual(history.results.map(r=>r.decision),['qualified','ruled_out',current.decision,'ruled_out','unknown'])
  assert.deepEqual((await report(page.id)).releases,[{releaseId:page.id,total:1,qualified:0,ruledOut:0,unknown:1}])
  assert.equal(posts.length,0)
})

test('held decisions bind the exact version through owner edits, erasure, expiry and replay',async t=>{
  const site = await requestFixture(t)
  const {adopt,capture,database,posts,post,cookie,page} = site
  const {select,prepare,read,submit,hold} = manager(site)
  const {fields,save,report, path} = assessment(site)
  const items = [await capture(),await capture(),await capture(),await capture()]
  const [corrected,erased,expired,retained] = items
  const db = await database()
  for (const item of items) await submit(await prepare(item,yes))
  const deliveryIds = (await db.prepare('SELECT delivery_id FROM lead_receipts').all()).results
  const args = []
  for (const item of items) args.push(await prepare(item,no))
  const expiredForm = await fields(expired)
  await adopt(policy())
  const pending = []
  await submit({...args[0],idempotency_key:'buyer@example.invalid'},'idempotency_key_required')
  await submit({...args[0],idempotency_key:items[0].id},'idempotency_key_required')
  assert.match(await submit({...args[0],notes:'private-marker'},'invalid_arguments'),/dropped unread/)
  const refused = await (await site.rpc('tools/call',{name:names[1],
    arguments:{...args[0],'private-marker':'buyer@example.invalid'},_meta:{traceparent:'private-marker'}},grant)).json()
  assert.equal(refused.result._meta['com.runeditrun/error'].code,'invalid_arguments')
  for (const input of args) pending.push(await hold(input))
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM lead_qualifications').first('n'),4)
  const {approval,path:approvalPath} = pending[3]
  assert.ok((await site.view(path(retained))).includes(approval.summary.target.id))
  const mismatch = await post(approvalPath+'/approve',{
    revision:approval.revision,summary_sha256:pending[0].approval.summary_sha256,
  },{cookie})
  assert.equal(mismatch.status,409)
  assert.equal(await save(await fields(corrected),'unknown'),303)
  assert.equal(await save(await fields(corrected),'qualified'),303)
  assert.equal(await checks(site).change('erase',{releaseId:page.id,id:erased.id}),303)
  await db.prepare("UPDATE lead_receipts SET captured_at='2001-01-01' WHERE id=?").bind(expired.id).run()
  for (const held of pending.slice(0,3)) {
    const result = await held.decide()
    assert.equal(result.state,'refused')
    assert.equal(result.code,'revision_conflict')
  }
  assert.equal(await save(expiredForm,'ruled_out'),409)
  assert.equal((await pending[3].decide()).state,'executed')
  assert.deepEqual(await submit(args[3]),{status:'recorded',version:2})
  await submit(args[0],'revision_conflict')
  await adopt(autonomousPolicy())
  assert.deepEqual((await report(page.id)).releases,[{releaseId:page.id,total:4,qualified:1,ruledOut:1,unknown:2}])
  assert.equal((await read(await select(corrected))).version,3)
  assert.equal((await read(await select(retained))).decision,'ruled_out')
  for (const i of [1,2]) {
    assert.equal(await select(items[i]),null)
    await read({releaseId:page.id,assessmentRef:args[i].assessmentRef},'record_unavailable')
  }
  await site.view(path(retained)) // normal Requests cleanup
  for (const item of [erased,expired]) {
    const row = await db.prepare(`SELECT assessment_ref,email,(SELECT COUNT(*) FROM lead_qualifications WHERE lead_id=r.id) AS n
      FROM lead_receipts r WHERE r.id=?`).bind(item.id).first()
    assert.deepEqual(row,{assessment_ref:null,email:null,n:0})
  }
  // Base keeps operation receipts. These must carry no contact, receipt or processor identifiers.
  const audit = await db.prepare('SELECT row,evidence FROM agent_door_audit').all()
  const holds = await db.prepare('SELECT * FROM agent_door_approvals').all()
  const keys = await db.prepare('SELECT key FROM agent_door_calls').all()
  const visible = JSON.stringify([audit.results,holds.results,keys.results,await site.decisions(),await report(page.id)])
  assert.doesNotMatch(visible,/buyer@|private-marker|deliveryId|captured_at|"marketing":/)
  for (const item of items) assert.ok(!visible.includes(item.id))
  for (const row of deliveryIds) assert.ok(row.delivery_id && !visible.includes(row.delivery_id))
  assert.equal(posts.length,0)
})

test('sponsor loss, review, blocking, Pause, Business Stop and consent revocation at execution',async t=>{
  const site = await requestFixture(t)
  const {call,adopt,discovery,capture,database,request,cookie,origin,posts} = site
  const {prepare,submit,hold} = manager(site)
  const item = await capture()
  const args = await prepare(item,yes)
  const db = await database()
  const email = 'manager-sponsor@example.invalid'
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('second',?,'Sponsor','owner','active',1)`).bind(email).run()
  await db.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES(?,'second',1,'active','second-subject','admin')`).bind(email).run()
  const sponsor = {...grant,sub:'second-subject',email,act:{sub:'manager',name:'Manager'}}
  const held = policy()
  await adopt(held)
  const fresh = () => ({...args,idempotency_key:randomUUID()})
  const local = await hold(fresh())
  const pause = paused => site.post('/agents/api/pause',{paused},{cookie})
  assert.equal((await pause(true)).status,200)
  assert.deepEqual(await discovery(grant),[])
  await submit(fresh(),'agents_paused')
  assert.equal((await local.decide()).code,'approval_authority_lost')
  assert.equal((await pause(false)).status,200)
  const demoted = await hold(fresh(),sponsor)
  await db.prepare("UPDATE oa_operators SET role='admin' WHERE id='second'").run()
  assert.deepEqual(await discovery(sponsor),[])
  await call('lead.qualify',fresh(),'forbidden',sponsor)
  assert.equal((await demoted.decide()).state,'refused')
  await db.prepare("UPDATE oa_operators SET role='owner' WHERE id='second'").run()
  const rejected = await hold(args)
  assert.equal((await rejected.decide('reject')).state,'rejected')
  await submit(args,'approval_rejected')
  const paused = await hold(fresh())
  await adopt(held,{paused:true})
  assert.deepEqual(await discovery(grant),[])
  await submit(fresh(),'agents_paused')
  assert.equal((await paused.decide()).code,'approval_authority_lost')
  await adopt(held)
  const stopped = await hold(fresh())
  await site.stop()
  await submit(fresh(),401)
  const {revision,summary_sha256} = stopped.approval
  assert.equal((await site.post(stopped.path+'/approve',{revision,summary_sha256},{cookie})).status,403)
  await db.prepare('UPDATE bs_settings SET stopped=0').run()
  for (const action of ['reject','approve']) {
    const closed = await stopped.decide(action)
    assert.deepEqual([closed.state,closed.code],['refused','sponsor_unavailable'])
  }
  const revised = await hold(fresh())
  const blocked = autonomousPolicy()
  blocked.rules.push({id:'block',class:'sensitive',do:'blocked'})
  await adopt(blocked)
  await submit(fresh(),'policy_blocked')
  assert.equal((await revised.decide()).state,'refused')
  await adopt(held)
  const revoked = await hold(fresh(),{...sponsor,consent:'withdrawn'})
  await adopt(held,{revoked:{agents:[],consents:['withdrawn']}})
  const expired = await site.post(revoked.path+'/approve',{
    revision:revoked.approval.revision,summary_sha256:revoked.approval.summary_sha256,
  },{cookie})
  assert.equal(expired.status,200)
  const {approval:withdrawn} = await expired.json()
  assert.deepEqual([withdrawn.state,withdrawn.code,withdrawn.approvals],['refused','approval_authority_lost',[]])
  await call('lead.qualify',fresh(),401,{...sponsor,consent:'withdrawn'})
  await call('lead.qualify',fresh(),401,{...grant,iat:seconds()-400,exp:seconds()-1})
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM lead_qualifications').first('n'),0)
  const review = autonomousPolicy()
  review.reviewers=['sponsor']
  review.rules.push({id:'review',class:'sensitive',do:'review'})
  await adopt(review,{revoked:{agents:[],consents:['withdrawn']}})
  const approved = fresh()
  assert.deepEqual(await submit(approved),{status:'recorded',version:1})
  const {reviews} = await (await request(origin+'/agents/api/reviews',{headers:{cookie}})).json()
  assert.ok(reviews.some(row=>row.tool===names[1] && row.state==='open'))
  assert.ok(!JSON.stringify(reviews).includes(item.id))
  await adopt(review,{revoked:{agents:['writer'],consents:['withdrawn']}})
  await submit(approved,401)
  assert.equal(posts.length,0)
})
