// Run after build. The Worker, its store, its schedule and the agent door are
// real. Only the mail relay or provider beyond the network edge is simulated.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { assessment, checks } from './hosted-worker.mjs'
import { mailRelay } from './relay-fixture.mjs'
import { access, answer, fixture } from './reply-fixture.mjs'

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
  const {relay,qualified,suppress,until,later,rebind,call,send,kept,view} = await company(t)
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
  assert.deepEqual(relay.asked('outside/opt-outs'),[{emails:['Buyer@example.invalid']}])
  assert.ok(relay.subscribed.has('buyer@example.invalid'))
  assert.equal(await kept(),0)
  // Everybody else is answered as before, as outside mail and nothing else.
  assert.deepEqual(await send(other.args),{disposition:'accepted',delivery:'unconfirmed'})
  const [{messageKey,listUnsubscribe,...mail}] = relay.messages
  assert.deepEqual(mail,{to:'other@example.invalid',subject:'Re: Your request',text:answer+footer})
  assert.match(messageKey,/^reply:[0-9a-f-]{36}$/)
  assert.match(listUnsubscribe,/^<https:/)
  assert.match(await view(assessment({view,call}).path(other.item)),/Accepted by mail relay · delivery unconfirmed/)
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
  // The relay already knew this person, so after a lost answer its list proves nothing.
  const known = await qualified('known@example.invalid')
  relay.stop('known@example.invalid')
  relay.lose.add('outside/opt-outs')
  await suppress(known.selection)
  for (let i=0;i<100 && relay.optedOut.get('known@example.invalid')<2;i++) await new Promise(resolve=>setTimeout(resolve,50))
  relay.lose.clear()
  await until(['given','waiting'])
  await later()
  await until(['given','unconfirmed'])
  await later()
  assert.equal(relay.optedOut.get('known@example.invalid'),2)
})

test('a stop made elsewhere holds a reply already drafted and approved, and a person decides about a later request',async t=>{
  const site = await company(t)
  const {relay,qualified,adopt,hold,send,status,view,stops,suppress,plan,capture,until,later} = site
  const {path} = assessment(site)
  const buyer = await qualified('buyer@example.invalid'), other = await qualified('other@example.invalid')
  const policy = autonomousPolicy()
  policy.rules.push({id:'hold',class:'external',do:'approval',approver:['person:owner'],wait:'PT1H'})
  await adopt(policy)
  const decide = await hold(buyer.args), decideOther = await hold(other.args)
  relay.stop('buyer@example.invalid')
  // The owner approves both replies.
  const refused = await decide()
  assert.equal(refused.state,'refused')
  assert.match(JSON.stringify(refused),/recipient_opted_out/)
  assert.notEqual((await decideOther()).state,'refused')
  assert.deepEqual(relay.messages.map(mail=>mail.to),['other@example.invalid'])
  await adopt(autonomousPolicy())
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
  assert.equal(relay.asked('send').length,1)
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
  delete relay.instead.send
  // This one stops while the relay still has the accepted mail in its queue.
  const [id] = relay.outcomes.keys()
  relay.outcomes.set(id,{messageId:id,outcome:'refused',reason:'business_mail_recipient_opted_out'})
  assert.equal((await status({...buyer.selection,checkDelivery:true})).delivery,'suppressed')
  await later()
  assert.equal((await status(buyer.selection)).eligibility,'suppressed')
  assert.deepEqual((await stops()).map(stop=>stop.source),['mail-relay','mail-relay'])
  assert.deepEqual(relay.asked('outside/opt-outs'),[])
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
