// Run after build. The mail provider beyond the network is the only simulated part.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { access, contactPolicy } from './reply-fixture.mjs'
import { assessment, checks } from './hosted-worker.mjs'
import { asked, words } from './one-decision-fixture.mjs'

const byApproval = (approver='person:owner') => {
  const policy = autonomousPolicy()
  policy.rules.push({id:'contact',class:'external',do:'approval',approver:[approver],wait:'PT1H'})
  return policy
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
  // Nobody is told to propose a second answer while the first waits for the owner.
  assert.equal(waiting.mayPropose,false)
  // Any agent that may answer reads the words in front of the owner. Any that may look learns that there are some.
  assert.equal(waiting.approval.text,words)
  const outside = async () => (await call('outside.list',{since:'2026-01-01T00:00:00Z'},undefined,{scope:'events:read'})).events.find(event=>event.id===ana.id)
  const proposed = await outside()
  assert.deepEqual([proposed.kind,proposed.waits,proposed.open],['answer_proposed',true,{tool:'trowel.lead.requests',args:{releaseId:ana.releaseId}}])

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
  assert.equal(after.approval.text,undefined)
  await propose(await args(ana),'revision_conflict')

  const read = async path => (await request(origin+path,{headers:{cookie:site.cookie}})).text()
  assert.match(await read('/app/requests'),/<b>Answered from here\. The agent [^<]+ wrote it and [^<]+ approved it, /)
  // The decided page still names the person, and says where that stays and for how long.
  assert.match(await (await open(id)).text(),/ana@example\.invalid[^]+after your decision, until you erase it there or it expires/)
  // The page its link opens says that it shows one request of several.
  const all = '/app/leads?release='+ana.releaseId
  const one = await read(all+'&receipt='+ana.id)
  assert.match(one,/This page shows one request/)
  // The person and their words come before everything about the release, and the page says that nothing else is open.
  assert.ok(one.indexOf('<b>ana@example.invalid</b>')<one.indexOf('Which requests fit your offer'))
  assert.match(one,/No other request is open\./)
  assert.match(await read('/app/requests'),/None of these is open\./)
  const every = await read(all)
  assert.doesNotMatch(every,/This page shows one request/)
  assert.match(every,/<h2>Which requests fit your offer<\/h2>[^]*Not passed on to another company\./)
  assert.doesNotMatch(every,/Release qualification|Processor handoff/)
  // The next one asks again, and says that the same person was answered before.
  const again = await write('ana@example.invalid')
  assert.match(await read(all+'&receipt='+ana.id),new RegExp('One more request is open\\.[^]+receipt='+again.id+'">Open the request'))
  assert.match(await read('/app/requests'),/1 of these is open\./)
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
  const {write,status,args,propose,open,decide,decisions,messages,database,live,publish} = site
  const {fields,save} = assessment(site)
  const declined = await write('no@example.invalid')
  const id = await propose(await args(declined),'approval_required')
  assert.equal((await decide(id,'reject',{reason:'We do not work there.'})).approval.state,'rejected')
  assert.deepEqual([(await status(declined)).approval.reason,(await status(declined)).decision],['We do not work there.','unknown'])
  const {events} = await site.call('outside.list',{since:'2026-01-01T00:00:00Z'},undefined,{scope:'events:read'})
  assert.deepEqual(events.map(event=>[event.id,event.kind,event.waits]),[[declined.id,'wrote',true]])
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
  assert.match(await (await site.request(site.origin+'/app/leads?release='+erased.releaseId+'&receipt='+erased.id,{headers:{cookie:site.cookie}})).text(),
    /The address, the telephone number and the question of this request are erased\./)
  assert.match(await (await site.request(site.origin+'/app/leads?release='+erased.releaseId,{headers:{cookie:site.cookie}})).text(),
    /One of the unknown was erased or has expired\. Whether it had an answer no longer shows here\./)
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
  assert.match(await (await open(old)).text(),/<p>If you decline because it does not fit or needs no answer, record it in Requests as ruled out too\./)
  assert.doesNotMatch(await (await open(old)).text(),/A yes sends nothing/)
  await publish(live,{})
  assert.equal((await status(moved)).approval.outdated,true)
  // The owner reads the same in Requests and on the approval page, before they say a yes that sends nothing.
  assert.match(await (await site.request(site.origin+'/app/requests',{headers:{cookie:site.cookie}})).text(),
    /Open\. An answer waits for your decision, but what it rests on has changed since, so a yes sends nothing\. Decline it/)
  assert.match(await (await open(old)).text(),/What this answer rests on has changed since it was written\. A yes sends nothing\./)
  assert.notEqual((await decide(old)).approval?.state,'executed')
  assert.deepEqual(await decisions(moved),[])
  assert.equal(messages.length,0)
  assert.equal(await (await database()).prepare('SELECT count(*) AS n FROM lead_replies').first('n'),0)
})

