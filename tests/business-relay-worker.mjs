// Run after build. The built Worker, its D1 and its schedule are real. Only the
// Business relay beyond the network edge is simulated.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { inquiries } from './inquiry-fixture.mjs'

const refusal = (status,body,headers) => () => Response.json(body ?? {},{status,headers})
const keys = relay => relay.calls.map(call=>call.body.idempotency_key)

test('an unanswered or refused report waits and goes again with the same key',async t=>{
  const {form,submit,receipts,relay,resend,until,scheduled,business} = await inquiries(t)
  // Recorded by the Business, but the acknowledgement is lost.
  relay.answer = ({idempotency_key}) => {relay.recorded.add(idempotency_key);return new Response(null,{status:504})}
  await submit(await form())
  const [id] = await receipts()
  await until({state:'held',reason:'relay-unavailable',reported:0,waiting:1})
  assert.deepEqual(keys(relay),[id])
  await scheduled()
  assert.equal(relay.calls.length,1,'the wait between attempts applies to the schedule too')
  for (const [status,body,reason] of [[409,{code:'business_paused'},'business-paused'],[401,null,'relay-refused-sender'],
    [403,null,'relay-refused-sender'],[409,null,'relay-unavailable'],[302,null,'relay-unavailable']]) {
    relay.answer = refusal(status,body,{location:'https://elsewhere.example.invalid/'})
    await resend()
    assert.deepEqual(await business(),{state:'held',reason,reported:0,waiting:1,refused:0,localOnly:0})
  }
  relay.answer = null
  await resend()
  assert.deepEqual(await business(),{state:'reporting',reason:null,reported:1,waiting:0,refused:0,localOnly:0})
  assert.deepEqual(new Set(keys(relay)),new Set([id]))
  const count = relay.calls.length
  await resend()
  assert.equal(relay.calls.length,count,'an answered report never goes again')
})

test('a key conflict or invalid report stops, and later inquiries still go',async t=>{
  const {form,submit,relay,resend,until} = await inquiries(t)
  relay.answer = refusal(409,{code:'idempotency_conflict'})
  await submit(await form())
  await until({state:'reporting',refused:1,waiting:0})
  relay.answer = refusal(400)
  await submit(await form())
  await until({refused:2})
  relay.answer = null
  await submit(await form())
  await until({state:'reporting',reason:null,reported:1,refused:2,waiting:0})
  await resend()
  assert.equal(relay.calls.length,3)
})

test('a silent relay delays no visitor and loses no inquiry, and Retry-After is respected',async t=>{
  const {form,submit,relay,list,report,receipts,resend,until,database} = await inquiries(t)
  let release
  const silent = new Promise(resolve=>{release=resolve})
  t.after(()=>release())
  relay.answer = () => silent.then(()=>new Response(null,{status:429,headers:{'Retry-After':'7200'}}))
  for (let i=0;i<3;i++) {
    const fields = await form(), start = performance.now()
    await submit(fields)
    assert.ok(performance.now()-start<3000,'the visitor is answered while the relay is silent')
  }
  assert.equal((await list()).items.length,3)
  assert.equal(await report(),3)
  await until({waiting:3})
  assert.equal(relay.calls.length,1,'one report is in flight at a time')
  release()
  await until({state:'held',reason:'relay-unavailable'})
  const wait = await (await database()).prepare('SELECT max(next_at) AS at FROM tw_inquiry_reports').first('at')
  assert.ok(wait-Date.now()>7100_000 && wait-Date.now()<=7200_000)
  relay.answer = null
  await resend()
  assert.deepEqual([...relay.recorded].sort(),await receipts())
  await until({state:'reporting',reported:3,waiting:0})
})

test('Pause and Stop hold reports, captured inquiries wait and resume',async t=>{
  const {form,submit,relay,adopt,stop,post,cookie,resend,until,receipts,database,business} = await inquiries(t)
  const local = async paused => assert.equal((await post('/agents/api/pause',{paused},{cookie})).status,200)
  const waiting = async () => (await database()).prepare("SELECT count(*) AS n FROM tw_inquiry_reports WHERE state='waiting'").first('n')
  await adopt(autonomousPolicy(),{paused:true})
  await submit(await form())
  await resend()
  assert.equal(await waiting(),1)
  await adopt(autonomousPolicy())
  await local(true)
  await submit(await form())
  await resend()
  assert.equal(await waiting(),2)
  assert.deepEqual(relay.calls,[])
  await local(false)
  await resend()
  await until({state:'reporting',reported:2,waiting:0})
  await stop()
  await submit(await form())
  await resend()
  assert.equal(await waiting(),1)
  assert.equal(relay.calls.length,2)
  // A stopped connection is lifted outside the app. Restore only that stored state.
  await (await database()).prepare('UPDATE bs_settings SET stopped=0').run()
  await resend()
  assert.deepEqual([...relay.recorded].sort(),await receipts())
  assert.equal((await business()).reported,3)
})

test('without a relay nothing is queued, sent or claimed, and earlier captures are never backfilled',async t=>{
  const {form,submit,relay,rebind,resend,business,report,receipts} = await inquiries(t)
  for (const missing of [['MAIL_API_KEY'],['MAIL_RELAY_URL'],['MAIL_PROVIDER']]) {
    const restore = await rebind(missing)
    await submit(await form())
    await resend()
    const {state,reason,waiting} = await business()
    assert.deepEqual({state,reason,waiting},{state:'unavailable',reason:'relay-not-configured',waiting:0})
    await restore()
  }
  assert.equal(await report(),3)
  await resend()
  assert.deepEqual(relay.calls,[])
  assert.deepEqual(await business(),{state:'reporting',reason:null,reported:0,waiting:0,refused:0,localOnly:3})
  const before = await receipts()
  await submit(await form())
  await resend()
  assert.equal(relay.recorded.size,1)
  assert.ok(![...relay.recorded].some(key=>before.includes(key)))
})

test('health tells of a schedule that stopped, until its next run has caught up',async t=>{
  const {form,submit,request,origin,scheduled,database} = await inquiries(t)
  const health = async () => (await request(origin+'/health')).json()
  await submit(await form())
  const captured = new Date(Date.now()-33*86400000).toISOString()
  await (await database()).prepare('UPDATE lead_receipts SET captured_at=?').bind(captured).run()
  const {ok,schedule} = await health()
  assert.equal(ok,true)
  assert.equal(schedule.state,'overdue')
  assert.equal(schedule.since,new Date(Date.parse(captured)+30*86400000).toISOString())
  await scheduled()
  assert.equal((await health()).schedule,undefined)
})
