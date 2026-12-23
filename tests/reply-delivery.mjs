import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { checks, assessment } from './hosted-worker.mjs'
import { access, fixture } from './reply-fixture.mjs'

const fresh = args => ({...args,idempotency_key:randomUUID()})
const redirect = () => new Response(null,{status:307,headers:{location:'https://elsewhere.invalid/'}})

test('off by default, fails closed on unverified sender, mismatched domain, redirect and missing bindings',async t=>{
  const site = await fixture(t)
  const {edge,send,status,qualified,plan,rebind,calls,messages} = site
  const {selection,item,args} = await qualified()
  const waiting = await plan(await site.capture('undecided@example.invalid',false))
  const unavailable = {disposition:'sender_unavailable',delivery:'unconfirmed'}
  const words = {subject:'Re: Your request',closing:'Sent by the company’s automated assistant in response to your inquiry.'}
  assert.deepEqual(await status(selection).then(({sender,mail})=>[sender,mail]),[{via:'Resend',missing:[]},words])
  for (const binding of ['TROWEL_REPLY_DOMAIN_ID','MAIL_PROVIDER','MAIL_FROM','MAIL_API_KEY']) {
    const restore = await rebind([binding])
    const {eligibility,sender} = await status(selection)
    assert.equal(eligibility,'sender_unavailable')
    // Names the setting, never its value, and says so for an inquiry nobody has qualified yet.
    assert.deepEqual([sender.via,sender.missing.map(gap=>gap.split(':')[0])],[null,[binding]])
    const early = await status(waiting.selection)
    assert.deepEqual([early.eligibility,early.sender],['not_qualified',sender])
    await send(fresh(args),'revision_conflict')
    assert.deepEqual(await send((await plan(item)).args),unavailable)
    await restore()
  }
  assert.equal(calls.length,0)
  for (const change of [{status:'pending'},{id:randomUUID()},{name:'other.invalid'},{capabilities:{sending:'disabled'}}]) {
    edge.verify=()=>Response.json({...edge.domain,...change})
    assert.deepEqual(await send(fresh(args)),unavailable)
  }
  edge.verify=redirect
  assert.deepEqual(await send(fresh(args)),unavailable)
  assert.equal((await status(selection)).disposition,'none')
  assert.equal(messages.length,0)
  assert.equal(calls.length,5)
  for (const [method,url] of calls) {
    assert.equal(method,'GET')
    assert.equal(url,'https://api.resend.com/domains/'+edge.domain.id)
  }
})

test('private owner suppression spans receipts, case variants, erasure and later intake',async t=>{
  const site = await fixture(t)
  const {send,status,qualified,database,calls,suppress,rebind,view} = site
  const {change} = checks(site)
  const one = await qualified('Buyer@example.invalid'), two = await qualified()
  const fields = {...one.selection,id:one.item.id}
  assert.equal(await change('suppress',fields,{origin:site.origin}),303) // signed out
  assert.equal(await change('suppress',fields,{cookie:site.cookie,origin:'https://elsewhere.invalid'}),403)
  assert.equal(await change('suppress',{...fields,id:two.item.id}),409)
  assert.equal((await status(one.selection)).eligibility,'eligible')
  await suppress(one.item)
  assert.match(await view(assessment(site).path(two.item)),/Replies suppressed for this address/)
  for (const {selection,args,item} of [one,two]) {
    assert.equal((await status(selection)).eligibility,'suppressed')
    await send(args,'revision_conflict')
    assert.equal(await change('erase',{releaseId:item.releaseId,id:item.id}),303)
    assert.equal((await status(selection)).eligibility,'erased')
  }
  await rebind([])
  const later = await qualified()
  assert.equal((await status(later.selection)).eligibility,'suppressed')
  await send(later.args,'revision_conflict')
  const missing = await qualified('missing@example.invalid'), changed = await qualified('changed@example.invalid')
  const expired = await qualified('expired@example.invalid')
  const db = await database()
  await db.prepare('UPDATE lead_receipts SET email=NULL WHERE id=?').bind(missing.item.id).run()
  await db.prepare("UPDATE lead_receipts SET email='other@example.invalid' WHERE id=?").bind(changed.item.id).run()
  await db.prepare("UPDATE lead_receipts SET captured_at='2001-01-01' WHERE id=?").bind(expired.item.id).run()
  for (const row of [missing,changed,expired]) {
    assert.equal((await status(row.selection)).eligibility,row===expired?'expired':'address_unavailable')
    await send(row.args,'revision_conflict')
  }
  assert.equal(calls.length,0)
})

