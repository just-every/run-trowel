// TROWEL_V023_DIST points at the build from 71157a3cb93555d917c7a95e88dbdca8c159e952.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { inquiries } from './inquiry-fixture.mjs'

test('retained 0.1.23 → candidate → 0.1.23 → candidate never backfills',async t=>{
  const old = process.env.TROWEL_V023_DIST
  assert.ok(old)
  const dir = await mkdtemp('.inquiry-reversal-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old,dir,{recursive:true})
  const {form,submit,rebind,receipts,report} = await inquiries(t,dir+'/server/wrangler.json')
  const change = async build => {
    await cp(build,dir,{recursive:true})
    await rebind([])
  }
  const original = await form()
  await submit(original)
  const [legacy] = await receipts()
  assert.match(legacy,/^[a-f0-9]{64}$/)
  await change('dist')
  await submit(original)
  assert.deepEqual(await receipts(),[legacy])
  const current = await form()
  await submit(current)
  const pair = await receipts()
  assert.equal(pair.length,2)
  assert.match(pair.find(id=>id!==legacy),/^[a-f0-9-]{36}$/)
  await change(old)
  await submit(current)
  assert.equal(await report(),2)
  assert.deepEqual(await receipts(),pair)
  const reverted = await form()
  await submit(reverted)
  const three = await receipts()
  assert.equal(three.filter(id=>id.length===64).length,2)
  await change('dist')
  for (const fields of [original,current,reverted]) await submit(fields)
  assert.equal(await report(),3)
  assert.deepEqual(await receipts(),three)
})