test('an owner who may not decide about an answer, or who answered by hand, reads where it stands',async t=>{
  const site = await asked(t)
  const {write,args,propose,open,adopt,messages,origin,cookie,request,database,edge,call,decide} = site
  const list = async () => (await request(origin+'/app/requests',{headers:{cookie}})).text()
  // A policy can name somebody else, so that not every owner decides.
  await adopt(byApproval('role:editor'))
  const theirs = await write('theirs@example.invalid')
  await propose(await args(theirs),'approval_required')
  const shown = await list()
  assert.match(shown,/An answer waits for the decision of an editor of the company\./)
  assert.doesNotMatch(shown,/An answer waits for your decision\./)

  // The answer an owner writes by hand leaves the agent's proposal waiting. Its page says what already went out.
  await adopt(byApproval())
  const item = await write('both@example.invalid')
  const waiting = await propose(await args(item),'approval_required')
  assert.match(await list(),new RegExp('An answer waits for your decision\\.</b> <a href="/agents/approvals/'+waiting))
  const answer = '/app/answer?release='+item.releaseId+'&receipt='+item.id
  assert.match(await (await request(origin+answer,{headers:{cookie}})).text(),/An agent has prepared the words below\.[^]+Which week suits you\?/)
  const form = fields => request(origin+'/app/answer',{method:'POST',redirect:'manual',headers:{origin,cookie},body:new URLSearchParams(fields)})
  const html = await (await form({releaseId:item.releaseId,id:item.id,text:'By hand.',step:'read'})).text()
  const hidden = Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map(m=>[m[1],m[2]]))
  assert.equal((await form({...hidden,text:'By hand.',step:'send'})).status,303)
  assert.match(await list(),/Answered from here\. (?!The agent)[^<]+ wrote it, \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC\. The mail service took the answer\./)
  assert.match(await (await open(waiting)).text(),/This request already has an answer\. A yes sends nothing\./)
  assert.notEqual((await decide(waiting)).approval?.state,'executed')
  assert.equal(messages.length,1)

  // One person asks twice. The answer to the first may not be about the second, which stays open and says so everywhere.
  const first = await write('twice@example.invalid'), second = await write('twice@example.invalid')
  const other = await propose(await args(second),'approval_required')
  edge.post = () => new Response(null,{status:503})
  await decide(await propose(await args(first),'approval_required'))
  assert.match(await (await open(other)).text(),/One other request came from this address\.<\/b> An answer may have gone out to one of them\./)
  await decide(other,'reject')
  const line = item => call('lead.requests',{view:'notices'}).then(({items})=>items.find(({id})=>id===item.id))
  const own = async item => (await (await request(origin+'/app/leads?release='+item.releaseId+'&receipt='+item.id,{headers:{cookie}})).text())
  assert.match(await own(second),/<b>Open\. An answer may have gone to this address after this request, for another request of theirs\. If that settled this one too, open the request and record it as dealt with elsewhere\.<\/b>[^]*>Answer<\/a>/)
  assert.deepEqual([(await line(second)).otherAnswer,(await line(first)).answer],['uncertain','uncertain'])
  await (await database()).prepare("UPDATE lead_replies SET disposition='accepted' WHERE lead_id=?").bind(first.id).run()
  assert.match(await own(second),/<b>Open\. An answer went to this address after this request, for another request of theirs\. If/)
  assert.equal((await line(second)).otherAnswer,'accepted')
  await site.suppress(second)
  assert.deepEqual([(await line(second)).stopped,(await line(second)).wroteAgain],[true,false])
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
