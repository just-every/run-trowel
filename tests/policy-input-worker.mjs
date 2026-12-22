// Run after build against disposable local and paired installations.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { chromium } from '@playwright/test'
import { autonomousPolicy, seconds } from './agent-signing.mjs'
import { worker } from './hosted-worker.mjs'

const endpoint = '/agents/api/policy'
const receipt = 'Rer-Adopted-Policy-Sha256'
const sha = text => createHash('sha256').update(text).digest('hex')
const setup = (t,localOwner) => worker(t,undefined,undefined,{localOwner,fixturePreparation:true,checkPairing:!localOwner})
const raw = source => '{"document":'+source+'}'
const invalid = ['1e-400','1.0000000000000000001','8589934591.9999999','17,"\\u0061mount":25']
function limit(field,value) {
  const document = autonomousPolicy()
  document.rules.push({id:'payment',class:'money',seed:'trowel',do:'blocked',[field]:{amount:0,currency:'USD'}})
  return JSON.stringify(document,null,2).replace('"amount": 0','"amount": '+value)
}

async function snapshot(site) {
  const db = await site.database()
  const tables = ['_rer_deploy_migrations','bs_settings','agent_door_reviews','agent_door_state','agent_door_events','agent_door_access_revocations',
    'agent_door_calls','agent_door_approvals','agent_door_usage','agent_door_audit','tw_editorial_drafts']
  return sha(JSON.stringify(await Promise.all(tables.map(async table =>
    (await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results))))
}

async function rejected(response,field) {
  assert.equal(response.status,400)
  assert.equal(response.headers.get(receipt),null)
  const problem = await response.json()
  assert.equal(problem.code,'policy_document_invalid')
  assert.equal(problem.path,'$.rules[1].'+field+'.amount')
}

for (const local of [true,false]) test((local?'owner PUT':'signed POST')+' preserves exact limits and prior receipts',async t=>{
  const site = await setup(t,local)
  const {origin,cookie,request} = site
  const headers = {origin,cookie,'content-type':'application/json'}
  const read = async () => (await request(origin+endpoint,{headers})).json()
  if (!local) {
    await site.call('change.save_draft',{previous:null,draft:{title:'Trial',body:'Private trial'}})
    assert.equal((await request(origin+endpoint,{headers,method:'PUT',body:raw(limit('max','25'))})).status,409)
  }
  let revision = 1
  async function submit(source,accept) {
    if (local) return request(origin+endpoint,{headers,method:'PUT',body:raw(source)})
    const policy = await site.signedSource(source,++revision)
    const response = await site.post('/api/rer/agent-policy',{policy})
    if (accept) {
      assert.equal(response.status,200)
      assert.equal(response.headers.get(receipt),sha(policy))
      const db = await site.database()
      const head = JSON.parse(await db.prepare('SELECT envelope FROM agent_door_state WHERE id=1').first('envelope'))
      assert.equal(head.receipt_sha256,sha(policy))
      assert.equal(head.revision,revision)
      assert.deepEqual(head.document,JSON.parse(source))
    }
    return response
  }
  for (const field of ['max','max_per_day']) {
    for (const value of ['250e-1','25','0','1','8589934592']) {
      const source = limit(field,value)
      const response = await submit(source,true)
      assert.equal(response.status,200)
      const saved = await response.json()
      if (local) {
        const current = await read()
        assert.deepEqual(current.document,JSON.parse(source))
        assert.equal(saved.revision,current.revision)
        if (value==='25') assert.equal(saved.revision,revision)
        revision = saved.revision
      } else assert.deepEqual(saved.adopted,{seq:revision,revision})
    }
    const before = await snapshot(site)
    for (const value of invalid) {
      await rejected(await submit(limit(field,value),false),field)
      assert.equal(await snapshot(site),before)
    }
  }
})

test('built editor sends original JSON bytes to the local Worker',async t=>{
  const site = await setup(t,true)
  const {origin,request,cookie} = site
  const initial = await request(origin+endpoint,{method:'PUT',headers:{origin,cookie,'content-type':'application/json'},
    body:raw(limit('max','1'))})
  assert.equal(initial.status,200)
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  t.after(()=>browser.close())
  const page = await browser.newPage()
  // Bridge Chromium to the in-process workerd service, including its CSP.
  await page.route('**/*',async route=>{
    const req = route.request()
    if (new URL(req.url()).origin!==origin) return route.abort()
    const response = await request(req.url(),{method:req.method(),headers:{...req.headers(),cookie},body:req.postDataBuffer()})
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())})
  })
  assert.equal((await page.goto(origin+'/agents')).status(),200)
  await page.locator('[data-policy-editor] summary').click()
  const before = await snapshot(site)
  for (const value of [...invalid,'250e-1']) {
    const source = limit('max_per_day',value)
    await page.locator('#policy-document').fill(source)
    const reload = value==='250e-1' && page.waitForEvent('load')
    const answer = page.waitForResponse(origin+endpoint)
    await page.getByRole('button',{name:'Save policy document'}).click()
    const response = await answer
    assert.equal(response.request().method(),'PUT')
    assert.deepEqual(response.request().postDataBuffer(),Buffer.from(raw(source)))
    if (value==='250e-1') {
      assert.equal(response.status(),200)
      await reload
      const saved = await (await request(origin+endpoint,{headers:{cookie}})).json()
      assert.deepEqual(saved.document,JSON.parse(source))
    } else {
      assert.equal(response.status(),400)
      assert.equal(await snapshot(site),before)
    }
  }
})

