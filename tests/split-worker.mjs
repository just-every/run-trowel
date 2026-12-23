import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { autonomousPolicy } from './agent-signing.mjs'
import { assessment, checks, requestFixture } from './hosted-worker.mjs'
import { manager, no, yes } from './delegated-qualification.mjs'
import { both, name, split } from './split-fixture.mjs'

test('a publication approved before a split began cannot end it, and a later one says that it will',async t=>{
  const site = await requestFixture(t)
  const {call,adopt,request,origin,cookie,post,page} = site
  const {id,start,other} = await split(site)
  const held = autonomousPolicy()
  held.rules.push({id:'live',class:'live',do:'approval',approver:['sponsor'],wait:'PT1H'})
  const ask = async operation => {
    await adopt(held)
    const path = '/agents/api/approvals/'+await call('release.publish',{revisionId:page.revision,expected:other.id,operation},'approval_required')
    await adopt(autonomousPolicy())
    const {approval} = await (await request(origin+path,{headers:{cookie}})).json()
    return {items:approval.summary.items,approve:async () => {
      const {revision,summary_sha256} = approval
      return (await (await post(path+'/approve',{revision,summary_sha256},{cookie})).json()).approval
    }}
  }
  const line = 'Ends the running experiment '+id
  const early = await ask('early')
  assert.ok(!early.items.includes(line))
  await start()
  assert.equal((await early.approve()).code,'approval_evidence_changed')
  assert.equal((await call('experiment.results',{id})).experiment.finished,null)
  const late = await ask('late')
  assert.ok(late.items.includes(line))
  assert.equal((await late.approve()).state,'executed')
  assert.equal((await call('experiment.results',{id})).experiment.finished.superseded,true)
})

test('one split only, current corrections, unmeasured intake, withdrawal and expiry',async t=>{
  const site = await requestFixture(t)
  const {call,page,posts,database} = site
  const {fields,save,report} = assessment(site)
  const off = await site.capture()
  assert.equal(await save(await fields(off),'qualified'),303)
  const {id,start,read,finish,other} = await split(site)
  assert.equal((await read()).status,'not_started')
  assert.equal((await read()).report,null)
  const capture = await start()
  assert.equal((await read()).report.control.total,0)
  const a = await capture(), b = await capture(other.id)
  assert.equal(await save(await fields(b),'ruled_out'),303)
  const check = async (accepted,unattributed) => {
    const {report:counts,criterion,asOf} = await read()
    assert.equal(criterion,'fit-v1')
    assert.ok(Date.parse(asOf))
    const native = (await call('experiment.results',{id})).report
    for (const row of [counts,native]) {
      assert.deepEqual([row.acceptedInquiries,row.unattributedInquiries],[accepted,unattributed])
    }
    for (const arm of ['control','treatment']) {
      const row = counts[arm]
      assert.equal(row.total,native[arm].completions)
      assert.equal(row.total,row.qualified+row.ruledOut+row.unknown)
      assert.ok(row.unavailable<=row.unknown)
    }
    const text = JSON.stringify(counts)
    for(const item of [off,a,b]) assert.ok(!text.includes(item.id))
    assert.doesNotMatch(text,/buyer|@|assessmentRef|delivery|company_record|requester_reply|hypothesis|[a-f0-9]{64}/)
    return counts
  }
  const before = await check(2,0)
  assert.equal(before.offerText,'different')
  assert.doesNotMatch(JSON.stringify(before),/new teams/)
  const html = await site.view('/app?revision='+page.revision+'&tab=results')
  assert.match(html,/Mature assignments through[\s\S]*Attributed submissions across all windows/)
  assert.match(html,/Split qualification · fit-v1[\s\S]*Release qualification · fit-v1/)
  assert.deepEqual(before.control,{releaseId:page.id,total:1,qualified:0,ruledOut:0,unknown:1,unavailable:0})
  assert.deepEqual(before.treatment,{releaseId:other.id,total:1,qualified:0,ruledOut:1,unknown:0,unavailable:0})
  assert.equal((await report(page.id)).releases[0].qualified,1)
  const privateForm = await capture(page.id,{DNT:'1'})
  assert.equal(await save(await fields(privateForm),'qualified'),303)
  assert.deepEqual((await check(3,1)).control,before.control)
  const {publishedReleaseId} = await finish()
  const {submit,prepare} = manager(site)
  await submit(await prepare(b,yes))
  await submit(await prepare(a,no))
  const closed = await check(3,1)
  assert.ok(closed.finishedAt)
  assert.equal(closed.treatment.qualified,1)
  assert.equal(closed.control.ruledOut,1)
  await b.withdraw()
  assert.equal((await check(3,1)).treatment.unavailable,1)
  assert.equal((await report(other.id)).releases[0].qualified,1)
  const db = await database()
  await db.prepare("UPDATE lead_receipts SET captured_at='2001-01-01' WHERE id=?").bind(a.id).run()
  assert.equal((await check(3,1)).control.unavailable,1)
  // Reuse the treatment release in a second test. Its new attributed
  // submission belongs to that experiment alone.
  assert.equal((await call('release.verify',{releaseId:publishedReleaseId})).outcome,'verified')
  const {experiment:{config}} = await call('experiment.results',{id})
  const {measurement,...plan} = config
  const next = await call('experiment.prepare',{...plan,...measurement,id:'later',controlReleaseId:publishedReleaseId})
  const later = await start(next)
  assert.equal((await call('experiment.qualification',{id:next.id},undefined,both)).report.treatment.total,0)
  const second = await later(other.id)
  await submit(await prepare(second,no))
  assert.equal((await call('experiment.qualification',{id:next.id},undefined,both)).report.treatment.ruledOut,1)
  assert.equal((await check(3,1)).treatment.unavailable,1)
  assert.equal(posts.length,0)
})

