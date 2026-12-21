// TROWEL_V025_DIST is the untouched build from f995d13c6bef9ca970f4af6b4aff3088da0067f4.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm, readdir, readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { checks } from './hosted-worker.mjs'
import { access as campaign, inquiries } from './inquiry-fixture.mjs'
import { access, fixture } from './reply-fixture.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

test('0042 on populated 0041 grants no recovery evidence to legacy records',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const dir='migrations/core/'
  for (const file of (await readdir(dir)).filter(f=>f.endsWith('.sql') && f<'0042').sort()) {
    db.exec(await readFile(dir+file,'utf8'))
  }
  db.exec("INSERT INTO lead_forms VALUES ('release','Local',NULL)")
  for (const state of ['sending','uncertain','accepted','rejected','rate_limited']) {
    db.prepare("INSERT INTO lead_receipts(id,release_id,email,synthetic,captured_at) VALUES(?,'release','test@example.invalid',0,'2026-12-21')").run(state)
    db.prepare("INSERT INTO lead_replies VALUES(?,1,?,'owner','writer',?,1,?,?,'sender',?)")
      .run(state,state,state,state,state==='accepted'?'provider':null,state)
  }
  const snapshot=db.prepare('SELECT * FROM lead_replies').all()
  db.exec(await readFile(dir+'0042_reply_recovery.sql','utf8'))
  assert.deepEqual(db.prepare('SELECT * FROM lead_replies').all().map(row=>({...row})),
    snapshot.map(row=>({...row,answer_hash:null,refused_status:null,retry_at:null,attempt:1})))
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

async function retained(t,setup) {
  const old=process.env.TROWEL_V025_DIST
  assert.ok(old)
  const dir=await mkdtemp('.reply-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(old+'/server/assets',dir+'/server/assets',{recursive:true})
  await cp('dist',dir,{recursive:true})
  const site=await setup(t,dir+'/server/wrangler.json')
  const {database,rebind}=site
  const swap=async build=>{
    await cp(build,dir,{recursive:true})
    await rebind([])
    const ledger=await (await database()).prepare('SELECT name,sha256,state FROM _rer_deploy_migrations ORDER BY rowid').all()
    assert.deepEqual(ledger.results,spec.migrations.map(({name,sha256})=>({name,sha256,state:'applied'})))
  }
  return {site,swap,old}
}

test('retained .26 to .25 and back, including erasure and refusals written under .25',async t=>{
  const {site,swap,old}=await retained(t,fixture)
  const {qualified,send,call,edge,status,discovery,messages,database,suppress}=site
  const recover={scope:access.scope+' trowel:lead:recover'}
  const block={scope:'trowel:lead:suppress'}
  const state=selection=>call('lead.reply_status',selection,undefined,recover)
  const fresh=args=>({...args,idempotency_key:randomUUID()})
  const recovered=async address=>{
    const {selection,args,item}=await qualified(address)
    edge.post=()=>new Response(null,{status:422})
    assert.equal((await send(args)).disposition,'rejected')
    edge.post=undefined
    const {precondition}=await state(selection)
    const retry=fresh({...args,precondition,text:'Please choose a trial date.'})
    assert.equal((await send(retry,undefined,recover)).disposition,'accepted')
    return {selection,args,item,retry}
  }
  const first=await recovered('first@example.invalid')
  const gone=await recovered('gone@example.invalid')
  const blocked=await qualified()
  await call('lead.suppress',blocked.selection,undefined,block)
  const retired={...recover,jti:randomUUID(),exp:Math.floor(Date.now()/1000)+240}
  await site.discovery(retired)
  await site.retire(retired)
  await swap(old)
  assert.deepEqual(await discovery(block),[])
  assert.deepEqual(await discovery({scope:'trowel:lead:recover'}),[])
  await send(first.retry,401,retired)
  assert.equal((await status(first.selection)).disposition,'accepted')
  assert.equal((await status(blocked.selection)).eligibility,'suppressed')
  await send(fresh(first.args),'revision_conflict')
  assert.equal(await checks(site).change('erase',{releaseId:gone.item.releaseId,id:gone.item.id}),303)
  const owner=await qualified('owner-block@example.invalid')
  await suppress(owner.item)
  assert.equal((await status(owner.selection)).eligibility,'suppressed')
  const legacy=[]
  for (const [code,disposition] of [[422,'rejected'],[429,'rate_limited']]) {
    edge.post=()=>new Response(null,{status:code})
    const {args,selection}=await qualified(code+'@example.invalid')
    assert.equal((await send(args)).disposition,disposition)
    const {precondition}=await status(selection)
    await send(fresh({...args,precondition,text:'New answer'}),'revision_conflict')
    legacy.push({args,selection,disposition})
  }
  await swap('dist')
  await send(first.retry,401,retired)
  assert.equal((await state(gone.selection)).eligibility,'erased')
  assert.equal((await state(blocked.selection)).eligibility,'suppressed')
  assert.equal((await state(owner.selection)).eligibility,'suppressed')
  for (const {args,selection,disposition} of legacy) {
    const held=await state(selection)
    assert.equal(held.disposition,disposition)
    assert.equal(held.eligibility,'already_attempted')
    assert.equal(held.retryAfter,null)
    await send(fresh({...args,precondition:held.precondition,text:'New answer'}),'revision_conflict',recover)
  }
  assert.equal((await send(first.args)).disposition,'rejected')
  assert.equal((await send(first.retry,undefined,recover)).disposition,'accepted')
  assert.equal((await state(first.selection)).attempt,2)
  assert.equal(await (await database()).prepare('SELECT count(*) AS n FROM lead_reply_history').first('n'),1)
  assert.equal(messages.length,6)
})

test('retained .25 and .26 share local counts and never upgrade refused or legacy forms',async t=>{
  const {site,swap,old}=await retained(t,inquiries)
  const {form,submit,call,selection,receipts,list,until,resend,relay}=site
  // The older build has no Business reports. Compare the local counts here.
  const report=async()=>{
    const {inquiryRelay,...local}=await call('campaign.results',selection,undefined,campaign)
    assert.ok(inquiryRelay)
    return local
  }
  const refused=await form({DNT:'1'})
  const measured=await form()
  await submit(measured)
  const before=await report()
  assert.equal(before.current.counts.leads,1)
  const ids=await receipts()
  await until({state:'reporting',reported:1,waiting:0})
  await swap(old)
  const legacy={...refused,request:randomUUID()} // pre-.25 UUID carries no presentation choice
  for (const fields of [refused,legacy,measured]) await submit(fields)
  assert.deepEqual(await receipts(),ids)
  assert.deepEqual(await report(),before)
  const outstanding=await form({'Sec-GPC':'0, 1'})
  const fresh=await form()
  // Only the fresh presentation adds a visit. Neither form has been submitted.
  const after=structuredClone(before)
  after.current.counts.visits++
  assert.deepEqual(await report(),after)
  await swap('dist')
  for (const fields of [refused,legacy,measured,outstanding]) await submit(fields)
  assert.deepEqual(await receipts(),ids)
  assert.deepEqual(await report(),after)
  await submit(fresh)
  await submit(fresh)
  assert.equal((await list()).items.length,5)
  assert.equal((await report()).current.counts.leads,2)
  await resend()
  assert.deepEqual(relay.calls.map(({body})=>body.idempotency_key).sort(),await receipts())
  assert.equal((await site.business()).reported,2)
})
