// TROWEL_V024_DIST is the unchanged build from a35c5c9a.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { access, inquiries } from './inquiry-fixture.mjs'

test('0.1.24 → candidate → 0.1.24 → candidate retains local winners without backfill',async t=>{
  const old = process.env.TROWEL_V024_DIST
  assert.ok(old)
  const dir = await mkdtemp('.inquiry-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old,dir,{recursive:true})
  const {form,submit,rebind,receipts,call,selection} = await inquiries(t,dir+'/server/wrangler.json')
  const read = () => call('campaign.results',selection,undefined,access)
  async function change(build) {
    await cp(build,dir,{recursive:true})
    await rebind([])
    const result = await read()
    assert.equal(result.inquiryRelay?.state,build===old ? undefined : 'unavailable')
  }
  const original = await form()
  await submit(original)
  const first = await receipts()
  assert.equal(first.length,1)
  await change('dist')
  await submit(original)
  assert.deepEqual(await receipts(),first)
  const refused = await form({DNT:'1'})
  await submit(refused)
  const current = await form()
  await submit(current)
  const pair = await receipts()
  assert.equal(pair.length,2)
  await change(old)
  await submit(current)
  await submit(refused)
  assert.deepEqual(await receipts(),pair)
  const reverted = await form()
  await submit(reverted)
  const three = await receipts()
  assert.equal(three.length,3)
  await change('dist')
  for (const fields of [original,refused,current,reverted]) await submit(fields)
  assert.deepEqual(await receipts(),three)
  assert.equal((await read()).current.counts.leads,3)
})
