import { test } from 'node:test'
import assert from 'node:assert/strict'
import { store } from './store.mjs'
import { publish, verify } from '../src/trowel/publishing.ts'
import { digest } from '../src/trowel/revisions.ts'
import { publicPage } from '../src/trowel/public.ts'
import { summary } from '../src/trowel/outcomes/index.ts'

test('A stale public response stays unverified. Reconcile, count the action, replace, restore and retire.',async t=>{
  const db=store()
  t.after(()=>db.close())
  const ctx={db,actor:'editor',origin:'https://press.example.org',now:'2026-11-21T08:00:00Z'}
  const slug='wholesale'
  for (const id of ['first','second']) {
    const html='<h1>Can I order '+(id==='first'?'wholesale?':'a wholesale sample?')+'</h1>'
    const body={id,slug,brief:{href:'https://orders.example.org/sample'}}
    await db.prepare('INSERT INTO tw_revisions(id,slug,body,html,digest) VALUES(?,?,?,?,?)')
      .bind(id,slug,JSON.stringify(body),html,await digest(html)).run()
  }
  const args={revisionId:'first',expected:null,operation:'publish-first'}
  const release=await publish(ctx,args,'publish')
  const check=()=>verify(ctx,{releaseId:release.id})
  const oldFetch=globalThis.fetch
  t.after(()=>{ globalThis.fetch=oldFetch })
  globalThis.fetch=async()=>new Response('old version',{headers:{'X-Trowel-Release':release.id}})
  assert.equal((await check()).outcome,'unverified')
  globalThis.fetch=async(url,init)=>publicPage(ctx,new Request(url,init))
  assert.equal((await check()).outcome,'verified')
  assert.equal((await check()).outcome,'verified')
  assert.equal((await summary(ctx,release)).visits,0)
  assert.equal((await fetch(release.url)).status,200)
  assert.equal((await fetch(ctx.origin+'/go/first')).headers.get('Location'),'https://orders.example.org/sample')
  assert.deepEqual(await summary(ctx,release),{visits:1,clicks:1,leads:0,goals:0})
  const next=await publish(ctx,{revisionId:'second',expected:release.id,operation:'publish-second'},'publish')
  assert.equal((await publish(ctx,args,'publish')).id,release.id)
  assert.equal((await check()).outcome,'superseded')
  assert.equal((await fetch(ctx.origin+'/go/first')).status,404)
  await assert.rejects(publish(ctx,{...args,operation:'other'},'publish'),{status:409})
  const back=await publish(ctx,{releaseId:release.id,expected:next.id,operation:'restore'},'rollback')
  assert.equal((await verify(ctx,{releaseId:back.id})).outcome,'verified')
  await publish(ctx,{expected:back.id,operation:'retire'},'unpublish')
  assert.equal((await fetch(release.url)).status,404)
})
