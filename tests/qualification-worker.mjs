// Run against dist with disposable migrated D1. Only the network is simulated.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { manager, no, clear } from './delegated-qualification.mjs'
import { autonomousPolicy } from './agent-signing.mjs'
import { assessment, checks, receiver, requestFixture, step } from './hosted-worker.mjs'

const scope = 'trowel:lead:quality'
const name = 'trowel.lead.qualification'
test('exact owner corrections, older pages, expiry and erasure preserve the intake denominator',async t=>{
  const site = await requestFixture(t)
  const {page,view,capture,database,origin,cookie,posts,read} = site
  const {fields,save,report,path} = assessment(site)
  const {change} = checks(site)
  const releaseId = page.id
  const counts = async (total,qualified,ruledOut,unknown) => {
    const result = await report(releaseId)
    assert.equal(result.criterion,'fit-v1')
    assert.deepEqual(result.releases,[{releaseId,total,qualified,ruledOut,unknown}])
  }
  await counts(0,0,0,0)
  const first = await capture(), second = await capture(), third = await capture()
  const initial = await fields(first)
  await counts(3,0,0,3)
  assert.equal(await save(initial,'qualified',{origin}),303)
  assert.equal(await save(initial,'qualified',{cookie,origin:'https://other.invalid'}),403)
  assert.equal(await save({...initial,criterion:'other'},'qualified'),400)
  assert.equal(await save({...initial,note:'private-marker'},'qualified'),400)
  assert.equal(await save(initial,'maybe'),400)
  assert.equal(await save({...initial,releaseId:randomUUID()},'qualified'),409)
  assert.equal(await save(initial,'qualified'),303)
  assert.equal(await save(initial,'qualified'),409)
  assert.equal(await save(await fields(second),'ruled_out'),303)
  await counts(3,1,1,1)
  assert.match(await view(path(first)),/3 inquiries.*1 qualified · 1 ruled out · 1 unknown/)
  const old = await fields(first)
  const race = await Promise.all(['ruled_out','unknown'].map(value=>save(old,value)))
  assert.deepEqual(race.slice().sort(),[303,409])
  const next = await fields(first)
  assert.equal(next.version,'2')
  if (race[0]===303) assert.equal(await save(next,'unknown'),303)
  assert.equal(await save(initial,'qualified'),409)
  await counts(3,0,1,2)
  assert.equal(await save(await fields(first),'qualified'),303)
  const expiring = await fields(first)
  const db = await database()
  const history = await db.prepare('SELECT version,criterion,decision FROM lead_qualifications WHERE lead_id=? ORDER BY version')
    .bind(first.id).all()
  const expected = ['qualified',...(race[0]===303?['ruled_out']:[]),'unknown','qualified']
  assert.deepEqual(history.results,expected.map((decision,index)=>({version:index+1,criterion:'fit-v1',decision})))
  await db.prepare("UPDATE lead_receipts SET captured_at='2001-01-01' WHERE id=?").bind(first.id).run()
  await counts(3,0,1,2)
  assert.equal(await save(expiring,'ruled_out'),409)
  const stale = await fields(second) // Owner inbox also performs physical expiry.
  assert.equal(await change('erase',{releaseId,id:second.id}),303)
  assert.equal(await save(stale,'qualified'),409)
  await counts(3,0,0,3)
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM lead_qualifications').first('n'),0)
  assert.equal((await read(third)).status,'captured')
  await db.prepare(`INSERT INTO lead_receipts(id,release_id,email,synthetic,captured_at)
    VALUES(?,?,?,1,?)`).bind('a'.repeat(64),releaseId,'test@example.invalid',new Date().toISOString()).run()
  assert.equal(await save({...initial,id:'a'.repeat(64)},'qualified'),409)
  await counts(3,0,0,3)
  // Populate more than a page on the same release, with a repeated contact.
  for(let i=0;i<51;i++) await capture()
  assert.ok((await view('/app/leads?release='+releaseId+'&page=2')).includes(third.id))
  assert.equal(await save(await fields(third),'qualified'),303)
  await counts(54,1,0,53)
  assert.equal(posts.length,0)
})

