// Run with TROWEL_V023_DIST from 71157a3cb93555d917c7a95e88dbdca8c159e952.
// The old Worker receives only a health probe, even with Business stopped.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from './agent-signing.mjs'
import { fixture } from './reply-fixture.mjs'
import { randomUUID } from 'node:crypto'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

test('isolated .23 return keeps the migrated store and never reopens an approval',async t=>{
  const old = process.env.TROWEL_V023_DIST
  assert.ok(old)
  const dir = await mkdtemp('.door-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(old+'/server/assets',dir+'/server/assets',{recursive:true})
  await cp('dist',dir,{recursive:true})
  const site = await fixture(t,dir+'/server/wrangler.json')
  const {call,adopt,request,origin,post,cookie,database,rebind} = site
  const {item,selection} = await site.qualified()
  await site.suppress(item)
  const retired = {jti:randomUUID(),exp:Math.floor(Date.now()/1000)+240}
  await site.discovery(retired)
  await site.retire(retired)
  await adopt(heldPolicy())
  await call('workspace.version',{})
  const draft = title=>call('change.save_draft',{previous:null,draft:{title,body:'Synthetic'}},'approval_required')
  const approved = await draft('Original')
  const pending = await draft('Held')
  const path = id=>'/agents/api/approvals/'+id
  const decide = async id=>{
    const {approval:{revision,summary_sha256}} = await (await request(origin+path(id),{headers:{cookie}})).json()
    return (await (await post(path(id)+'/approve',{revision,summary_sha256},{cookie})).json()).approval
  }
  assert.equal((await decide(approved)).state,'executed')
  await site.stop()
  async function snapshot() {
    const db = await database()
    const ledger = await db.prepare('SELECT name,sha256,state FROM _rer_deploy_migrations ORDER BY rowid').all()
    assert.deepEqual(ledger.results,spec.migrations.map(({name,sha256})=>({name,sha256,state:'applied'})))
    const tables = ['agent_door_calls','agent_door_approvals','agent_door_reviews','agent_door_usage',
      'agent_door_access_revocations','agent_door_audit','agent_door_events','lead_replies','lead_reply_suppressions','tw_editorial_drafts']
    return Promise.all(tables.map(async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results))
  }
  const before = await snapshot()
  for (const build of [old,'dist']) {
    await cp(build,dir,{recursive:true})
    await rebind([])
    assert.equal((await request(origin+'/health')).status,200)
    assert.ok(JSON.stringify(await snapshot())===JSON.stringify(before),'retained data changed')
  }
  const db = await database()
  await db.prepare('UPDATE bs_settings SET stopped=0').run()
  await call('workspace.version',{},401,retired)
  await adopt(autonomousPolicy())
  assert.equal((await site.status(selection)).eligibility,'suppressed')
  assert.equal(site.messages.length,0)
  assert.equal((await decide(pending)).code,'sponsor_unavailable')
  assert.equal((await decide(approved)).state,'executed')
  assert.deepEqual((await db.prepare('SELECT title FROM tw_editorial_drafts').all()).results,[{title:'Original'}])
})
