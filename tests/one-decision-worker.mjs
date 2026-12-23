// Run after build. The mail provider beyond the network is the only simulated part.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { access, contactPolicy, fixture, intake } from './reply-fixture.mjs'
import { assessment, checks, step } from './hosted-worker.mjs'

const words = 'Yes, trials are available.\nWhich week suits you?'
const form = {question:'What would you like to know?',telephone:'We call only about this request.'}
const byApproval = (approver='person:owner') => {
  const policy = autonomousPolicy()
  policy.rules.push({id:'contact',class:'external',do:'approval',approver:[approver],wait:'PT1H'})
  return policy
}

async function asked(t, policy=autonomousPolicy()) {
  const site = await fixture(t,undefined,undefined,policy)
  const {call,request,origin,cookie,post,page,database,adopt} = site
  await adopt(contactPolicy())
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const {revision} = await call('change.propose',{...step('change.propose'),observationId,previous:page.revision,form})
  const live = await call('release.publish',{revisionId:revision.id,expected:page.id,operation:revision.id})
  await adopt(policy)
  const write = async (email,fields={}) => {
    const html = await (await request(live.url)).text()
    const body = new URLSearchParams({release:live.id,request:html.match(/name="request" value="([^"]+)"/)[1],email,consent:'on',...fields})
    assert.equal((await request(origin+'/lead/'+live.revision,{method:'POST',headers:{origin},body})).status,200)
    const {items} = await call('lead.requests',{releaseId:live.id},undefined,intake)
    const {id} = await (await database()).prepare('SELECT id FROM lead_receipts WHERE email=? ORDER BY captured_at DESC').bind(email).first()
    const {replyRef} = items.find(item=>item.id===id)
    return {id,releaseId:live.id,selection:{releaseId:live.id,replyRef}}
  }
  const status = (item,code) => call('lead.reply_status',item.selection,code,access)
  const args = async (item,text=words) => {
    const {version,precondition} = await status(item)
    return {...item.selection,version,precondition,text,idempotency_key:randomUUID()}
  }
  const propose = (input,code) => call('lead.propose_reply',input,code,access)
  const open = (id,as=cookie) => request(origin+'/agents/approvals/'+id,{headers:{cookie:as}})
  const decide = async (id,action='approve',extra={}) => {
    const path = '/agents/api/approvals/'+id
    const {approval} = await (await request(origin+path,{headers:{cookie}})).json()
    const response = await post(path+'/'+action,{revision:approval.revision,summary_sha256:approval.summary_sha256,...extra},{cookie})
    return {status:response.status,...await response.json()}
  }
  const stored = async id => (await (await database()).prepare('SELECT saved FROM agent_door_approvals WHERE id=?').bind(id).first()).saved
  const decisions = async item => (await (await database()).prepare('SELECT version,decision,sponsor,agent_id AS agent FROM lead_qualifications WHERE lead_id=?').bind(item.id).all()).results
  return {...site,live,write,status,args,propose,open,decide,stored,decisions}
}

test('one yes records that a request fits and sends the answer, and the owner sees who asked',async t=>{
  const site = await asked(t)
  const {write,status,args,propose,open,decide,stored,decisions,messages,call,origin,request,database} = site
  const question = 'Do you have <b>a trial</b>?\nCall ana@work.example'
  const ana = await write('ana@example.invalid',{question,telephone:'+49 30 901820'})
  const before = await status(ana)
  assert.deepEqual([before.eligibility,before.mayPropose,before.approval],['not_qualified',true,null])
  const input = await args(ana)
  assert.match(await call('lead.reply',input,'revision_conflict',access),/propose_reply/)
  const id = await propose({...input,idempotency_key:randomUUID()},'approval_required')
  assert.equal(messages.length,0)
  assert.deepEqual(await decisions(ana),[])
  const waiting = await status(ana)
  assert.deepEqual([waiting.approval.state,waiting.approval.url,waiting.approval.outdated],['waiting',origin+'/agents/approvals/'+id,false])

  // What the approval keeps is readable outside this installation.
  assert.doesNotMatch(await stored(id),/ana@|901820|a trial</)
  const html = await (await open(id)).text()
  assert.ok(html.includes('Answer a new request'))
  assert.ok(html.includes('ana@example.invalid') && html.includes('+49 30 901820'))
  assert.ok(html.includes('Do you have &lt;b&gt;a trial&lt;/b&gt;?'))
  assert.ok(html.includes('Re: Your request\n\n'+words+'\n\nSent by the company’s automated assistant'))
  assert.match(html,/this request fits what we offer and the person wants an answer, and this mail may go to them/)
  // No lasting yes stands over the question whether a request fits.
  assert.doesNotMatch(html,/value="standing"/)
  assert.doesNotMatch(await (await request(origin+'/agents/approvals/'+id)).text(),/ana@|901820/)
  assert.equal((await decide(id,'approve',{yes:'standing'})).approval?.state==='executed',false)

  assert.equal((await decide(id)).approval.state,'executed')
  assert.deepEqual(messages.map(({body})=>[body.to,body.text.startsWith(words)]),[[['ana@example.invalid'],true]])
  // The decision is the owner's own, as one made in Requests.
  const sponsor = await (await database()).prepare("SELECT id FROM oa_operators WHERE role='owner'").first('id')
  assert.deepEqual(await decisions(ana),[{version:1,decision:'qualified',sponsor,agent:null}])
  const after = await status(ana)
  assert.deepEqual([after.decision,after.disposition,after.attemptedVersion,after.approval.state,after.mayPropose],['qualified','accepted',1,'approved',false])
  await propose(await args(ana),'revision_conflict')

  assert.match(await (await request(origin+'/app/requests',{headers:{cookie:site.cookie}})).text(),/<b>Answered from here\./)
  // The next one asks again, and says that the same person was answered before.
  const again = await write('ana@example.invalid')
  const second = await propose(await args(again),'approval_required')
  const page = await (await open(second)).text()
  assert.match(page,/One other request came from this address/)
  assert.match(page,/An answer already went to one of them/)
  assert.match(page,/They left their email address only/)
  // One answer can cover both, so what the same person wrote before stands here too, in their words and as text.
  assert.match(page,/They also wrote, [^<]+:<\/p><blockquote class="words">Do you have &lt;b&gt;a trial/)
  assert.doesNotMatch(await stored(second),/a trial<|ana@|901820/)
  await (await database()).prepare("UPDATE lead_receipts SET captured_at='2020-01-01T00:00:00.000Z' WHERE id=?").bind(ana.id).run()
  assert.doesNotMatch(await (await open(second)).text(),/They also wrote|other request/)
  assert.equal(messages.length,1)
})

test('a no, a change, an erasure or a stop sends nothing and records nothing',async t=>{
  const site = await asked(t)
  const {write,status,args,propose,open,decide,decisions,messages,database,call,live,adopt} = site
  const {fields,save} = assessment(site)
  const declined = await write('no@example.invalid')
  const id = await propose(await args(declined),'approval_required')
  assert.equal((await decide(id,'reject',{reason:'We do not work there.'})).approval.state,'rejected')
  assert.deepEqual([(await status(declined)).approval.reason,(await status(declined)).decision],['We do not work there.','unknown'])
  assert.deepEqual(await decisions(declined),[])

  // The owner ruled it out in Requests while the question waited. Nobody asks again.
  const out = await write('out@example.invalid')
  const waiting = await propose(await args(out),'approval_required')
  assert.equal(await save(await fields(out),'ruled_out'),303)
  assert.equal((await status(out)).approval.outdated,true)
  assert.notEqual((await decide(waiting)).approval?.state,'executed')
  assert.equal((await status(out)).mayPropose,false)
  assert.match(await propose(await args(out),'revision_conflict'),/ruled out/)

  const stopped = await write('stop@example.invalid')
  const held = await propose(await args(stopped),'approval_required')
  await site.suppress(stopped)
  assert.match(await (await open(held)).text(),/They told this installation to stop. A yes sends nothing/)
  assert.notEqual((await decide(held)).approval?.state,'executed')
  assert.deepEqual(await decisions(stopped),[])
  assert.equal((await status(stopped)).mayPropose,false)

  const erased = await write('gone@example.invalid',{question:'Is this private?'})
  const closing = await propose(await args(erased),'approval_required')
  assert.equal(await checks(site).change('erase',{id:erased.id,releaseId:erased.releaseId}),303)
  assert.doesNotMatch(await (await open(closing)).text(),/gone@|private\?/)
  assert.notEqual((await decide(closing)).approval?.state,'executed')

  // A new version of the page makes the words out of date.
  const moved = await write('moved@example.invalid')
  await write('new@example.invalid')
  const old = await propose(await args(moved),'approval_required')
  // Requests says in one line each what waits for the owner and what is still open.
  for (const path of ['/app/requests','/app/leads?release='+live.id]) {
    const list = await (await site.request(site.origin+path,{headers:{cookie:site.cookie}})).text()
    const line = email => list.slice(list.indexOf('<b>'+email+'</b>')).match(/<p><b>([^<]+)<\/b>(?: <a href="([^"]+)")?/)?.slice(1)
    assert.deepEqual(line('moved@example.invalid'),['An answer waits for your decision.','/agents/approvals/'+old])
    assert.deepEqual(line('no@example.invalid'),['Open. An answer was declined, and none has gone out from here.','/agents/approvals/'+id])
    assert.deepEqual(line('new@example.invalid'),['Open. No answer has gone out from here.',undefined])
    assert.match(line('out@example.invalid')[0],/^Ruled out\./)
    assert.match(line('stop@example.invalid')[0],/does not want to be written to/)
  }
  await adopt(contactPolicy())
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const {revision} = await call('change.propose',{...step('change.propose'),observationId,previous:live.revision,form:{}})
  await call('release.publish',{revisionId:revision.id,expected:live.id,operation:revision.id})
  await adopt(autonomousPolicy())
  assert.notEqual((await decide(old)).approval?.state,'executed')
  assert.deepEqual(await decisions(moved),[])
  assert.equal(messages.length,0)
  assert.equal(await (await database()).prepare('SELECT count(*) AS n FROM lead_replies').first('n'),0)
})

test('a rule that lets answers go unasked, or a lasting yes to answers, never decides that a request fits',async t=>{
  const {write,args,propose,decide,decisions,messages,adopt,call,status,database} = await asked(t,contactPolicy())
  const one = await write('one@example.invalid')
  assert.match(await propose(await args(one),'revision_conflict'),/Only the owner can decide this/)
  assert.deepEqual(await decisions(one),[])

  // The owner's lasting yes covers answers to requests that were assessed.
  await adopt(autonomousPolicy())
  await decide(await propose(await args(one),'approval_required'))
  const two = await write('two@example.invalid')
  const {items} = await call('lead.requests',{releaseId:two.releaseId},undefined,{scope:'trowel:lead:read trowel:lead:qualify'})
  const {assessmentRef} = items.find(({id})=>id===two.id)
  await call('lead.qualify',{releaseId:two.releaseId,assessmentRef,version:0,criterion:'fit-v1',decision:'qualified',
    evidence:{fit:'yes',followUp:'yes',basis:'company_record'}},undefined,{scope:'trowel:lead:qualify'})
  assert.equal((await decide(await call('lead.reply',await args(two),'approval_required',access),'approve',{yes:'standing'})).approval.state,'executed')
  assert.equal(messages.length,2)
  const three = await write('three@example.invalid')
  const id = await propose(await args(three),'approval_required')
  assert.equal(messages.length,2)
  assert.equal((await decide(id)).approval.state,'executed')
  assert.equal(messages.length,3)

  // An approval rule that names the owner works the same way.
  await adopt(byApproval())
  const four = await write('four@example.invalid')
  assert.equal((await decide(await propose(await args(four),'approval_required'))).approval.state,'executed')
  assert.equal((await status(four)).disposition,'accepted')
  assert.equal(messages.length,4)
  assert.equal(await (await database()).prepare('SELECT count(*) AS n FROM rer_erasure_guard').first('n'),0)
})