test('compare actual split variants independently of attribution and current publication',async t=>{
  const site = await requestFixture(t)
  const {call,capture,page,view,request,origin,posts} = site
  const {fields,save,report} = assessment(site)
  const old = await capture()
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const proposal = step('change.propose')
  const {revision} = await call('change.propose',{...proposal,observationId,requestReceiver:receiver,
    previous:page.revision,copy:{...proposal.copy,indexed:false}})
  const other = await call('release.publish',{revisionId:revision.id,expected:page.id,operation:revision.id})
  assert.equal((await call('release.verify',{releaseId:other.id})).outcome,'verified')
  const {id,expected} = await call('experiment.prepare',{...step('experiment.prepare'),id:'compare',url:page.url,
    goal:proposal.brief.goal,metric:'leads',controlReleaseId:page.id,treatmentReleaseId:other.id})
  const {id:start} = await call('experiment.start',{id,expected})
  const submit = (url,data) => request(url,{method:'POST',headers:{origin},body:new URLSearchParams(data)})
  const variants = new Map()
  for(let n=0;n<64 && variants.size<2;n++){
    const shown = await submit(page.url,{start,consent:'granted',assignmentId:randomUUID(),visitId:randomUUID()})
    assert.equal(shown.status,200)
    const [,path,body] = (await shown.text()).match(/<form method="post" action="(\/lead\/[^"]+)">([\s\S]*?)<\/form>/)
    const data = Object.fromEntries([...body.matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g)].map(m=>[m[1],m[2]]))
    variants.set(data.release,{path,data})
  }
  assert.equal(variants.size,2)
  for(const {path,data} of variants.values()){
    const send = () => submit(origin+path,{...data,consent:'on',email:'buyer@example.invalid'})
    assert.equal((await send()).status,200)
    assert.equal((await send()).status,200)
  }
  const {report:before} = await call('experiment.results',{id})
  assert.equal(before.acceptedInquiries,2)
  const a = before.control.releaseId, b = before.treatment.releaseId
  const {items:[item]} = await call('lead.requests',{releaseId:b})
  assert.equal(await save(await fields(old),'qualified'),303)
  assert.equal(await save(await fields({releaseId:b,id:item.id}),'ruled_out'),303)
  assert.equal(await save({...await fields(old),releaseId:b},'ruled_out'),409)
  const comparison = await report(a,b)
  assert.deepEqual(comparison.releases,[
    {releaseId:a,total:2,qualified:1,ruledOut:0,unknown:1},
    {releaseId:b,total:1,qualified:0,ruledOut:1,unknown:0},
  ])
  const html = await view('/app?revision='+page.revision+'&tab=results')
  assert.ok(html.includes('Release qualification · fit-v1') && html.includes('1 qualified · 0 ruled out · 1 unknown'))
  const {report:after} = await call('experiment.results',{id})
  assert.deepEqual(after,before)
  const {publishedReleaseId} = await call('experiment.finish',{id,expected,releaseId:a})
  assert.deepEqual(await report(a,b),comparison)
  const {prepare,submit:qualify} = manager(site)
  await qualify(await prepare(old,no))
  await qualify(await prepare({releaseId:b,id:item.id},clear))
  assert.deepEqual((await report(a,b)).releases,[
    {releaseId:a,total:2,qualified:0,ruledOut:1,unknown:1},
    {releaseId:b,total:1,qualified:0,ruledOut:0,unknown:1},
  ])
  assert.deepEqual((await call('experiment.results',{id})).report,before)
  assert.equal((await report(publishedReleaseId)).releases[0].total,0)
  assert.equal(posts.length,0)
})

