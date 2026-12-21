// TROWEL_V028_DIST is the untouched build at 1fb909b7459f940caf68aa3659d3ded00a354489.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy, seconds } from './agent-signing.mjs'
import { worker } from './hosted-worker.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

test('isolated .28 health probe retains a paused store and matched return',async t=>{
  const old = process.env.TROWEL_V028_DIST
  assert.ok(old)
  const dir = await mkdtemp('.read-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(old+'/server/assets',dir+'/server/assets',{recursive:true})
  await cp('dist',dir,{recursive:true})
  const site = await worker(t,undefined,undefined,{wrangler:dir+'/server/wrangler.json',fixturePreparation:true})
  const {adopt,call,request,origin,database} = site
  const draft = {title:'Retained draft',body:'Local only'}
  const args = {previous:null,draft,idempotency_key:randomUUID()}
  const write = async () => (await (await site.rpc('tools/call',{
    name:'trowel.change.save_draft',arguments:args,
  },{scope:'trowel:change:write'})).json()).result
  const policy = autonomousPolicy()
  policy.rules.push({id:'draft',class:'standard',do:'approval',approver:['sponsor'],wait:'PT1H'})
  await adopt(policy)
  const pending = await write()
  const approvalId = pending._meta['com.runeditrun/error'].approval.id
  const path = '/agents/api/approvals/'+approvalId
  const headers = {cookie:site.cookie}
  const {approval:{revision,summary_sha256,decision_id}} = await (await request(origin+path,{headers})).json()
  const approved = await site.post(path+'/approve',{revision,summary_sha256},headers)
  assert.equal((await approved.json()).approval.state,'executed')
  const original = await write()
  const {id:draftId} = original.structuredContent
  const retired = {scope:'trowel:page:read',jti:randomUUID(),exp:seconds()+240}
  const read = (auth,problem) => call('page.read_draft',{draftId},problem,auth)
  assert.deepEqual((await read(retired)).draft,draft)
  await site.retire(retired)
  const exclusions = {agents:[],consents:['withdrawn']}
  await adopt(policy,{paused:true,revoked:exclusions,revision})
  const current = {scope:retired.scope,consent:randomUUID()}
  await read(current,'agents_paused')
  async function snapshot() {
    const db = await database()
    const ledger = await db.prepare('SELECT name,sha256,state FROM _rer_deploy_migrations ORDER BY rowid').all()
    assert.deepEqual(ledger.results,spec.migrations.map(({name,sha256})=>({name,sha256,state:'applied'})))
    const tables = ['bs_settings','agent_door_state','agent_door_access_revocations','agent_door_calls',
      'agent_door_approvals','agent_door_usage','agent_door_audit','agent_door_events','tw_editorial_drafts']
    return JSON.stringify(await Promise.all(tables.map(async name =>
      (await db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()).results)))
  }
  const before = await snapshot()
  for (const build of [old,'dist']) {
    await cp(build,dir,{recursive:true})
    await site.rebind([])
    const health = await request(origin+'/health')
    assert.equal(health.status,200)
    await health.body.cancel()
    assert.ok(await snapshot()===before,'retained store changed')
  }
  await read(current,'agents_paused')
  await site.settingsRevision(2)
  await adopt(policy,{revoked:exclusions,revision})
  await read(retired,401)
  await read({...current,consent:'withdrawn'},401)
  assert.deepEqual((await read(current)).draft,draft)
  const collected = await write()
  assert.deepEqual(collected.structuredContent,original.structuredContent)
  const receipt = 'com.runeditrun/receipt'
  assert.ok(original._meta[receipt]?.id)
  assert.equal(original._meta[receipt].decision_id,decision_id)
  assert.equal(original._meta[receipt].approval_id,approvalId)
  assert.deepEqual(collected._meta[receipt],original._meta[receipt])
  const db = await database()
  assert.equal(await db.prepare('SELECT count(*) AS n FROM tw_editorial_drafts').first('n'),1)
  assert.equal(await db.prepare(`SELECT count(*) AS n FROM agent_door_usage u JOIN agent_door_audit a
    ON a.id=u.decision_id WHERE json_extract(a.row,'$.tool')='trowel.change.save_draft'`).first('n'),1)
})