// Keep the parent externally isolated. Only the health probe goes to it.
test('paused policy, consent withdrawal and completed work survive isolated parent and return',async t=>{
  const old = process.env.TROWEL_POLICY_PARENT_DIST
  assert.ok(old,'Set TROWEL_POLICY_PARENT_DIST to the saved 0e28f45 build')
  const dir = await mkdtemp('.policy-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  // The host enumerates modules once. Register both sets of hashed chunks at boot.
  await cp(old+'/server/assets',dir+'/server/assets',{recursive:true})
  await cp('dist',dir,{recursive:true})
  const site = await worker(t,undefined,undefined,{wrangler:dir+'/server/wrangler.json',fixturePreparation:true})
  const draft = {title:'Retained',body:'Private evidence'}
  const {id:draftId} = await site.call('change.save_draft',{draft,previous:null})
  const retired = {scope:'trowel:page:read',jti:randomUUID(),exp:seconds()+240}
  const read = (auth,code) => site.call('page.read_draft',{draftId},code,auth)
  assert.deepEqual((await read(retired)).draft,draft)
  await site.retire(retired)
  const revoked = {agents:[],consents:['withdrawn']}
  const policy = await site.signedSource(limit('max','250e-1'),2,{paused:true,revoked})
  const adopted = await site.post('/api/rer/agent-policy',{policy})
  assert.equal(adopted.status,200)
  assert.equal(adopted.headers.get(receipt),sha(policy))
  const current = {scope:retired.scope}
  await read(current,'agents_paused')
  const before = await snapshot(site)
  for (const build of [old,'dist']) {
    await cp(build,dir,{recursive:true})
    await site.rebind([])
    const health = await site.request(site.origin+'/health')
    assert.equal(health.status,200)
    await health.body.cancel()
    assert.equal(await snapshot(site),before)
  }
  const invalidPolicy = await site.signedSource(limit('max','1e-400'),3,{paused:true,revoked})
  await rejected(await site.post('/api/rer/agent-policy',{policy:invalidPolicy}),'max')
  assert.equal(await snapshot(site),before)
  await read(current,'agents_paused')
  await read(retired,401)
  await read({...current,consent:'withdrawn'},401)
})
