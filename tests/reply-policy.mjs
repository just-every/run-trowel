import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { assessment, checks, step } from './hosted-worker.mjs'
import { access, contactPolicy, fixture } from './reply-fixture.mjs'

function policy(action) {
  const doc = autonomousPolicy()
  doc.reviewers=['sponsor']
  doc.rules.push({id:'contact',class:'external',do:action,
    ...(action==='approval' && {approver:['person:owner'],wait:'PT1H'})})
  return doc
}
const fresh = args => ({...args,idempotency_key:randomUUID()})

test('approval binds content and exact inquiry across correction, erasure, suppression and approval collection',async t=>{
  const site = await fixture(t)
  const {adopt,hold,qualified,send,status,messages,calls,view,request,origin,cookie} = site
  const {path,fields,save} = assessment(site)
  const one = await qualified('one@example.invalid'), two = await qualified('two@example.invalid')
  const three = await qualified('three@example.invalid'), four = await qualified('four@example.invalid')
  await adopt(policy('approval'))
  const approve = []
  four.args.text = 'Please call us today (09001234-567890) to keep your place.'
  for (const item of [one,two,three,four]) approve.push(await hold(item.args))
  // The owner reads every word the customer will read.
  const {approvals} = await (await request(origin+'/agents/api/approvals',{headers:{cookie}})).json()
  const asked = approvals.find(item=>item.summary.target.id===four.selection.replyRef)
  assert.ok((await view('/agents/approvals/'+asked.id)).includes('data-approval-words>'+four.args.text+'<'))
  assert.ok((await view(path(four.item))).includes(four.selection.replyRef))
  // The same words can wait for several people. Each request says which one it answers, as Requests lists it.
  const said = approvals.map(({summary})=>[summary.target.id,
    summary.items.find(line=>line.startsWith('Answers the request of '))?.match(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC/)?.[0]])
  assert.equal(said.length,4)
  for (const {item,selection} of [one,two,three,four]) {
    const time = new Map(said).get(selection.replyRef)
    assert.ok(time)
    assert.ok((await view(path(item))).includes(time))
  }
  assert.equal(await save(await fields(one.item),'unknown'),303)
  assert.equal(await save(await fields(one.item),'qualified'),303)
  assert.equal(await checks(site).change('erase',{id:two.item.id,releaseId:two.item.releaseId}),303)
  await site.suppress(three.item)
  // Erasing the person closes the answer that waits for them, so the owner is no longer asked about it.
  await approve[1]('approve',409)
  await send(two.args,'subject_erased')
  for (const decide of [approve[0],approve[2]]) assert.equal((await decide()).code,'revision_conflict')
  await send({...four.args,text:'Changed'},'idempotency_conflict')
  assert.equal(calls.length,0)
  assert.equal((await approve[3]()).state,'executed')
  assert.equal(messages.length,1)
  assert.deepEqual(messages[0].body.to,['four@example.invalid'])
  assert.equal((await status(four.selection)).disposition,'accepted')
  assert.equal((await send(four.args)).disposition,'accepted')
  await send(fresh(four.args),'revision_conflict')
  assert.equal(messages.length,1)
})

test('an answer waits while its page gets a newer version, and ends when the page is taken down',async t=>{
  const {adopt,call,hold,messages,page,qualified} = await fixture(t)
  const kept = await qualified('kept@example.invalid'), late = await qualified('late@example.invalid')
  const doc = policy('approval')
  doc.rules.at(-1).agent = 'writer'
  await adopt(doc)
  const [yes,tooLate] = [await hold(kept.args),await hold(late.args)]
  // Another agent goes on with the page meanwhile.
  const other = {act:{sub:'publisher',name:'Publisher'}}
  const work = (name,args) => call(name,args,undefined,other)
  const {id:observationId} = await work('search.snapshot_import',step('search.snapshot_import'))
  const {revision} = await work('change.propose',{...step('change.propose'),observationId,previous:page.revision,rationale:'A newer version'})
  const newer = await work('release.publish',{revisionId:revision.id,expected:page.id,operation:revision.id})
  assert.notEqual(newer.id,page.id)
  assert.equal((await yes()).state,'executed')
  assert.deepEqual(messages.map(mail=>mail.body.to),[['kept@example.invalid']])
  await work('release.unpublish',{expected:newer.id,operation:randomUUID()})
  assert.equal((await tooLate()).code,'revision_conflict')
  assert.equal(messages.length,1)
})

