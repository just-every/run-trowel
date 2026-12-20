// Run after build with TROWEL_V014_DIST pointing at the unmodified .14 build.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { requestFixture } from './hosted-worker.mjs'

test('v0.1.14 → reconciliation → v0.1.14 → reconciliation on one populated installation', async t => {
  const old = process.env.TROWEL_V014_DIST
  assert.ok(old, 'Supply the v0.1.14 dist directory')
  // Keep the build's relative migrations path and the same workerd storage.
  const dir = await mkdtemp('.reversal-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(old,dir,{recursive:true})
  const {posts,commits,capture,mode,send,read,view,form,decide,rebind,page,database} =
    await requestFixture(t,dir+'/server/wrangler.json')
  const path = '/app/leads?release='+page.id
  const first = await capture()
  assert.equal((await send(first)).status,'uncertain')
  const before = await view(path)
  assert.ok(before.includes('Delivery uncertain') && !before.includes(posts[0].id))
  mode('reject')
  assert.equal((await send(first)).status,'rejected')
  assert.equal(posts.length,2)
  assert.equal(commits.size,1)
  assert.ok(posts[0].id===posts[1].id)
  t.diagnostic('.14 lost acknowledgement then fresh key: 2 POSTs, 1 commit, later rejection hides uncertainty')
  mode('lost')
  const pending = await capture()
  assert.equal((await send(pending)).status,'uncertain')
  await cp('dist',dir,{recursive:true})
  await rebind([])
  assert.equal((await read(first)).status,'uncertain')
  assert.equal((await send(first)).status,'uncertain')
  assert.ok((await view(path)).includes(posts[0].id))
  assert.equal(await decide(await form(first),'received'),303)
  assert.equal((await read(first)).status,'delivered')
  assert.equal((await send(pending)).status,'uncertain')
  assert.equal(posts.length,3)

  // Follow Operations. Disable historical destinations as well as the binding.
  await (await database()).prepare("UPDATE lead_destinations SET enabled=0 WHERE id='request-v1'").run()
  await cp(old,dir,{recursive:true})
  const restore = await rebind(['TROWEL_REQUEST_RECEIVER'])
  assert.doesNotMatch(await view(path),/leads\/reconcile/)
  assert.equal((await read(first)).status,'delivered')
  assert.equal((await read(first)).confirmation,undefined)
  assert.equal((await read(pending)).status,'uncertain')
  assert.equal((await send(pending)).status,'receiver_unavailable')
  await restore()
  assert.equal((await send(pending)).status,'uncertain')
  assert.equal(posts.length,3)
  await cp('dist',dir,{recursive:true})
  await rebind([])
  assert.equal((await read(first)).confirmation,'received')
  assert.equal((await read(pending)).next,'owner_reconciliation')
  assert.equal((await read(pending)).receiver,null)
  assert.equal(posts.length,3)
  t.diagnostic('second receipt: 1 POST, 0 further POSTs during upgrade, reversal and restart')
})