test('separate owner-sponsored read, fresh approval results, policy, Stop and revoked consent',async t=>{
  const site = await requestFixture(t)
  const {adopt,call,capture,connect,discovery,database,request,post,origin,cookie} = site
  const {fields,save} = assessment(site)
  const item = await capture()
  const args = {releaseId:item.releaseId}
  const db = await database()
  const read = failure => call('lead.qualification',args,failure,{scope})
  for(const old of ['*','trowel:*','trowel:lead:*','trowel:lead:read trowel:lead:manage trowel:lead:confirm trowel:experiment:read']){
    assert.ok(!(await discovery({scope:old})).some(tool=>tool.name===name))
    await call('lead.qualification',args,403,{scope:old})
  }
  assert.deepEqual((await discovery({scope})).map(tool=>tool.name),[name])
  await call('lead.requests',args,403,{scope})
  await call('lead.qualification',{releaseId:'private-marker'},'invalid_arguments',{scope})
  await call('lead.qualification',{...args,compareReleaseId:randomUUID()},'record_unavailable',{scope})
  await call('lead.qualification',{...args,compareReleaseId:item.releaseId},'invalid_arguments',{scope})
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('editor','editor@example.invalid','Editor','admin','active',1)`).run()
  await db.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES('editor@example.invalid','editor',1,'active','editor-subject','admin')`).run()
  const editor = {scope,sub:'editor-subject',email:'editor@example.invalid',act:{sub:'editor-agent',name:'Editor agent'}}
  assert.deepEqual(await discovery(editor),[])
  await call('lead.qualification',args,'forbidden',editor)
  const rpc = await connect({scope})
  const params = {name,arguments:args}
  const denied = await rpc('tools/call',{name:'trowel.lead.qualify',arguments:args})
  assert.equal(denied.status,403)
  assert.equal((await denied.json()).error.data.scope,'trowel:lead:qualify')
  const attempt = await call('lead.qualification',{...args,decision:'qualified',notes:'private-marker'},undefined,{scope})
  assert.equal(attempt.releases[0].unknown,1)
  assert.equal(await save(await fields(item),'qualified'),303)
  assert.doesNotMatch(JSON.stringify(await site.read(item)),/qualified|decision|criterion/)
  const held = autonomousPolicy()
  held.rules.push({id:'hold',class:'sensitive',do:'approval',approver:['sponsor'],wait:'PT1H'})
  await adopt(held)
  const {result:pending} = await (await rpc('tools/call',params)).json()
  const meta = pending._meta
  const approval = meta['com.runeditrun/approval'] ?? meta['com.runeditrun/error']?.approval
  const path = '/agents/api/approvals/'+approval.id
  const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
  assert.equal((await post(path+'/approve',{revision,summary_sha256},{cookie})).status,200)
  const collect = async () => (await (await rpc('tools/call',{...params,requestState:pending.requestState})).json()).result
  assert.equal((await collect()).structuredContent.releases[0].qualified,1)
  assert.equal(await checks(site).change('erase',{...args,id:item.id}),303)
  const refreshed = await collect()
  assert.equal(refreshed.structuredContent.releases[0].unknown,1)
  const blocked = autonomousPolicy()
  blocked.rules.push({id:'deny',class:'sensitive',do:'blocked'})
  await adopt(blocked)
  const refused = await collect()
  assert.equal(refused._meta['com.runeditrun/error'].code,'approval_authority_lost')
  assert.equal(refused._meta['com.runeditrun/receipt'],undefined)
  assert.equal(refused.structuredContent,undefined)
  await read('policy_blocked')
  await adopt(autonomousPolicy(),{paused:true})
  await read('agents_paused')
  await adopt(autonomousPolicy())
  await site.stop()
  await read(401)
  await db.prepare('UPDATE bs_settings SET stopped=0').run()
  const audit = await db.prepare("SELECT row,evidence FROM agent_door_audit WHERE json_extract(row,'$.tool')=?").bind(name).all()
  assert.ok(audit.results.length>0)
  const visible = JSON.stringify([audit.results,refreshed,pending,await site.decisions()])
  assert.ok(!visible.includes(item.id))
  assert.doesNotMatch(visible,/buyer@example|private-marker|deliveryId|recorded_at/)
  await adopt(autonomousPolicy(),{revoked:{agents:[],consents:['trial']}})
  assert.equal((await rpc('tools/list')).status,401)
  assert.equal((await rpc('tools/call',params)).status,401)
})
