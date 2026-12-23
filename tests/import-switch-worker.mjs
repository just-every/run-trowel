// Run after build. The owner of an installation connected to a Business decides whether agents may bring records in.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from './agent-signing.mjs'
import { step, worker } from './hosted-worker.mjs'

const stops = {scope:'trowel:lead:stops'}
const stop = email => ({source:'mailing-list',stops:[{email}]})
const old = slug => ({campaign:slug,kind:'source',source:{provider:'unbounce',
  pages:[{url:'https://go.site.test/'+slug,targetPath:'/p/'+slug,variant:'A'}]}})
const report = {source:'Search Console',coverage:'Synthetic report',capturedAt:'2026-01-03T12:00:00.000Z',
  start:'2026-01-01',end:'2026-01-02',rows:[{query:'trial',impressions:1,clicks:0}]}

test('the owner turns imports off and on: every step that brings records in follows, an undo and a stop never wait',async t=>{
  const {call,post,request,origin,cookie,claimed,adopt} = await worker(t)
  const page = async () => (await request(origin+'/agents',{headers:{cookie}})).text()
  const turn = async (choice,session=cookie) => (await post('/agents/api/imports/'+choice,{},{cookie:session})).status
  assert.match(await page(),/data-imports="open"/)
  const {planId} = await call('page.import_plan',old('first'))
  await call('page.import_apply',{campaign:'first',planId})
  const {planId:next} = await call('page.import_plan',old('second'))

  // A request that waits when the owner closes the switch brings nothing in.
  await adopt(heldPolicy())
  const waiting = await call('page.import_apply',{campaign:'second',planId:next},'approval_required')
  assert.equal(await turn('off'),200)
  assert.match(await page(),/data-imports="off"/)
  const path = '/agents/api/approvals/'+waiting
  const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
  const {approval} = await (await post(path+'/approve',{revision,summary_sha256},{cookie})).json()
  assert.deepEqual([approval.state,approval.code],['refused','imports_closed'])
  await adopt(autonomousPolicy())

  const imports = [['search.snapshot_import',step('search.snapshot_import')],['search.report_import',report],
    ['page.import_plan',old('third')],['page.import_apply',{campaign:'second',planId:next}]]
  for (const [name,args] of imports) assert.match(await call(name,args,'imports_closed'),/The owner turned imports off/,name)
  assert.equal((await call('workspace.read',{view:'imports'})).items.length,1)
  await call('page.import_apply',{campaign:'first',planId,undo:true})
  assert.equal((await call('workspace.read',{view:'imports'})).items.length,0)
  // Who asked another tool to stop is heard all the same.
  await call('lead.record_stop',stop('elsewhere@example.invalid'),undefined,stops)

  // Letting records in again is a decision, so it needs the owner in person.
  assert.equal(await turn('on',claimed),403)
  assert.equal(await turn('on'),200)
  for (const [name,args] of imports) await call(name,{...args,idempotency_key:randomUUID()})
})

test('a deployment that sets RER_IMPORT_DOOR=off takes no imports, and says who can change that',async t=>{
  const {call,request,origin,cookie} = await worker(t,undefined,undefined,{bindings:{RER_IMPORT_DOOR:'off'}})
  assert.match(await call('page.import_plan',old('first'),'imports_closed'),/RER_IMPORT_DOOR=off is set/)
  assert.match(await (await request(origin+'/agents',{headers:{cookie}})).text(),/data-imports="deployment"/)
  await call('lead.record_stop',stop('elsewhere@example.invalid'),undefined,stops)
})

test('without a Business there is no such switch, and nothing changes',async t=>{
  const {request,origin,cookie} = await worker(t,undefined,undefined,{localOwner:true,bindings:{RER_IMPORT_DOOR:'off'}})
  assert.doesNotMatch(await (await request(origin+'/agents',{headers:{cookie}})).text(),/Records coming in/)
})