test('concurrent sends and erasure, lost provider acknowledgement and expired claims stay single',async t=>{
  const site = await fixture(t)
  const {qualified,edge,status,messages,rebind,send,connect} = site
  const {item,args,selection} = await qualified()
  const {change} = checks(site)
  const reached = Promise.withResolvers(), release = Promise.withResolvers()
  edge.post = async () => {
    reached.resolve()
    await release.promise
    return new Response(null,{status:504}) // upstream committed, gateway lost the reply
  }
  const invoke = await connect(access)
  const rpc = args => invoke('tools/call',{name:'trowel.lead.reply',arguments:args})
  const first = rpc(args)
  try {
    await Promise.race([reached.promise,first.then(()=>assert.fail('did not reach provider'))])
    assert.equal((await status(selection)).disposition,'sending')
    await send(args,'call_in_progress')
    await send(fresh(args),'revision_conflict')
    assert.equal(await change('erase',{releaseId:item.releaseId,id:item.id}),409)
  } finally { release.resolve() }
  assert.equal((await (await first).json()).result.structuredContent.disposition,'uncertain')
  await rebind([])
  assert.equal((await status(selection)).disposition,'uncertain')
  assert.equal((await send(args)).disposition,'uncertain')
  await send(fresh(args),'revision_conflict')
  assert.equal(messages.length,1)
  const db = await site.database()
  // Simulate storage at restart after losing the provider receipt before finalisation.
  await db.prepare("UPDATE lead_replies SET disposition='sending',started_at=1").run()
  assert.equal((await status(selection)).disposition,'uncertain')
  await send(fresh(args),'revision_conflict')
  assert.equal(await change('erase',{releaseId:item.releaseId,id:item.id}),303)
  assert.equal((await status(selection)).eligibility,'erased')
  assert.equal(await db.prepare('SELECT count(*) AS n FROM lead_replies').first('n'),0)
  assert.equal(messages.length,1)
})

test('a redirect, malformed success, conflict, rejection or throttle cannot be mistaken for delivery',async t=>{
  const {qualified,edge,status,messages,send,calls} = await fixture(t)
  for (const [post,disposition] of [[redirect,'uncertain'],[()=>Response.json({}),'uncertain'],
    [()=>Response.json({name:'invalid_idempotent_request'},{status:409}),'uncertain'],
    [()=>new Response(null,{status:422}),'rejected'],[()=>new Response(null,{status:429}),'rate_limited']]) {
    const {selection,args} = await qualified()
    edge.post=post
    assert.deepEqual(await send(args),{disposition,delivery:'unconfirmed'})
    assert.equal((await status({...selection,checkDelivery:true})).disposition,disposition)
    await send(fresh(args),'revision_conflict')
  }
  assert.equal(messages.length,5)
  assert.equal(calls.length,10)
  assert.ok(calls.every(([,url])=>new URL(url).origin==='https://api.resend.com'))
})

test('two authorized managers race the same receipt with different keys and messages', {timeout:20000},async t=>{
  const {edge,qualified,connect,messages} = await fixture(t)
  const {args} = await qualified()
  const both = Promise.withResolvers()
  let verified=0
  edge.verify = async () => {
    if (++verified===2) both.resolve()
    await both.promise
    return Response.json(edge.domain)
  }
  const race = async sub => {
    const rpc = await connect({...access,act:{sub,name:'Manager'}})
    const response = await rpc('tools/call',{name:'trowel.lead.reply',arguments:{...fresh(args),text:'Trial details from '+sub}})
    const {result} = await response.json()
    return result.structuredContent?.disposition ?? result._meta['com.runeditrun/error'].code
  }
  const outcomes = await Promise.all([race('first'),race('second')])
  assert.equal(verified,2)
  assert.deepEqual(outcomes.sort(),['accepted','revision_conflict'])
  assert.equal(messages.length,1)
})
