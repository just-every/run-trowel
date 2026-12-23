// TROWEL_V039_DIST is the untouched build from 894ed19ae54a4d58b791fad94a9821d00d7819e1.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from './agent-signing.mjs'
import { worker } from './hosted-worker.mjs'
import { ownAgents } from './own-agents.mjs'

async function builds(t) {
  const old = process.env.TROWEL_V039_DIST
  assert.ok(old)
  const dir = await mkdtemp('.own-keys-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(old+'/server/assets',dir+'/server/assets',{recursive:true})
  await cp('dist',dir,{recursive:true})
  const swap = async ({rebind,request,origin},build) => {
    await cp(build,dir,{recursive:true})
    await rebind([])
    assert.equal((await request(origin+'/health')).status,200)
  }
  return {old,swap,wrangler:dir+'/server/wrangler.json'}
}

test('work begun on v0.1.39 goes on after the update, beside a Business and the owner’s own key, and on the way back',async t=>{
  const {old,swap,wrangler} = await builds(t)
  const site = await worker(t,undefined,undefined,{wrangler})
  const {adopt,call,claimed,cookie,database,discovery,origin,post,request} = site
  const approvals = '/agents/api/approvals/'
  const decide = async (id,sent) => {
    const {approval} = await (await request(origin+approvals+id,{headers:{cookie:sent}})).json()
    const response = await post(approvals+id+'/approve',{revision:approval.revision,summary_sha256:approval.summary_sha256},{cookie:sent})
    return {status:response.status,...await response.json()}
  }
  const draft = title => call('change.save_draft',{previous:null,draft:{title,body:'Synthetic'}},'approval_required')
  const people = async () => (await (await database()).prepare('SELECT id,email,role,status,version FROM oa_operators ORDER BY id').all()).results

  await swap(site,old)
  await (await database()).prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('editor','editor@example.invalid','Site editor','admin','active',1)`).run()
  await adopt(heldPolicy())
  const before = await people(), waiting = await draft('Before'), left = await draft('Left')

  await swap(site,'dist')
  assert.deepEqual(await people(),before)
  // A session from the installation claim reads and stops, and no longer decides. Opening from the Business does.
  const refused = await decide(waiting,claimed)
  assert.deepEqual([refused.status,refused.code],[403,'person_proof_required'])
  assert.equal((await post('/agents/api/keys',{name:'Terminal',access:'look',days:7},{cookie:claimed})).status,403)
  assert.equal((await decide(waiting,cookie)).approval.state,'executed')
  assert.ok((await discovery()).length)
  await adopt(autonomousPolicy())
  const own = ownAgents(site), {key} = await own.make('Reader','look'), reader = own.connect(key.token)
  assert.ok((await reader.call('workspace.version')).result.version)
  assert.ok((await call('workspace.version',{})).version)

  await swap(site,old)
  // The earlier version knows no such key and refuses it. Business access and people stay.
  assert.equal((await reader.call('workspace.version')).status,401)
  assert.ok((await call('workspace.version',{})).version)
  assert.deepEqual(await people(),before)

  await swap(site,'dist')
  assert.ok((await reader.call('workspace.version')).result.version)
  await adopt(heldPolicy())
  assert.equal((await decide(left,cookie)).approval.state,'executed')
  await own.stop(key.agent)
  assert.equal((await reader.call('workspace.version')).status,401)
})

test('a copy without a Business keeps its signed-in owner through the update, who can then make a key',async t=>{
  const {old,swap,wrangler} = await builds(t)
  const site = await worker(t,undefined,undefined,{wrangler,localOwner:true})
  const own = ownAgents(site)
  await swap(site,old)
  assert.equal((await own.view('/agents')).status,200)
  assert.equal((await own.view('/agents/keys')).status,404)
  await swap(site,'dist')
  const {key} = await own.make('Reader','look')
  assert.ok((await own.connect(key.token).call('workspace.version')).result.version)
})