test('reply status says whether an answer waits, was declined and why, or ran',async t=>{
  const site = await fixture(t)
  const {adopt,qualified,send,status,post,cookie,origin,request,messages} = site
  const {path:_,fields,save} = assessment(site)
  const {item,args,selection} = await qualified('asked@example.invalid')
  await adopt(policy('approval'))
  assert.equal((await status(selection)).approval,null)
  const decide = async (id,action,reason) => {
    const path = '/agents/api/approvals/'+id
    const {approval} = await (await request(origin+path,{headers:{cookie}})).json()
    const {revision,summary_sha256} = approval
    assert.equal((await post(path+'/'+action,{revision,summary_sha256,...(reason && {reason})},{cookie})).status,200)
  }
  const first = await send(args,'approval_required')
  const waiting = await status(selection)
  assert.deepEqual([waiting.eligibility,waiting.disposition],['eligible','none'])
  assert.deepEqual([waiting.approval.state,waiting.approval.yours,waiting.approval.outdated],['waiting',true,false])
  assert.equal(waiting.approval.url,origin+'/agents/approvals/'+first)
  assert.ok(Date.parse(waiting.approval.askedAt)<=Date.now() && Date.parse(waiting.approval.expiresAt)>Date.now())
  assert.ok(!JSON.stringify(waiting).includes('asked@'))
  const reason = 'Say that we start in spring.'
  await decide(first,'reject',reason)
  const declined = (await status(selection)).approval
  assert.deepEqual([declined.state,declined.reason],['declined',reason])
  assert.ok(declined.declinedAt)
  // The reason is the owner's text to the agent that asked. Another one learns only that they said no.
  const other = await site.call('lead.reply_status',selection,undefined,{...access,act:{sub:'second',name:'Second'}})
  assert.deepEqual([other.approval.state,other.approval.yours,'reason' in other.approval],['declined',false,false])
  // A changed assessment makes the waiting question one that a yes no longer answers.
  await send(fresh(args),'approval_required')
  assert.equal(await save(await fields(item),'unknown'),303)
  assert.equal(await save(await fields(item),'qualified'),303)
  const now = await status(selection)
  assert.deepEqual([now.approval.state,now.approval.outdated],['waiting',true])
  await decide(now.approval.url.split('/').at(-1),'approve')
  assert.deepEqual([(await status(selection)).approval.state,(await status(selection)).approval.code],['refused','revision_conflict'])
  assert.equal(messages.length,0)
  const last = await send({...args,version:now.version,precondition:now.precondition,idempotency_key:randomUUID()},'approval_required')
  await decide(last,'approve')
  const done = await status(selection)
  assert.deepEqual([done.approval.state,done.disposition],['approved','accepted'])
})

test('standing review and daily limits count one external contact, replay cannot bypass a later block',async t=>{
  const site = await fixture(t)
  const {qualified,send,status,adopt,request,origin,cookie,messages} = site
  const first = await qualified(), second = await qualified()
  const doc = policy('blocked')
  doc.rules.push({id:'allow-one',class:'external',do:'review',seed:'trowel',agent:'manager',max_per_day:1})
  await adopt(doc)
  const auth = {...access,act:{sub:'manager',name:'Inquiry manager'}}
  assert.equal((await send(first.args,undefined,auth)).disposition,'accepted')
  const {reviews} = await (await request(origin+'/agents/api/reviews',{headers:{cookie}})).json()
  const review = reviews.find(r=>r.tool==='trowel.lead.reply')
  assert.equal(review.state,'open')
  assert.equal(review.undo.available,false)
  assert.equal(review.summary.target.id,first.selection.replyRef)
  assert.equal(review.summary.text,first.args.text)
  assert.ok(!JSON.stringify(reviews).includes('buyer@'))
  // Collecting the same reviewed effect consumes no second allowance.
  assert.equal((await send(first.args,undefined,auth)).disposition,'accepted')
  await send(second.args,'policy_blocked',auth)
  assert.equal(messages.length,1)
  await adopt(doc) // a later revision must consider the full day's usage
  await send(first.args,'policy_blocked',auth)
  await send(second.args,'policy_blocked',auth)
  assert.equal((await status(first.selection)).disposition,'accepted')
  assert.equal((await status(second.selection)).disposition,'none')
  await adopt(contactPolicy())
  assert.equal((await send(first.args,undefined,auth)).disposition,'accepted')
  assert.equal(messages.length,1)
  // The words written to a person go when the owner erases them, also from the review.
  assert.equal(await checks(site).change('erase',{id:first.item.id,releaseId:first.item.releaseId}),303)
  const after = await (await request(origin+'/agents/api/reviews',{headers:{cookie}})).json()
  assert.deepEqual(after.reviews.find(r=>r.id===review.id).summary,{withheld:['erased']})
})

