// Run after build. The Worker, its store, its schedule and the agent door are
// real. Only the mail relay or provider beyond the network edge is simulated.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { assessment, checks } from './hosted-worker.mjs'
import { mailRelay } from './relay-fixture.mjs'
import { access, answer, contactPolicy, fixture } from './reply-fixture.mjs'

const block = {scope:'trowel:lead:suppress'}
const shared = {scope:'trowel:lead:stops'}
const key = args => ({...args,idempotency_key:randomUUID()})
const start = '2026-01-01T00:00:00Z'
const footer = '\n\nSent by the company’s automated assistant in response to your inquiry.'

async function company(t) {
  const relay = mailRelay(), site = await fixture(t,undefined,relay)
  const {call,database,scheduled,status} = site
  const stops = async () => (await call('lead.stops',{since:start},undefined,shared)).items
  const suppress = selection => call('lead.suppress',key(selection),undefined,block)
  // The stop goes to the relay after the agent has its answer.
  const until = async states => {
    for (let i=0;i<100;i++) {
      if (JSON.stringify((await stops()).map(stop=>stop.relay))===JSON.stringify(states)) return
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    assert.deepEqual((await stops()).map(stop=>stop.relay),states)
  }
  // Let the wait between attempts pass, then run the real schedule.
  const later = async () => {
    await (await database()).prepare('UPDATE lead_stops SET next_at=0').run()
    await scheduled()
  }
  const again = async args => key({...args,precondition:(await status({releaseId:args.releaseId,replyRef:args.replyRef})).precondition})
  const kept = async () => (await (await database()).prepare('SELECT email FROM lead_stops WHERE email IS NOT NULL').all()).results.length
  return {...site,relay,stops,suppress,until,later,again,kept}
}

test('a stop told to Trowel reaches the relay once, across a lost answer and a restart',async t=>{
  const {relay,qualified,suppress,until,later,rebind,call,send,kept,view,post} = await company(t)
  const buyer = await qualified('Buyer@example.invalid'), other = await qualified('other@example.invalid')
  relay.lose.add('outside/opt-outs')
  await suppress(buyer.selection)
  for (let i=0;i<100 && !relay.optedOut.size;i++) await new Promise(resolve=>setTimeout(resolve,50))
  assert.equal(relay.optedOut.get('buyer@example.invalid'),1)
  await until(['waiting'])
  assert.equal(await kept(),1)
  await rebind([])
  // Meanwhile they confirm the newsletter again on another tool's form. A repeated stop would end it.
  relay.subscribed.add('buyer@example.invalid')
  relay.lose.clear()
  relay.instead['outside/status'] = () => new Response(null,{status:503})
  await later()
  assert.equal(relay.asked('outside/opt-outs').length,1,'without an answer the stop is not repeated')
  delete relay.instead['outside/status']
  await later()
  await until(['given'])
  await later()
  await call('lead.suppress',key(buyer.selection),'revision_conflict',block)
  await later()
  const told = relay.asked('outside/opt-outs')
  assert.deepEqual(told.map(call=>call.opt_outs.map(stop=>stop.email)),[['Buyer@example.invalid']])
  assert.ok(Math.abs(Date.now()-Date.parse(told[0].opt_outs[0].at))<60_000,'with the time it was said')
  assert.ok(relay.subscribed.has('buyer@example.invalid'))
  assert.equal(await kept(),0)
  // Everybody else is answered as before, as outside mail and nothing else.
  assert.deepEqual(await send(other.args),{disposition:'accepted',delivery:'unconfirmed'})
  const [{messageKey,listUnsubscribe,...mail}] = relay.messages
  assert.deepEqual(mail,{to:'other@example.invalid',subject:'Re: Your request',text:answer+footer})
  assert.match(messageKey,/^reply:[0-9a-f-]{36}$/)
  assert.match(listUnsubscribe,/^<https:/)
  assert.match(await view(assessment({view,call}).path(other.item)),/Accepted by Run Edit Run · delivery unconfirmed[^]+Look in the list of sent mails at <a href="[^"]+">Run Edit Run<\/a> for other@example\.invalid/)
  // A sign-in link says the person asked for it, so their own opt-out does not lock them out.
  relay.stop('owner@example.invalid')
  assert.equal((await post('/auth/magic-link',{email:'owner@example.invalid'})).status,202)
  for (let i=0;i<100 && !relay.links.length;i++) await new Promise(resolve=>setTimeout(resolve,50))
  assert.deepEqual(relay.links.map(link=>[link.to,link.kind]),[['owner@example.invalid','auth']])
  // A relay that does not know the word refuses the mail whole. The link still goes, without it.
  const plain = []
  relay.instead.send = mail => {
    if (mail.kind) return Response.json({code:'managed_mail_message_invalid'},{status:400})
    plain.push(mail.to)
    return Response.json({accepted:true,queued:true,messageId:'<plain@relay.example.invalid>'},{status:202})
  }
  assert.equal((await post('/auth/magic-link',{email:'owner@example.invalid'})).status,202)
  for (let i=0;i<100 && !plain.length;i++) await new Promise(resolve=>setTimeout(resolve,50))
  assert.deepEqual(plain,['owner@example.invalid'])
  assert.equal(relay.messages.length,1)
})

test('a stop outlives erasure, is never repeated when nobody can tell, and an earlier list stays put',async t=>{
  const site = await company(t)
  const {relay,qualified,suppress,until,later,kept,stops} = site
  const buyer = await qualified('buyer@example.invalid')
  relay.instead['outside/status'] = () => new Response(null,{status:500})
  await suppress(buyer.selection)
  // The owner erases the contact before the relay ever answered.
  assert.equal(await checks(site).change('erase',{id:buyer.item.id,releaseId:buyer.item.releaseId}),303)
  await until(['waiting'])
  assert.equal(relay.optedOut.size,0)
  delete relay.instead['outside/status']
  await later()
  await until(['given'])
  assert.equal(relay.optedOut.get('buyer@example.invalid'),1)
  assert.equal(await kept(),0)
  assert.equal((await stops())[0].email,null)
  // The relay already knew this person and has no time for it, so after a lost answer its list proves nothing.
  const known = await qualified('known@example.invalid')
  relay.stop('known@example.invalid',null)
  relay.lose.add('outside/opt-outs')
  await suppress(known.selection)
  for (let i=0;i<100 && relay.optedOut.get('known@example.invalid')<2;i++) await new Promise(resolve=>setTimeout(resolve,50))
  relay.heardAt.set('known@example.invalid',null)
  relay.lose.clear()
  await until(['given','waiting'])
  await later()
  await until(['given','unconfirmed'])
  await later()
  assert.equal(relay.optedOut.get('known@example.invalid'),2)
})

test('the relay’s own time settles a lost answer and a stop carried from another tool',async t=>{
  const {relay,qualified,suppress,until,later,call,stops} = await company(t)
  const old = '2025-01-01T00:00:00Z', times = email => relay.optedOut.get(email)
  const record = stops => call('lead.record_stop',key({source:'mailing-list',stops}),undefined,shared)
  // Both opted out long ago and confirmed the newsletter since. Now they tell Trowel to stop.
  const lost = await qualified('lost@example.invalid'), late = await qualified('late@example.invalid')
  for (const email of ['lost@example.invalid','late@example.invalid','carried@example.invalid','untimed@example.invalid']) {
    relay.stop(email,old)
    relay.subscribed.add(email)
  }
  // Once the relay fails before it did anything, once its answer is lost afterwards.
  relay.instead['outside/opt-outs'] = () => new Response(null,{status:503})
  await suppress(lost.selection)
  await until(['waiting'])
  delete relay.instead['outside/opt-outs']
  assert.equal(times('lost@example.invalid'),1)
  await later()
  await until(['given'])
  assert.equal(times('lost@example.invalid'),2)
  relay.lose.add('outside/opt-outs')
  await suppress(late.selection)
  await until(['given','waiting'])
  relay.lose.clear()
  await later()
  await until(['given','given'])
  assert.equal(times('late@example.invalid'),2,'the relay heard this one after they said it')
  // A newer stop from another tool is passed on. One without a time may be the old one.
  // An opt-out the relay has no time for is an old one, so that stop is passed on too.
  relay.stop('timeless@example.invalid',null)
  relay.subscribed.add('timeless@example.invalid')
  await record([{email:'carried@example.invalid',stoppedAt:new Date().toISOString()},{email:'untimed@example.invalid'},
    {email:'timeless@example.invalid',stoppedAt:new Date().toISOString()}])
  await until(['given','given','given','given','given'])
  assert.equal(times('carried@example.invalid'),2)
  assert.equal(times('timeless@example.invalid'),2)
  assert.equal(times('untimed@example.invalid'),1)
  assert.deepEqual([...relay.subscribed],['untimed@example.invalid'])
  // An agent carried these stops to the other tool, which reads them back with a later time.
  const before = await stops()
  assert.deepEqual(await record([{email:'lost@example.invalid',stoppedAt:new Date().toISOString()}]),{recorded:0,alreadyStopped:1,invalid:[]})
  assert.deepEqual(await stops(),before)
  await later()
  assert.equal(times('lost@example.invalid'),2)
})

test('a long carried list goes out together, behind the people who told Trowel, and for 30 days at most',async t=>{
  const {relay,qualified,suppress,later,call,stops,kept,database} = await company(t)
  const buyer = await qualified('buyer@example.invalid')
  relay.instead['outside/status'] = () => new Response(null,{status:503})
  const list = Array.from({length:500},(_,i)=>({email:'left-'+i+'@example.invalid'}))
  assert.equal((await call('lead.record_stop',key({source:'mailing-list',stops:list}),undefined,shared)).recorded,500)
  await suppress(buyer.selection)
  assert.equal(await kept(),501)
  delete relay.instead['outside/status']
  // The relay does not say which address it cannot use. The others still arrive, once each.
  relay.instead['outside/opt-outs'] = ({emails}) => emails.includes('left-7@example.invalid') ? new Response(null,{status:400}) : undefined
  const asked = relay.asked('outside/status').length
  await later()
  assert.equal(relay.asked('outside/status')[asked].emails[0],'buyer@example.invalid')
  assert.equal(relay.optedOut.size,500)
  assert.ok([...relay.optedOut.values()].every(times=>times===1))
  assert.ok(relay.asked('outside/opt-outs').length<25)
  assert.equal(await kept(),0)
  const rows = []
  for (let after;;) {
    const page = await call('lead.stops',after ? {after} : {since:start},undefined,shared)
    rows.push(...page.items)
    if (!(after = page.next)) break
  }
  assert.deepEqual([rows.length,rows.filter(row=>row.relay==='refused').length,rows.filter(row=>row.relay==='given').length],[501,1,500])
  // Nobody answered for 30 days. The address goes and the stop is not passed on late.
  const other = await qualified('other@example.invalid')
  relay.instead['outside/status'] = () => new Response(null,{status:503})
  await suppress(other.selection)
  await (await database()).prepare("UPDATE lead_reply_suppressions SET recorded_at=recorded_at-30*86400000 WHERE digest IN (SELECT digest FROM lead_stops WHERE state='waiting')").run()
  delete relay.instead['outside/status']
  await later()
  assert.equal(await kept(),0)
  assert.equal(relay.optedOut.has('other@example.invalid'),false)
  assert.equal((await stops()).find(stop=>stop.source==='trowel').relay,'not_given')
})

test('a list the relay takes only in parts loses nobody and repeats nobody',async t=>{
  const {relay,until,later,call,database,scheduled} = await company(t)
  const people = name => [1,2,3,4].map(i=>name+i+'@example.invalid')
  const record = emails => call('lead.record_stop',key({source:'mailing-list',
    stops:emails.map(email=>({email,stoppedAt:new Date().toISOString()}))}),undefined,shared)
  const heard = emails => emails.map(email=>relay.optedOut.get(email) ?? 0)
  // The relay limits the first half after it refused the whole. It knows them all from long ago, without a time.
  const known = people('known')
  known.forEach(email=>relay.stop(email,null))
  relay.instead['outside/opt-outs'] = ({emails}) => new Response(null,{status:emails.length===4 ? 400 : 429})
  await record(known)
  await until(Array(4).fill('waiting'))
  for (let i=0;i<100 && relay.asked('outside/opt-outs').length<2;i++) await new Promise(resolve=>setTimeout(resolve,50))
  delete relay.instead['outside/opt-outs']
  await later()
  await until(Array(4).fill('given'))
  assert.deepEqual(heard(known),[2,2,2,2])
  // While one half is on its way, the claim on the other lapses and the schedule takes it.
  const slow = people('slow')
  let lapsed = false
  relay.instead['outside/opt-outs'] = async ({emails}) => {
    if (emails.includes('slow1@example.invalid') && emails.length>1) return new Response(null,{status:400})
    if (lapsed || !emails.includes('slow1@example.invalid')) return
    lapsed = true
    await (await database()).prepare('UPDATE lead_stops SET next_at=0 WHERE email NOT IN (SELECT value FROM json_each(?))').bind(JSON.stringify(emails)).run()
    await scheduled()
  }
  await record(slow)
  await until(Array(8).fill('given'))
  assert.ok(lapsed)
  assert.deepEqual(heard(slow),[1,1,1,1])
})

test('a stop made elsewhere holds a reply already drafted and approved, and a person decides about a later request',async t=>{
  const site = await company(t)
  const {relay,qualified,adopt,hold,send,status,view,stops,suppress,plan,capture,until,later,call,request,origin,cookie} = site
  const {path} = assessment(site)
  const buyer = await qualified('buyer@example.invalid'), other = await qualified('other@example.invalid')
  const policy = autonomousPolicy()
  policy.rules.push({id:'hold',class:'external',do:'approval',approver:['person:owner'],wait:'PT1H'})
  await adopt(policy)
  const decide = await hold(buyer.args), decideOther = await hold(other.args)
  // Whoever approves a stop for good reads that the address goes to the relay too.
  policy.rules.push({id:'for-good',class:'destructive',do:'approval',approver:['person:owner'],wait:'PT1H'})
  await adopt(policy)
  const held = await call('lead.suppress',key(other.selection),'approval_required',block)
  const {approval} = await (await request(origin+'/agents/api/approvals/'+held,{headers:{cookie}})).json()
  assert.match(approval.summary.items.join('\n'),/mail relay is told this address/)
  policy.rules.pop()
  await adopt(policy)
  relay.stop('buyer@example.invalid',null)
  // The owner approves both replies.
  const refused = await decide()
  assert.equal(refused.state,'refused')
  assert.match(JSON.stringify(refused),/recipient_opted_out/)
  assert.notEqual((await decideOther()).state,'refused')
  assert.deepEqual(relay.messages.map(mail=>mail.to),['other@example.invalid'])
  await adopt(contactPolicy())
  const {eligibility,disposition,stop} = await status(buyer.selection)
  assert.deepEqual([eligibility,disposition],['suppressed','none'])
  assert.deepEqual([stop.source,stop.stoppedAt,stop.relay,stop.wroteAgain],['mail-relay',null,'given',null])
  assert.match(await send(key(buyer.args),'revision_conflict'),/told another of the company’s tools/)
  assert.match(await view(path(buyer.item)),/told <b>another of the company’s tools[^<]*<\/b> to stop · time unknown/)
  await later()
  assert.deepEqual(relay.asked('outside/opt-outs'),[],'the relay’s own stop never goes back to it')
  // A request that came in after the stop was found here is later, even with the time unknown.
  assert.equal((await status((await plan(await capture('buyer@example.invalid',false))).selection)).stop.wroteAgain,true)
  // Someone told Trowel to stop and then wrote in again.
  await suppress(other.selection)
  await until(['given','given'])
  const back = await plan(await capture('other@example.invalid',false))
  const next = await status(back.selection)
  assert.deepEqual([next.eligibility,next.stop.source,next.stop.wroteAgain],['suppressed','trowel',true])
  assert.equal((await status(other.selection)).stop.wroteAgain,false)
  assert.match(await view(path(back.item)),/wrote in again after they stopped/)
  assert.deepEqual((await stops()).map(item=>item.source),['mail-relay','trowel'])
  assert.equal(relay.messages.length,1)
})

test('an unanswered question holds the reply and every other refusal stays apart from an opt-out',async t=>{
  const {relay,qualified,call,send,status,again,stops,later} = await company(t)
  const buyer = await qualified('buyer@example.invalid')
  const holds = async (code,answers) => {
    for (const reply of answers) {
      relay.instead['outside/status'] = reply
      await send(await again(buyer.args),code)
    }
    delete relay.instead['outside/status']
  }
  await holds('relay_unanswered',[()=>new Response(null,{status:503}),()=>new Response('<html>'),()=>Response.json({}),
    ()=>Response.json({outside:'on'}),()=>Response.json({outside:'on',opted_out:[]}),
    ()=>Response.json({outside:'later',opted_out:[],invalid:[]}),()=>new Response(null,{status:302,headers:{location:'https://elsewhere.example.invalid/'}})])
  await holds('relay_refused_sender',[()=>new Response(null,{status:401})])
  await holds('recipient_invalid',[()=>Response.json({outside:'on',opted_out:[],invalid:['buyer@example.invalid']})])
  relay.outside = 'off'
  await send(await again(buyer.args),'outside_mail_off')
  relay.outside = 'on'
  relay.signed = false
  assert.deepEqual(await send(await again(buyer.args)),{disposition:'not_sent',delivery:'unconfirmed',reason:'domain_unsigned'})
  relay.instead.send = () => Response.json({code:'business_mail_reply_address_forbidden'},{status:403})
  assert.equal((await send(await again(buyer.args))).reason,'reply_address_forbidden')
  delete relay.instead.send
  // The relay limits questions and mail. The answer says whose limit it was and until when.
  const limited = limit => () => Response.json({code:'managed_mail_limited',limit,retry_after:120},{status:429,headers:{'Retry-After':'120'}})
  relay.instead['outside/status'] = limited('tool')
  assert.match(await send(await again(buyer.args),'relay_limited'),/Limit: tool\..*Wait 120 seconds/)
  delete relay.instead['outside/status']
  for (const [said,named] of [['person','person'],['something new','company']]) {
    const {args} = await qualified(named+'@example.invalid')
    relay.instead.send = limited(said)
    const {disposition,limit,retryAfter} = await send(args)
    assert.deepEqual([disposition,limit],['rate_limited',named])
    assert.ok(Math.abs(Date.parse(retryAfter)-Date.now()-120_000)<10_000)
  }
  delete relay.instead.send
  assert.equal(relay.asked('send').length,4)
  assert.deepEqual(relay.messages,[])
  assert.deepEqual(await stops(),[])
  const before = await status(buyer.selection)
  assert.deepEqual([before.eligibility,before.disposition,before.attempt],['eligible','none',null])
  // Nothing was spent. The same draft goes once the company has settled it.
  relay.signed = true
  assert.equal((await send(await again(buyer.args))).disposition,'accepted')
  // A hold on a later attempt puts the earlier refusal back, and the correction still goes.
  const recover = {scope:access.scope+' trowel:lead:recover'}
  const fix = await qualified('fix@example.invalid')
  relay.instead.send = () => Response.json({code:'managed_mail_message_invalid'},{status:400})
  assert.deepEqual(await send(fix.args),{disposition:'rejected',delivery:'unconfirmed'})
  delete relay.instead.send
  const corrected = async () => key({...fix.args,text:'Trials are available by request.',
    precondition:(await call('lead.reply_status',fix.selection,undefined,recover)).precondition})
  const refused = await call('lead.reply_status',fix.selection,undefined,recover)
  assert.deepEqual([refused.eligibility,refused.attempt],['correction_required',1])
  relay.signed = false
  assert.equal((await send(await corrected(),undefined,recover)).reason,'domain_unsigned')
  assert.deepEqual(await call('lead.reply_status',fix.selection,undefined,recover),refused)
  relay.signed = true
  assert.equal((await send(await corrected(),undefined,recover)).disposition,'accepted')
  assert.equal((await call('lead.reply_status',fix.selection,undefined,recover)).attempt,2)
  // This person stops between the question and the send.
  const quick = await qualified('quick@example.invalid')
  relay.instead.send = () => relay.stop('quick@example.invalid')
  assert.deepEqual(await send(quick.args),{disposition:'rejected',delivery:'unconfirmed',reason:'opted_out'})
  assert.equal((await status(quick.selection)).stop.source,'mail-relay')
  // The relay has a second word for somebody who wants no letters. It counts the same.
  const never = await qualified('never@example.invalid')
  relay.instead.send = () => Response.json({code:'business_mail_recipient_did_not_ask'},{status:403})
  assert.deepEqual(await send(never.args),{disposition:'rejected',delivery:'unconfirmed',reason:'opted_out'})
  assert.equal((await status(never.selection)).eligibility,'suppressed')
  delete relay.instead.send
  // This one stops while the relay still has the accepted mail in its queue.
  const [id] = relay.outcomes.keys()
  // The relay cannot tell whether an accepted mail arrived. Its key is free now, so nothing may go again.
  relay.outcomes.set(id,{messageId:id,outcome:'unconfirmed'})
  const accepted = relay.asked('send').length
  assert.equal((await status({...buyer.selection,checkDelivery:true})).delivery,'unconfirmed')
  await send(await again(buyer.args),'revision_conflict')
  await send(key({...buyer.args,precondition:(await call('lead.reply_status',buyer.selection,undefined,recover)).precondition}),'revision_conflict',recover)
  assert.equal(relay.asked('send').length,accepted)
  relay.stop('buyer@example.invalid')
  relay.outcomes.set(id,{messageId:id,outcome:'refused',reason:'business_mail_recipient_opted_out'})
  assert.equal((await status({...buyer.selection,checkDelivery:true})).delivery,'suppressed')
  await later()
  assert.equal((await status(buyer.selection)).eligibility,'suppressed')
  assert.deepEqual((await stops()).map(stop=>[stop.source,stop.stoppedAt]),
    [['mail-relay',null],['mail-relay',null],['mail-relay',relay.heardAt.get('buyer@example.invalid')]])
  assert.deepEqual(relay.asked('outside/opt-outs'),[])
  // Asked about one person, the relay names a stop that nobody can read. It counts, and the answer stays here.
  const odd = await qualified('odd@example.invalid'), before2 = relay.asked('send').length
  relay.instead['outside/status'] = () => Response.json({outside:'on',opted_out:['odd at example.invalid'],invalid:[]})
  await send(odd.args,'recipient_opted_out')
  assert.equal(relay.asked('send').length,before2)
})

test('erasing a person clears held calls that name them, and no stop gets lost with it',async t=>{
  const site = await fixture(t)
  const {call,qualified,adopt,database,request,post,origin,cookie,status,plan,capture} = site
  const buyer = await qualified('buyer@example.invalid')
  await call('lead.suppress',key(buyer.selection),undefined,block)
  const policy = autonomousPolicy()
  policy.rules.push({id:'hold',class:'sensitive',do:'approval',approver:['person:owner'],wait:'PT1H'})
  await adopt(policy)
  const holding = async () => (await (await database()).prepare(`SELECT id FROM agent_door_approvals
    WHERE instr(saved||coalesce(result,''),'buyer@example.invalid')>0`).all()).results.length
  const decide = async id => {
    const path = '/agents/api/approvals/'+id
    const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
    assert.equal((await post(path+'/approve',{revision,summary_sha256},{cookie})).status,200)
  }
  // An approved read of the stops keeps its answer, with addresses, until it is collected.
  await decide(await call('lead.stops',{since:start},'approval_required',shared))
  assert.equal(await holding(),1)
  // Stops of another tool wait for the owner, who meanwhile erases one of the people.
  const waits = {source:'mailing-list',stops:[{email:'buyer@example.invalid'},{email:'left@example.invalid'}],idempotency_key:'waits'}
  await call('lead.record_stop',waits,'approval_required',shared)
  assert.equal(await holding(),2)
  assert.equal(await checks(site).change('erase',{id:buyer.item.id,releaseId:buyer.item.releaseId}),303)
  assert.equal(await holding(),0)
  await adopt(contactPolicy())
  await call('lead.record_stop',waits,'subject_erased',shared)
  assert.deepEqual(await call('lead.record_stop',key(waits),undefined,shared),{recorded:1,alreadyStopped:1,invalid:[]})
  assert.equal((await status((await plan(await capture('left@example.invalid',false))).selection)).eligibility,'suppressed')
})

test('with its own mail provider an agent carries stops both ways, each safe to repeat',async t=>{
  const site = await fixture(t)
  const {call,capture,plan,qualified,send,status,discovery,messages,calls,view} = site
  const read = (args,code,auth=shared) => call('lead.stops',args,code,auth)
  const record = (args,code,auth=shared) => call('lead.record_stop',args,code,auth)
  const mailing = {source:'mailing-list',stops:[{email:'Left@example.invalid',stoppedAt:'2026-03-01T10:00:00Z'},
    {email:'left@example.invalid'},{email:'gone@example.invalid'},{email:'not an address'}]}
  // No permission an existing token can hold reaches either tool.
  const old = [access.scope,block.scope,'trowel:lead:read trowel:lead:manage','trowel:lead:*','trowel:*','*']
  for (const scope of old) {
    assert.ok(!(await discovery({scope})).some(tool=>/lead\.(stops|record_stop)$/.test(tool.name)))
    await read({since:start},403,{scope})
    await record(mailing,403,{scope})
  }
  assert.deepEqual((await discovery(shared)).map(tool=>tool.name),['trowel.lead.record_stop','trowel.lead.stops'])
  const first = await read({since:start})
  assert.deepEqual([first.items,first.next],[[],null])
  assert.deepEqual(await record(mailing),{recorded:2,alreadyStopped:0,invalid:[3]})
  assert.deepEqual(await record(mailing),{recorded:0,alreadyStopped:2,invalid:[3]})
  for (const source of ['trowel','mail-relay','Mailing list','']) await record({...mailing,source},'invalid_arguments')
  await read({},'invalid_arguments')
  await read({since:start,after:'1-1'},'invalid_arguments')
  // They now fill in the form. A draft cannot leave and the owner sees why.
  const left = await plan(await capture('left@example.invalid',false))
  const state = await status(left.selection)
  assert.deepEqual([state.eligibility,state.stop.source,state.stop.stoppedAt,state.stop.wroteAgain],
    ['suppressed','mailing-list','2026-03-01T10:00:00.000Z',true])
  assert.match(await send(left.args,'revision_conflict'),/told mailing-list to stop.*wrote in again since\. Tell the owner/)
  assert.match(await view(assessment(site).path(left.item)),/told <b>mailing-list<\/b> to stop at 2026-03-01T10:00:00.000Z/)
  // A stop told to Trowel comes out for the other tool, in pages and from a time.
  const buyer = await qualified('buyer@example.invalid')
  await call('lead.suppress',key(buyer.selection),undefined,block)
  const pages = []
  for (let after;;) {
    const page = await read(after ? {after,limit:1} : {since:start,limit:1})
    pages.push(...page.items)
    if (!(after = page.next)) break
  }
  assert.deepEqual(pages.map(stop=>[stop.email,stop.source,stop.relay]),[['left@example.invalid','mailing-list','not_given'],
    [null,'mailing-list','not_given'],['buyer@example.invalid','trowel','not_given']])
  assert.deepEqual((await read({since:start})).items,pages)
  assert.deepEqual((await read({since:pages.at(-1).recordedAt})).items,pages.slice(-1))
  assert.equal((await read({since:first.nextSince})).items.length,3)
  assert.deepEqual((await read({since:new Date(Date.now()+60_000).toISOString()})).items,[])
  // Everybody else is answered through the company's own provider as before.
  const other = await qualified('other@example.invalid')
  assert.deepEqual(await send(other.args),{disposition:'accepted',delivery:'unconfirmed'})
  assert.deepEqual(messages.map(({body})=>[body.to,body.text]),[[['other@example.invalid'],answer+footer]])
  assert.ok(calls.every(([,url])=>url.startsWith('https://api.resend.com/')))
})

const reading = {scope:'stops:read'}, taking = {scope:'stops:write'}
const buoy = 'Buoy, the stop link in a message'

test('the two calls every tool shares carry stops through a company with its own mail provider',async t=>{
  const site = await fixture(t)
  const {call,capture,plan,qualified,send,status,discovery,messages,adopt,hold,edge,scheduled,database,view,posts} = site
  const read = since => call('stops.read',since===undefined ? {} : {since},undefined,reading)
  const take = (stops,since) => call('stops.take',key({stops,...(since!==undefined && {since})}),undefined,taking)
  assert.deepEqual([...await discovery(reading),...await discovery(taking)].map(tool=>[tool.name,tool.title]),
    [['trowel.stops.read','Read who said stop'],['trowel.stops.take','Take stops said elsewhere']])
  for (const scope of ['trowel:*','*','trowel:lead:stops']) await call('stops.read',{},403,{scope})
  assert.deepEqual(await read(),{stops:[],mark:'',more:false,address_unknown:0})
  assert.deepEqual(await take([]),{taken:0,already:0,newer_yes:[],unreadable:[]})
  // An approved answer waits when the stop arrives, in another spelling and from a tool Trowel does not know.
  const buyer = await qualified('Buyer@example.invalid'), other = await qualified('other@example.invalid')
  const policy = autonomousPolicy()
  policy.rules.push({id:'hold',class:'external',do:'approval',approver:['person:owner'],wait:'PT1H'})
  await adopt(policy)
  const decide = await hold(buyer.args)
  const said = {email:' "Buyer" <BUYER@Example.invalid> ',at:'2026-03-01T10:00:00Z',said_to:buoy}
  const first = await take([said,{email:'not an address',at:'2026-03-01',said_to:buoy},{email:'new@example.invalid',at:'someday',said_to:buoy},
    {email:'new@example.invalid',at:'2026-02-31T10:00:00Z',said_to:buoy}],'')
  assert.deepEqual([first.taken,first.already,first.unreadable,first.stops],[1,0,[{row:1,why:'address'},{row:2,why:'day'},{row:3,why:'day'}],[]])
  const refused = await decide()
  assert.equal(refused.state,'refused')
  await adopt(contactPolicy())
  assert.match(await send(key(buyer.args),'revision_conflict'),/told the company \(Buoy, the stop link in a message\) to stop on 2026-03-01/)
  assert.equal((await status(buyer.selection)).eligibility,'suppressed')
  assert.match(await view(assessment(site).path(buyer.item)),/told <b>the company \(Buoy, the stop link in a message\)<\/b> to stop at 2026-03-01/)
  assert.deepEqual(messages,[])
  // The same stop again, with its time or its day alone, and an older one change nothing.
  const again = await take([said,{...said,at:'2026-03-01'},{...said,at:'2025-12-24T10:00:00Z'}],first.mark)
  assert.deepEqual([again.taken,again.already,again.stops,again.mark],[0,1,[],first.mark])
  assert.deepEqual((await read()).stops,[{email:'buyer@example.invalid',at:'2026-03-01T10:00:00.000Z',said_to:buoy}])
  // Said again on a later day, it goes on with that day to every tool, whatever mark that tool has. Then it is a repeat too.
  const later = await take([{...said,at:'2026-04-01T08:00:00Z',said_to:'Dial, a call'}],first.mark)
  assert.deepEqual([later.taken,later.already,later.stops],[1,0,[]])
  const buyerSaid = {email:'buyer@example.invalid',at:'2026-04-01T08:00:00.000Z',said_to:'Dial, a call'}
  assert.deepEqual((await read(first.mark)).stops,[buyerSaid])
  assert.equal((await take([buyerSaid])).already,1)
  // Somebody else gets the answer and reports it as spam. The schedule finds out from the provider.
  assert.equal((await send(other.args)).disposition,'accepted')
  await scheduled()
  assert.equal((await status(other.selection)).stop,null)
  edge.event = 'complained'
  await scheduled()
  const [spam] = (await read(later.mark)).stops
  assert.deepEqual([spam.email,spam.said_to],['other@example.invalid','Trowel, an answer reported as spam'])
  assert.ok(Math.abs(Date.now()-Date.parse(spam.at))<60_000)
  assert.equal((await status((await qualified('other@example.invalid')).selection)).eligibility,'suppressed')
  // A person Trowel has never seen, and one who told Trowel, whom the owner then erases.
  const mark = (await read()).mark
  assert.equal((await take([{email:'gone@example.invalid',at:'2026-03-02',said_to:buoy}])).taken,1)
  const erased = await qualified('erased@example.invalid')
  await call('lead.suppress',key(erased.selection),undefined,block)
  assert.deepEqual((await read(mark)).stops.map(stop=>[stop.email,stop.at.slice(0,10)===new Date().toISOString().slice(0,10),stop.said_to]),
    [['gone@example.invalid',false,buoy],['erased@example.invalid',true,'Trowel, after their inquiry']])
  assert.equal(await checks(site).change('erase',{id:erased.item.id,releaseId:erased.item.releaseId}),303)
  assert.equal((await take([{email:'erased@example.invalid',at:'2026-06-01',said_to:buoy}])).already,1)
  const left = await read(mark)
  assert.deepEqual([left.stops.map(stop=>stop.email),left.address_unknown],[['gone@example.invalid'],1])
  assert.equal((await status((await plan(await capture('gone@example.invalid',false))).selection)).eligibility,'suppressed')
  const db = await database()
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM lead_stops WHERE email LIKE 'erased@%'").first('n'),0)
  // A request still goes to the company's own receiver. The yes to marketing they have taken back since does not.
  const keen = await capture('keen@example.invalid'), calm = await capture('calm@example.invalid')
  await db.prepare('UPDATE lead_receipts SET marketing=1 WHERE id IN (?,?)').bind(keen.id,calm.id).run()
  assert.equal((await take([{email:'keen@example.invalid',at:new Date().toISOString(),said_to:buoy}])).taken,1)
  for (const item of [keen,calm]) await call('lead.handoff',item)
  assert.deepEqual(posts.map(post=>JSON.parse(post.raw)).map(body=>[body.email,body.marketing]),[['keen@example.invalid',false],['calm@example.invalid',true]])
  // A thousand old stops in one call, then page by page without a gap.
  const old = Array.from({length:1000},(_,i)=>({email:'old-'+i+'@example.invalid',at:'2024-06-01',said_to:'An old list'}))
  const before = await read()
  const many = await take(old,before.mark)
  assert.deepEqual([many.taken,many.stops,many.more],[1000,[],false])
  const one = await read(''), two = await read(one.mark)
  assert.deepEqual([one.more,two.more,two.mark],[true,false,many.mark])
  assert.deepEqual([...one.stops,...two.stops],[...before.stops,...old.map(stop=>({...stop,at:'2024-06-01T23:59:59.999Z'}))])
  // After 30 days the addresses of people who are no contact go. The stops stay.
  await db.prepare('UPDATE lead_reply_suppressions SET recorded_at=recorded_at-31*86400000').run()
  await scheduled()
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM lead_stops WHERE email IS NOT NULL').first('n'),0)
  assert.deepEqual([(await read()).stops.map(stop=>stop.email).sort(),(await read()).address_unknown],
    [['buyer@example.invalid','gone@example.invalid','keen@example.invalid','other@example.invalid'],1001])
  assert.equal((await status((await plan(await capture('old-7@example.invalid',false))).selection)).eligibility,'suppressed')
  assert.equal(messages.length,1)
})

const dayLong = 86_400_000, ago = (days,time) => {
  const at = new Date(Date.now()-days*dayLong).toISOString()
  return time ? at.slice(0,11)+time : at
}

test('the later of two stops counts and travels, whoever heard it',async t=>{
  const site = await fixture(t)
  const {call,capture,qualified,database,scheduled,posts,suppress,view} = site
  const db = await database()
  const read = since => call('stops.read',{since},undefined,reading)
  const take = (stops,since) => call('stops.take',key({stops,...(since!==undefined && {since})}),undefined,taking)
  const record = (source,...stops) => call('lead.record_stop',key({source,stops}),undefined,shared)
  const yes = async (email,at) => {
    const item = await capture(email)
    await db.prepare('UPDATE lead_receipts SET marketing=1,captured_at=? WHERE id=?').bind(at,item.id).run()
    return item
  }
  // The person told Trowel again since. Whoever hands over the older stop hears of the later one, once.
  const ana = {email:'ana@example.invalid',at:ago(20),said_to:buoy}
  const {mark} = await take([ana],'')
  await suppress((await qualified('ana@example.invalid')).item)
  const round = await take([ana],mark)
  assert.deepEqual([round.already,round.stops.map(stop=>[stop.email,stop.said_to])],[1,[['ana@example.invalid','Trowel, after their inquiry']]])
  const next = await take(round.stops,mark)
  assert.deepEqual([next.already,next.stops],[1,[]])
  // A later day counts from any tool, also in the older call. The same day may be the stop that went there from here.
  await take([{email:'bea@example.invalid',at:ago(9),said_to:buoy}])
  const bea = await yes('bea@example.invalid',ago(6))
  assert.match(await view(assessment(site).path(bea)),/Marketing allowed/)
  assert.deepEqual(await record('mailing-list',{email:'bea@example.invalid',stoppedAt:ago(3)}),{recorded:1,alreadyStopped:0,invalid:[]})
  assert.deepEqual(await record('mailing-list',{email:'bea@example.invalid',stoppedAt:ago(5)}),{recorded:0,alreadyStopped:1,invalid:[]})
  assert.match(await view(assessment(site).path(bea)),/Marketing off/)
  // A day alone on the day of a known stop is news when the person wrote in between.
  await take([{email:'cy@example.invalid',at:ago(4,'08:00:00Z'),said_to:buoy},{email:'di@example.invalid',at:ago(4,'08:00:00Z'),said_to:buoy}])
  const cy = await yes('cy@example.invalid',ago(4,'12:00:00.000Z'))
  const evening = ['cy','di'].map(name=>({email:name+'@example.invalid',at:ago(4).slice(0,10),said_to:'A call in the evening'}))
  const taken = await take(evening)
  assert.deepEqual([taken.taken,taken.already],[1,1])
  assert.equal((await take(evening)).already,2)
  for (const item of [bea,cy]) await call('lead.handoff',item)
  assert.deepEqual(posts.map(post=>JSON.parse(post.raw)).map(body=>[body.email,body.marketing]),[['bea@example.invalid',false],['cy@example.invalid',false]])
  // One word is a place where somebody said it and no name of a tool. It travels as it came.
  await take([{email:'word@example.invalid',at:ago(2),said_to:'phone'}])
  assert.equal((await read('')).stops.find(stop=>stop.email==='word@example.invalid').said_to,'phone')
  assert.equal(await db.prepare("SELECT source FROM lead_stops WHERE email='word@example.invalid'").first('source'),'“phone”')
  // A lost answer can be collected. Run again later under another key, the call says the same.
  const again = {stops:[ana],since:'',idempotency_key:'lost'}, answered = await call('stops.take',again,undefined,taking)
  await scheduled()
  assert.deepEqual(await call('stops.take',again,undefined,taking),answered)
  assert.deepEqual(await call('stops.take',key(again),undefined,taking),answered)
})

test('a later stop that only the relay heard counts here, and an unclear answer never lets mail or a yes through',async t=>{
  const {relay,qualified,capture,call,status,plan,send,database,posts,kept,until} = await company(t)
  const db = await database()
  const take = stops => call('stops.take',key({stops}),undefined,taking)
  const yes = async (name,at=ago(5)) => {
    const item = await capture(name+'@example.invalid')
    await db.prepare('UPDATE lead_receipts SET marketing=1,captured_at=? WHERE id=?').bind(at,item.id).run()
    return item
  }
  await take([{email:'eve@example.invalid',at:ago(9),said_to:buoy}])
  for (let i=0;i<100 && await kept();i++) await new Promise(resolve=>setTimeout(resolve,50))
  const eve = await yes('eve'), fay = await yes('fay'), gil = await yes('gil'), hal = await yes('hal'), ida = await yes('ida')
  const later = ago(1)
  relay.stop('eve@example.invalid',later)
  relay.stop('fay@example.invalid',later)
  relay.stop('hal@example.invalid',ago(8))
  for (const item of [eve,fay,hal]) await call('lead.handoff',item)
  relay.instead['outside/status'] = () => new Response(null,{status:503})
  await call('lead.handoff',gil)
  delete relay.instead['outside/status']
  await call('lead.handoff',ida)
  assert.deepEqual(posts.map(post=>JSON.parse(post.raw)).map(body=>[body.email.split('@')[0],body.marketing]),
    [['eve',false],['fay',false],['hal',true],['gil',false],['ida',true]])
  const {stop} = await status((await plan(await capture('eve@example.invalid',false))).selection)
  assert.deepEqual([stop.source,stop.stoppedAt,stop.relay],['mail-relay',later,'given'])
  // The relay already has a later day than the one handed over here.
  const newest = ago(2)
  relay.stop('jo@example.invalid',newest)
  await take([{email:'jo@example.invalid',at:ago(7),said_to:buoy}])
  await until(['given','given','given','given'])
  const jo = (await call('stops.read',{},undefined,reading)).stops.length
  assert.equal(relay.optedOut.get('jo@example.invalid'),1)
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM lead_stops WHERE source='mail-relay' AND stopped_at=?").bind(Date.parse(newest)).first('n'),1)
  assert.equal(jo,3,'eve, fay and hal are contacts')
  // A day for somebody who is not on the list is no clear answer.
  const odd = await qualified('odd@example.invalid')
  relay.instead['outside/status'] = ({emails}) => Response.json({outside:'on',opted_out:[],opt_outs:emails.map(email=>({email,at:later})),invalid:[]})
  await send(odd.args,'relay_unanswered')
  assert.deepEqual(relay.messages,[])
  delete relay.instead['outside/status']
  assert.equal((await send(key(odd.args))).disposition,'accepted')
})

test('one stop taken here reaches every tool on the company’s relay, with the day it was said',async t=>{
  const {relay,qualified,call,status,kept,send} = await company(t)
  const take = stops => call('stops.take',key({stops}),undefined,taking)
  const told = email => relay.asked('outside/opt-outs').flatMap(call=>call.opt_outs).filter(stop=>stop.email===email).map(stop=>stop.at)
  const given = async (email,count) => {
    for (let i=0;i<100 && (told(email).length<count || await kept());i++) await new Promise(resolve=>setTimeout(resolve,50))
    return told(email)
  }
  const buyer = await qualified('buyer@example.invalid')
  assert.equal((await take([{email:'Buyer@Example.invalid',at:'2026-03-01T10:00:00Z',said_to:'A call with the owner'}])).taken,1)
  assert.deepEqual(await given('buyer@example.invalid',1),['2026-03-01T10:00:00.000Z'])
  assert.match(await send(buyer.args,'revision_conflict'),/told the company \(A call with the owner\) to stop on 2026-03-01/)
  // Said again on a later day: they may have said yes to another tool in between. The same day is no news.
  assert.equal((await take([{email:'buyer@example.invalid',at:'2026-03-01',said_to:'A call with the owner'}])).already,1)
  assert.equal((await take([{email:'buyer@example.invalid',at:'2026-03-05T09:00:00Z',said_to:buoy}])).taken,1)
  assert.deepEqual(await given('buyer@example.invalid',2),['2026-03-01T10:00:00.000Z','2026-03-05T09:00:00.000Z'])
  const {stop} = await status(buyer.selection)
  assert.deepEqual([stop.source,stop.stoppedAt,stop.relay],[buoy,'2026-03-05T09:00:00.000Z','given'])
  // The relay names the day of a stop it alone knows, and so does the refusal.
  const other = await qualified('other@example.invalid')
  relay.stop('other@example.invalid','2026-02-03T08:00:00Z')
  assert.match(await send(other.args,'recipient_opted_out'),/told another of the company’s tools to stop on 2026-02-03[^]*They wrote in again since/)
  const {stops} = await call('stops.read',{},undefined,reading)
  assert.deepEqual(stops,[{email:'buyer@example.invalid',at:'2026-03-05T09:00:00.000Z',said_to:buoy},
    {email:'other@example.invalid',at:'2026-02-03T08:00:00.000Z',said_to:'The company’s mail relay'}])
  assert.deepEqual(relay.messages,[])
})