test('dual access on discovery, direct calls and fresh held reads',async t=>{
  const site = await requestFixture(t)
  const {call,connect,discovery,request,post,origin,cookie,adopt,database} = site
  const {id,start} = await split(site,1)
  const item = await (await start())()
  const args = {id}
  const visible = async grant => (await discovery(grant)).some(tool=>tool.name===name)
  for(const scope of ['*','trowel:*','trowel:lead:*','trowel:experiment:read trowel:lead:qualify trowel:lead:read trowel:lead:manage','trowel:lead:quality']){
    assert.equal(await visible({scope}),false)
    await call('experiment.qualification',args,scope==='trowel:lead:quality'?'insufficient_scope':403,{scope})
  }
  assert.ok(await visible(both))
  await call('lead.requests',{},403,both)
  await call('lead.qualify',{},403,both)
  await call('experiment.qualification',{id,notes:'private-marker'},'invalid_arguments',both)
  await call('experiment.qualification',{id:'missing'},'record_unavailable',both)
  const db = await database()
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('editor','editor@example.invalid','Editor','admin','active',1)`).run()
  await db.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES('editor@example.invalid','editor',1,'active','editor-subject','admin')`).run()
  const editor = {...both,sub:'editor-subject',email:'editor@example.invalid',act:{sub:'editor-agent',name:'Editor agent'}}
  assert.equal(await visible(editor),false)
  await call('experiment.qualification',args,'forbidden',editor)
  const held = autonomousPolicy()
  held.rules.push({id:'hold',class:'sensitive',do:'approval',approver:['sponsor'],wait:'PT1H'})
  await adopt(held)
  const rpc = await connect(both)
  const params = {name,arguments:args}
  const {result:pending} = await (await rpc('tools/call',params)).json()
  assert.equal(pending.structuredContent,undefined)
  const meta = pending._meta
  const approval = meta['com.runeditrun/approval'] ?? meta['com.runeditrun/error']?.approval
  const path = '/agents/api/approvals/'+approval.id
  const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
  assert.equal((await post(path+'/approve',{revision,summary_sha256},{cookie})).status,200)
  const collect = async (client=rpc) => (await (await client('tools/call',{...params,requestState:pending.requestState})).json()).result
  const {fields,save} = assessment(site)
  assert.equal(await save(await fields(item),'qualified'),303)
  await wait(1100)
  const collected = await collect()
  assert.equal(collected.structuredContent.report.control.qualified,1)
  assert.equal(collected.structuredContent.report.cohort.control.qualified,1)
  const receipt = collected._meta['com.runeditrun/receipt']
  assert.equal(receipt.approval_id,approval.id)
  assert.ok(!(await collect(await connect({scope:'trowel:experiment:read'})))?.structuredContent)
  assert.ok(!(await collect(await connect({scope:'trowel:lead:quality'})))?.structuredContent)
  assert.equal(await checks(site).change('erase',{id:item.id,releaseId:item.releaseId}),303)
  assert.equal((await collect()).structuredContent.report.control.unavailable,1)
  const refreshed = await collect()
  assert.deepEqual(refreshed._meta['com.runeditrun/receipt'],receipt)
  assert.equal(refreshed.structuredContent.report.cohort.control.qualified,0)
  assert.equal(refreshed.structuredContent.report.cohort.control.unresolvedUnavailable,1)
  const audit = await db.prepare("SELECT row,evidence FROM agent_door_audit WHERE json_extract(row,'$.tool')=?").bind(name).all()
  assert.ok(audit.results.length)
  const text = JSON.stringify([audit.results,pending,await site.decisions()])
  assert.ok(!text.includes(item.id))
  assert.doesNotMatch(text,/buyer@example|private-marker|deliveryId|assessmentRef/)
  // Preserve the last owner. A role change also invalidates native sessions.
  await db.prepare("UPDATE oa_operators SET role='owner' WHERE id='editor'").run()
  await db.prepare("UPDATE oa_operators SET role='admin' WHERE email='owner@example.invalid'").run()
  assert.equal((await rpc('tools/list')).status,401)
  assert.equal((await rpc('tools/call',{...params,requestState:pending.requestState})).status,401)
  await db.prepare("UPDATE oa_operators SET role='owner' WHERE email='owner@example.invalid'").run()
  assert.equal((await collect()).structuredContent.report.control.unavailable,1)
  const blocked = autonomousPolicy()
  blocked.rules.push({id:'deny',class:'sensitive',do:'blocked'})
  await adopt(blocked)
  await site.call('experiment.qualification',args,'policy_blocked',both)
  const refused = await collect()
  assert.equal(refused._meta['com.runeditrun/error'].code,'policy_blocked')
  assert.equal(refused._meta['com.runeditrun/receipt'],undefined)
  assert.equal(refused.structuredContent,undefined)
  await adopt(autonomousPolicy(),{paused:true})
  assert.equal(await visible(both),false)
  assert.equal((await collect())._meta['com.runeditrun/error'].code,'agents_paused')
  await adopt(autonomousPolicy())
  await site.stop()
  assert.equal((await rpc('tools/call',params)).status,401)
  await db.prepare('UPDATE bs_settings SET stopped=0').run()
  await adopt(autonomousPolicy(),{revoked:{agents:[],consents:['trial']}})
  assert.equal((await rpc('tools/list')).status,401)
  assert.equal((await rpc('tools/call',params)).status,401)
})
