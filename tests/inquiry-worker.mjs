import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { checks } from './hosted-worker.mjs'
import { autonomousPolicy } from './agent-signing.mjs'
import { access, inquiries } from './inquiry-fixture.mjs'
import { split } from './split-fixture.mjs'

test('only the winning measured form counts, with no authority inferred from mail',async t=>{
  const site = await inquiries(t)
  const {form,submit,report,receipts,list,rebind,call,page,selection} = site
  const fields = await form()
  await submit({...fields,consent:''},{},400)
  await submit({...fields,release:randomUUID()},{},409)
  assert.equal((await list()).items.length,0)
  assert.equal(await report(),0)
  await Promise.all([submit(fields),submit(fields)])
  const [item] = (await list()).items
  assert.equal((await list()).items.length,1)
  const [id] = await receipts()
  assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.ok(![fields.request,page.id,item.id].includes(id))
  assert.equal(await report(),1)
  assert.ok(!JSON.stringify(await call('campaign.results',selection,undefined,access)).includes(id))
  const restore = await rebind(['MAIL_API_KEY','MAIL_RELAY_URL'])
  await submit(fields)
  const other = await form()
  await submit(other)
  await restore()
  await submit(other)
  const both = await receipts()
  assert.equal(new Set(both).size,2)
  assert.ok(both.includes(id))
  assert.equal(await checks(site).change('erase',{...selection,id:item.id}),303)
  await rebind([])
  await submit(fields)
  assert.deepEqual(await receipts(),both)
  assert.equal(await report(),2)
  const retired = await call('release.unpublish',{expected:page.id,operation:randomUUID()})
  await submit(fields,{},409)
  await call('release.rollback',{...selection,expected:retired.id,operation:randomUUID()})
  await submit(fields,{},409)
  assert.deepEqual(await receipts(),both)
})

test('refusal, prefetch and checks cannot be upgraded by a later submission',async t=>{
  const {form,submit,report,receipts,list} = await inquiries(t)
  const refusals = [{DNT:'1'},{'Sec-GPC':'1'},{DNT:'0, 1'},{'Sec-GPC':'1, 0'},
    {'Sec-Purpose':'Prefetch;prerender'},{'X-Trowel-Check':'verify'}]
  for (const headers of refusals) {
    const fields = await form()
    await submit(fields,headers)
    await submit({...fields,marketing:'on'})
  }
  assert.equal((await list()).items.length,refusals.length)
  assert.equal(await report(),0)
  assert.deepEqual(await receipts(),[])
})

test('aggregate reads keep their own scope, policy, audit and Business Stop',async t=>{
  const {call,selection,discovery,adopt,report,decisions,detach,rebind,submit,form,post,cookie} = await inquiries(t)
  const name = 'campaign.results'
  const tool = (await discovery(access)).find(tool=>tool.name==='trowel.'+name)
  assert.match(tool.description,/measured inquiries/)
  await call(name,selection,403,{scope:'trowel:lead:read'})
  await call(name,{releaseId:randomUUID()},'record_unavailable',access)
  await submit(await form())
  assert.equal(await report(),1)
  assert.ok((await decisions()).some(row=>row.tool===tool.name))
  const reviewed = autonomousPolicy()
  reviewed.reviewers = ['sponsor']
  reviewed.rules.push({id:'review-counts',class:'sensitive',do:'review'})
  await adopt(reviewed)
  assert.equal(await report(),1)
  assert.ok((await decisions()).some(row=>row.tool===tool.name && row.review?.state==='open'))
  await adopt(autonomousPolicy(),{paused:true})
  await call(name,selection,'agents_paused',access)
  await adopt(autonomousPolicy(),{revoked:{agents:[],consents:['former']}})
  await call(name,selection,401,{...access,consent:'former'})
  assert.equal(await report(),1)
  assert.equal((await post('/agents/api/agents/writer/revoke',{},{cookie})).status,200)
  await call(name,selection,401,access)
  const other = {...access,act:{sub:'another',name:'Analyst'}}
  await call(name,selection,undefined,other)
  await detach()
  await rebind([])
  await call(name,selection,401,other)
  await submit(await form())
})

test('split measurement requires an eligible assignment and keeps the local total after withdrawal',async t=>{
  const site = await inquiries(t)
  const {start} = await split(site)
  const capture = await start()
  await capture(site.page.id,{DNT:'1'})
  assert.deepEqual(await site.receipts(),[])
  const item = await capture()
  const recorded = await site.receipts()
  assert.equal(recorded.length,1)
  assert.equal(await site.report(),1)
  await item.withdraw()
  await item.retry()
  assert.deepEqual(await site.receipts(),recorded)
})