test('role loss, rejected approval, both Pauses, Business Stop, withdrawal and retirement survive execution checks',async t=>{
  const site = await fixture(t)
  const {post,discovery,qualified,send,adopt,cookie,hold,database,calls} = site
  const {args} = await qualified()
  const held = policy('approval')
  await adopt(held)
  const db = await database()
  const email = 'other-owner@example.invalid'
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('second',?,'Sponsor','owner','active',1)`).bind(email).run()
  await db.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES(?,'second',1,'active','other-subject','admin')`).bind(email).run()
  const alternate = {...access,sub:'other-subject',email,act:{sub:'second-agent',name:'Second'}}
  const role = await hold(fresh(args),alternate)
  await db.prepare("UPDATE oa_operators SET role='admin' WHERE id='second'").run()
  assert.deepEqual(await discovery(alternate),[])
  await send(fresh(args),'forbidden',alternate)
  assert.equal((await role()).state,'refused')
  const reject = await hold(args)
  assert.equal((await reject('reject')).state,'rejected')
  await send(args,'approval_rejected')
  const local = await hold(fresh(args))
  const pause = paused => post('/agents/api/pause',{paused},{cookie})
  assert.equal((await pause(true)).status,200)
  await send(fresh(args),'agents_paused')
  assert.equal((await local()).code,'approval_authority_lost')
  assert.deepEqual(await discovery(access),[])
  assert.equal((await pause(false)).status,200)
  const remote = await hold(fresh(args))
  await adopt(held,{paused:true})
  await send(fresh(args),'agents_paused')
  assert.equal((await remote()).code,'approval_authority_lost')
  await adopt(held)
  const stop = await hold(fresh(args))
  await site.stop()
  await send(fresh(args),401)
  await stop('approve',403)
  await db.prepare('UPDATE bs_settings SET stopped=0').run()
  assert.equal((await stop('reject')).code,'sponsor_unavailable')
  assert.equal((await stop()).state,'refused')
  const withdraw = {...access,consent:'withdrawn'}
  const withdrawn = await hold(fresh(args),withdraw)
  await adopt(held,{revoked:{agents:[],consents:['withdrawn']}})
  const closed = await withdrawn()
  assert.deepEqual([closed.state,closed.code,closed.approvals],['refused','approval_authority_lost',[]])
  await send(fresh(args),401,withdraw)
  const retired = await hold(fresh(args))
  assert.equal((await post('/agents/api/agents/writer/revoke',{},{cookie})).status,200)
  assert.equal((await retired()).state,'refused')
  await site.rebind([])
  await send(fresh(args),401)
  assert.equal(calls.length,0)
})

test('Pause, consent withdrawal or suppression during domain verification stop dispatch',async t=>{
  const site = await fixture(t)
  const {qualified,edge,send,messages,post,cookie} = site
  const {args,item} = await qualified()
  edge.verify = async () => {
    await post('/agents/api/pause',{paused:true},{cookie})
    return Response.json(edge.domain)
  }
  await send(args,'revision_conflict')
  assert.equal((await post('/agents/api/pause',{paused:false},{cookie})).status,200)
  const withdrawn = {...access,consent:'withdraw-at-dispatch'}
  edge.verify = async () => {
    // Leave the policy revision unchanged so only the withdrawn consent can block this claim.
    await site.adopt(contactPolicy(),{revision:2,revoked:{agents:[],consents:[withdrawn.consent]}})
    return Response.json(edge.domain)
  }
  await send(fresh(args),'revision_conflict',withdrawn)
  await send(fresh(args),401,withdrawn)
  assert.equal((await site.status(await site.target(item))).disposition,'none')
  edge.verify = async () => {
    await site.suppress(item)
    return Response.json(edge.domain)
  }
  await send(fresh(args),'revision_conflict')
  assert.equal(messages.length,0)
})

test('retiring the original bearer during domain verification rolls back the native claim',async t=>{
  const site = await fixture(t)
  const {args} = await site.qualified()
  const db = await site.database()
  for (const mode of ['autonomous','approval']) {
    const auth = {...access,jti:randomUUID(),exp:Math.floor(Date.now()/1000)+240}
    await site.adopt(policy(mode))
    const input = fresh(args)
    site.edge.verify = async () => {
      await site.retire(auth)
      return Response.json(site.edge.domain)
    }
    if (mode==='approval') {
      const decide = await site.hold(input,auth)
      const result = await decide()
      assert.deepEqual([result.state,result.code],['refused','approval_authority_lost'])
      await site.send(input,'approval_authority_lost')
    } else await site.send(input,'unauthenticated',auth)
    await site.send(input,401,auth)
    assert.equal(await db.prepare('SELECT count(*) AS n FROM lead_replies').first('n'),0)
    assert.equal(site.messages.length,0)
  }
})
