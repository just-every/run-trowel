// TROWEL_V024_DIST is the unchanged build from 32ba388e8af2e3837bdbf0138e44fee89b7a0796.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { heldPolicy, seconds } from './agent-signing.mjs'
import { checks } from './hosted-worker.mjs'
import { access, holdReport, inquiries, withheld } from './inquiry-fixture.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

test('0.1.24 → candidate → 0.1.24 → candidate retains local winners and denials without backfill',async t=>{
  const old = process.env.TROWEL_V024_DIST
  assert.ok(old)
  const dir = await mkdtemp('.inquiry-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old,dir,{recursive:true})
  const site = await inquiries(t,dir+'/server/wrangler.json')
  const {form,submit,rebind,receipts,call,selection,list,database,adopt,retire,discovery} = site
  const read = () => call('campaign.results',selection,undefined,access)
  const retired = {...access,jti:randomUUID(),exp:seconds()+240}
  await discovery(retired)
  await retire(retired)
  async function change(build,count) {
    await cp(build,dir,{recursive:true})
    await rebind([])
    const ledger = await (await database()).prepare('SELECT name,sha256,state FROM _rer_deploy_migrations ORDER BY rowid').all()
    assert.deepEqual(ledger.results,spec.migrations.map(({name,sha256})=>({name,sha256,state:'applied'})))
    await call('campaign.results',selection,401,retired)
    const result = await read()
    assert.equal(result.current.counts.leads,count)
    assert.equal(result.inquiryRelay?.state,build===old ? undefined : 'reporting')
    assert.equal(!!(await discovery(access))[0].outputSchema.properties?.inquiryCoverage,build!==old)
  }
  const original = await form()
  await submit(original)
  const first = await receipts()
  assert.equal(first.length,1)
  assert.match(first[0],/^[a-f0-9]{64}$/)
  const declined = await form()
  await submit(declined,{DNT:'1'})
  // Older ordinary forms have no evidence of the presentation choice.
  const legacy = [await form({DNT:'1'}),await form()]
  await change('dist',1)
  for (const fields of legacy) {
    await submit(fields)
    await submit(fields)
    assert.deepEqual(await receipts(),first)
  }
  await submit(original)
  await submit(declined)
  assert.deepEqual(await receipts(),first)
  const refused = await form({DNT:'1'})
  await submit(refused)
  const outstanding = await form({'Sec-GPC':'0, 1'})
  const current = await form()
  await submit(current)
  const pair = await receipts()
  assert.equal(pair.length,2)
  assert.match(pair.find(id=>id!==first[0]),/^[a-f0-9-]{36}$/)
  const {items:[item]} = await list()
  assert.equal(await checks(site).change('erase',{...selection,id:item.id}),303)
  await change(old,2)
  for (const fields of [original,declined,...legacy]) await submit(fields)
  // Old code cannot interpret either new presentation. Even a first
  // POST with no privacy headers must fail closed during reversal.
  for (const fields of [current,refused,outstanding]) await submit(fields,{},400)
  assert.deepEqual(await receipts(),pair)
  const reverted = await form()
  await submit(reverted)
  const three = await receipts()
  assert.equal(three.length,3)
  assert.equal(three.filter(id=>id.length===64).length,2)
  await change('dist',3)
  for (const fields of [...legacy,original,declined,refused,outstanding,current,reverted]) await submit(fields)
  assert.deepEqual(await receipts(),three)
  assert.equal((await read()).current.counts.leads,3)
  assert.equal((await list()).items.length,7)
  // Only the inquiry captured by this build is the Business's to know. Nothing
  // either earlier build counted is reported, before or after the return.
  await site.resend()
  assert.deepEqual([...site.relay.recorded],pair.filter(id=>id!==first[0]))
  assert.deepEqual(await site.business(),{state:'reporting',reason:null,reported:1,waiting:0,refused:0,localOnly:2})
  const erased = await (await database()).prepare('SELECT email,delivery_id FROM lead_receipts WHERE id=?').bind(item.id).first()
  assert.deepEqual(erased,{email:null,delivery_id:null})

  await adopt(heldPolicy())
  const pending = await holdReport(site)
  await site.stop()
  for (const build of [old,'dist']) {
    await cp(build,dir,{recursive:true})
    await rebind([])
    withheld(await pending.collect(),'unauthenticated')
    assert.equal((await pending.decide()).code,'sponsor_unavailable')
    assert.deepEqual(await receipts(),three)
  }
})
