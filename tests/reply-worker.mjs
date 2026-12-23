import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { test } from 'node:test'
import { assessment, checks } from './hosted-worker.mjs'
import { manager, no, yes } from './delegated-qualification.mjs'
import { access, answer, fixture, sender } from './reply-fixture.mjs'

test('qualified native submission, lost reply, restart, acceptance and independently checked delivery',async t=>{
  const site = await fixture(t)
  const {messages,posts,edge,call,connect,request,page,send,status,qualified,view,rebind,database} = site
  const {path,report} = assessment(site)
  const {item,selection,args} = await qualified('original@example.invalid')
  const other = await qualified('second@example.invalid')
  const totals = await report(page.id)
  assert.equal(totals.releases[0].qualified,2)
  const before = await status(selection)
  assert.equal(before.eligibility,'eligible')
  assert.equal(before.decision,'qualified')
  assert.equal(before.disposition,'none')
  assert.equal(before.version,1)
  assert.equal(before.callHash,null)
  assert.equal(messages.length,0)
  const invoke = await connect(access)
  const lost = await invoke('tools/call',{name:'trowel.lead.reply',arguments:args})
  assert.equal(lost.status,200)
  await lost.body.cancel()
  await rebind([])
  const recorded = await status(selection)
  assert.equal(recorded.disposition,'accepted')
  assert.equal(recorded.delivery,'unconfirmed')
  assert.equal(recorded.callHash,createHash('sha256').update(args.idempotency_key).digest('hex'))
  assert.equal(recorded.attemptedVersion,1)
  assert.equal(recorded.eligibility,'already_attempted')
  assert.equal((await status(other.selection)).disposition,'none')
  assert.deepEqual(await send(args),{disposition:'accepted',delivery:'unconfirmed'})
  await send({...args,text:'Different message'},'idempotency_conflict')
  await send({...args,idempotency_key:randomUUID()},'revision_conflict')
  assert.equal(messages.length,1)
  assert.deepEqual(messages[0].body,{headers:{},from:sender,to:['original@example.invalid'],subject:'Re: Your request',text:answer+'\n\nSent by the company’s automated assistant in response to your inquiry.'})
  assert.match(messages[0].delivery,/^[a-f0-9-]{36}$/)
  assert.notEqual(messages[0].delivery,args.idempotency_key)
  assert.equal(posts.length,0)
  const readback = () => status({...selection,checkDelivery:true})
  assert.equal((await readback()).delivery,'unconfirmed')
  edge.event='delivered'
  edge.override={to:['second@example.invalid']}
  assert.equal((await readback()).delivery,'unconfirmed')
  edge.override={id:randomUUID()}
  assert.equal((await readback()).delivery,'unconfirmed')
  edge.override={}
  for (const event of ['delivered','bounced','complained','suppressed']) {
    edge.event=event
    assert.deepEqual(await readback(),{...recorded,delivery:event})
  }
  assert.deepEqual(await report(page.id),totals)
  const evidence = await (await database()).prepare('SELECT * FROM lead_replies').first()
  assert.equal(evidence.agent_id,'writer')
  assert.ok(evidence.operation_id && evidence.sponsor)
  assert.equal(evidence.provider_id,messages[0].id)
  const audit = await (await database()).prepare("SELECT row,evidence FROM agent_door_audit WHERE json_extract(row,'$.tool')='trowel.lead.reply'").all()
  const initial = JSON.parse(audit.results[0].row)
  assert.equal(initial.operation_id,evidence.operation_id)
  assert.deepEqual(initial.resource,{kind:'inquiry',id:selection.replyRef})
  assert.equal(initial.sponsor.id,evidence.sponsor)
  assert.equal(initial.decision,'autonomous')
  assert.equal(initial.classes.find(c=>c.class==='external').facts.measure,1)
  const inbox = await view(path(item))
  assert.match(inbox,/Accepted by Resend · delivery unconfirmed/)
  assert.ok(inbox.includes(messages[0].id))
  assert.equal((await request(site.origin+path(item))).status,303)
  const health = await request(site.origin+'/health')
  assert.equal(health.status,200)
  const html = await health.text()+await (await request(page.url)).text()
  const privateReads = [before,recorded,totals,await call('lead.requests',{releaseId:page.id}),await site.decisions(),audit.results]
  for (const secret of [messages[0].id,messages[0].delivery,'original@','second@','Thanks for asking']) {
    assert.ok(!html.includes(secret) && !JSON.stringify(privateReads).includes(secret))
  }
  assert.ok(!html.includes(selection.replyRef))
  const {change} = checks(site)
  assert.equal(await change('erase',{releaseId:page.id,id:item.id}),303)
  const erased = await readback()
  assert.equal(erased.eligibility,'erased')
  assert.equal(erased.disposition,'unavailable')
  assert.equal(erased.callHash,null)
  assert.equal(erased.attemptedVersion,null)
  assert.equal((await send(args)).disposition,'accepted') // historical acknowledgement only
  assert.equal((await status(selection)).disposition,'unavailable')
  assert.equal(messages.length,1)
})

test('only the reply scope reveals selection, exact resource and current evidence are mandatory', async t=>{
  const site = await fixture(t)
  const {call,page,send,status,qualified,plan,discovery,calls,capture} = site
  const {prepare,submit} = manager(site)
  const {item,args,selection} = await qualified()
  const other = await qualified()
  const releaseId=page.id
  assert.deepEqual((await discovery(access)).map(tool=>tool.name),['trowel.lead.propose_reply','trowel.lead.reply','trowel.lead.reply_status'])
  const old = 'trowel:lead:read trowel:lead:manage trowel:lead:confirm trowel:lead:qualify trowel:lead:quality trowel:experiment:read'
  for (const scope of [old,'trowel:lead:*','*','trowel:lead:quality','trowel:lead:qualify']) {
    assert.ok(!(await discovery({scope})).some(tool=>/^trowel\.lead\.(propose_)?reply/.test(tool.name)))
    await send(args,403,{scope})
    await call('lead.propose_reply',args,403,{scope})
    await call('lead.reply_status',selection,403,{scope})
  }
  for (const name of ['lead.requests','lead.handoff','lead.qualification','lead.qualify','lead.confirm']) {
    await call(name,{releaseId},403,access)
  }
  const intake = await call('lead.requests',{releaseId},undefined,{scope:old})
  assert.doesNotMatch(JSON.stringify(intake),/replyRef|buyer@|decision|disposition/)
  const release = randomUUID()
  await send({...args,releaseId:release},'record_unavailable')
  await status({...selection,releaseId:release},'record_unavailable')
  await send({...args,replyRef:other.selection.replyRef},'revision_conflict')
  await send({...args,replyRef:item.id},'invalid_arguments')
  await send({...args,version:0},'revision_conflict')
  for (const change of [{to:'other@example.invalid'},{recipient:'other@example.invalid'},{cc:[]},{replyTo:'x'},
    {bcc:['a']},{email:'x'},{url:'https://foreign.invalid/'},{from:'x'},{headers:{}},{subject:'x'},{marketing:true},
    {text:'foo@example.invalid'},{text:'\r\nBcc: other'},{text:' '},{text:'Yes.\u{e0048}\u{e0069}'},{text:'x'.repeat(2001)}]) {
    await send({...args,...change},'invalid_arguments')
  }
  await send({...args,idempotency_key:'buyer@example.invalid'},'idempotency_key_required')
  const fresh = await plan(await capture())
  assert.equal((await status(fresh.selection)).eligibility,'not_qualified')
  await send(fresh.args,'revision_conflict')
  await submit(await prepare(item,no))
  assert.equal((await status(selection)).eligibility,'not_qualified')
  await send(args,'revision_conflict')
  await submit(await prepare(item,yes))
  await send(args,'revision_conflict')
  assert.equal((await status(selection)).version,3)
  const erase = checks(site).change
  assert.equal(await erase('erase',{releaseId,id:other.item.id}),303)
  assert.equal((await status(other.selection)).eligibility,'erased')
  await send(other.args,'revision_conflict')
  const before = await plan(item)
  const retired = await call('release.unpublish',{expected:releaseId,operation:randomUUID()})
  assert.equal((await status(selection)).eligibility,'retired')
  await send(before.args,'revision_conflict')
  await call('release.rollback',{releaseId,expected:retired.id,operation:randomUUID()})
  assert.equal(calls.length,0)
  // The page is back as a new release. The answer rests on its inquiry, so it stands.
  assert.equal((await send({...before.args,idempotency_key:randomUUID()})).disposition,'accepted')
})
