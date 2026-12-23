// TROWEL_V040_DIST is the untouched build from 0ce4092620a3688166b272377a264ca69d10396f.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { assessment, checks } from './hosted-worker.mjs'
import { words } from './one-decision-fixture.mjs'
import { ownAgents } from './own-agents.mjs'
import { mailRelay } from './relay-fixture.mjs'
import { access, fixture } from './reply-fixture.mjs'

const block = {scope:'trowel:lead:suppress'}, shared = {scope:'trowel:lead:stops'}, taking = {scope:'stops:write'}, reading = {scope:'stops:read'}
const key = args => ({...args,idempotency_key:randomUUID()})
const at = name => name+'@example.invalid'
const start = '2026-01-01T00:00:00Z', said = '2026-03-01T10:00:00.000Z', phone = 'A call with the owner', here = 'Trowel, after their inquiry'

/** Every call waits for the owner. */
const asksAll = () => ({...autonomousPolicy(),rules:[{id:'all',class:'*',do:'approval',approver:['person:owner'],wait:'P30D'}]})

/** One store under v0.1.40, and a way to put either build on it. */
async function company(t,edge) {
  const old = process.env.TROWEL_V040_DIST
  assert.ok(old)
  const dir = await mkdtemp('.stops-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old,dir,{recursive:true})
  const site = await fixture(t,dir+'/server/wrangler.json',edge)
  const {adopt,call,capture,cookie,database,origin,plan,post,qualified,rebind,request,send,status,target,view} = site
  const swap = async build => {
    await cp(build,dir,{recursive:true})
    await rebind([])
    assert.equal((await request(origin+'/health')).status,200)
  }
  const rows = async (sql,...args) => (await (await database()).prepare(sql).bind(...args).all()).results
  const decide = async id => {
    const path = '/agents/api/approvals/'+id
    const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
    const data = await (await post(path+'/approve',{revision,summary_sha256},{cookie})).json()
    return data.approval ?? data
  }
  /** An answer to a qualified request waits for the owner's yes. */
  const reply = async name => {
    const {args,item,selection} = await qualified(at(name))
    return {args,item,selection,id:await send(args,'approval_required')}
  }
  /** An answer to a request nobody assessed waits for the one yes that decides both. */
  const propose = async name => {
    const item = await capture(at(name),false), selection = await target(item)
    const {version,precondition} = await status(selection)
    const args = key({...selection,version,precondition,text:words})
    return {args,item,selection,id:await call('lead.propose_reply',args,'approval_required',access)}
  }
  const suppress = async name => {
    const buyer = await qualified(at(name))
    await call('lead.suppress',key(buyer.selection),undefined,block)
    return buyer
  }
  const listed = async () => (await call('lead.stops',{since:start},undefined,shared)).items
  /** Nobody of these gets an answer: not by a new call, and not after they write in again. */
  const holds = async (people,back=[]) => {
    for (const {selection,args} of people) {
      assert.equal((await status(selection)).eligibility,'suppressed')
      await send(key(args),'revision_conflict')
    }
    for (const name of back) {
      const {args,selection} = await plan(await capture(at(name),false))
      assert.equal((await status(selection)).eligibility,'suppressed',name)
      await send(args,'revision_conflict')
      await call('lead.propose_reply',key({...args,text:words}),'revision_conflict',access)
    }
  }
  return {...site,old,swap,rows,decide,reply,propose,suppress,listed,holds,adopt,view}
}

test('stops, waiting answers and keys go from v0.1.40 to this version, back and forward again without a mail relay',async t=>{
  const site = await company(t)
  const {adopt,call,capture,database,decide,holds,listed,messages,old,origin,page,cookie,propose,qualified,reply,request,rows,scheduled,suppress,swap,view} = site
  const own = ownAgents(site), requests = '/app/requests', release = '/app/leads?release='+page.id
  const sent = () => messages.map(mail=>mail.body.to[0].split('@')[0])
  const keys = async () => (await (await request(origin+'/agents/api/keys',{headers:{cookie}})).json()).keys
    .map(({name,scopes,state})=>({name,scopes,state}))
  const kept = name => rows('SELECT source,state,email,answer FROM lead_stops WHERE email=?',at(name))
  const take = (agent,name,rest) => agent.call('stops.take',key({stops:[{email:at(name),at:said,said_to:phone}],...rest}))

  // On v0.1.40: a stop told to Trowel, two from another tool, answers that wait, and a key of each kind.
  const told = await suppress('told'), carried = await qualified(at('carried'))
  const list = {source:'mailing-list',stops:[{email:at('carried'),stoppedAt:said},{email:at('stranger')}]}
  assert.equal((await call('lead.record_stop',key(list),undefined,shared)).recorded,2)
  await adopt(asksAll())
  const listWaits = await call('lead.record_stop',key({source:'mailing-list',stops:[{email:at('listed')}]}),'approval_required',shared)
  await adopt(autonomousPolicy())
  const asked = await reply('asked'), open = await propose('open')
  const askedStops = await reply('asked-stops'), openStops = await propose('open-stops')
  const look = await own.make('Old look','look'), work = await own.make('Old work','work')
  assert.ok(![look,work].some(({key})=>key.scopes.some(scope=>scope.startsWith('stops:'))))
  const oldKeys = await keys(), reader = own.connect(look.key.token), worker = own.connect(work.key.token)

  await swap('dist')
  await holds([told,carried])
  // Old keys keep what they had and get nothing new.
  assert.deepEqual(await keys(),oldKeys)
  assert.ok((await reader.call('workspace.version')).result.version)
  assert.equal((await worker.call('lead.stops',{since:start})).result.items.length,3)
  for (const agent of [reader,worker]) {
    const refused = [await agent.call('stops.read'),await take(agent,'nobody')]
    assert.deepEqual(refused.map(({status,code})=>[status,code]),[[403,'insufficient_scope'],[403,'insufficient_scope']])
  }
  const newLook = await own.make('New look','look'), newWork = await own.make('New work','work')
  assert.ok(newLook.key.scopes.includes('stops:read') && !newLook.key.scopes.includes('stops:write'))
  assert.ok(['stops:read','stops:write'].every(scope=>newWork.key.scopes.includes(scope)))
  const looks = own.connect(newLook.key.token), works = own.connect(newWork.key.token)
  const read = async since => {
    const {result,problem} = await looks.call('stops.read',since===undefined ? {} : {since})
    assert.equal(problem,undefined)
    return {...result,stops:result.stops.map(stop=>[stop.email.split('@')[0],stop.said_to])}
  }
  // A stop from before has an address while the person is a contact. The stranger is one once they write in.
  const contacts = [['told',here],['carried','mailing-list']]
  const first = await read()
  assert.deepEqual([first.stops,first.address_unknown],[contacts,1])
  await holds([],['stranger'])
  const second = await read()
  assert.deepEqual([second.stops,second.address_unknown],[[...contacts,['stranger','mailing-list']],0])
  assert.equal((await take(looks,'nobody')).code,'insufficient_scope')
  // A list that waited is recorded with the yes. Nobody but the stop itself has that address.
  assert.equal((await decide(listWaits)).state,'executed')
  assert.deepEqual((await read(second.mark)).stops,[['listed','mailing-list']])

  // Both kinds of waiting answer go out with the yes, once.
  assert.deepEqual([(await decide(asked.id)).state,(await decide(open.id)).state],['executed','executed'])
  assert.deepEqual(sent(),['asked','open'])
  await decide(asked.id)
  assert.equal((await call('lead.reply',asked.args,undefined,access)).disposition,'accepted')
  assert.equal((await call('lead.propose_reply',open.args,undefined,access)).disposition,'accepted')
  await scheduled()
  assert.deepEqual(sent(),['asked','open'])
  // These two say stop before the owner says yes.
  for (const name of ['asked-stops','open-stops']) assert.equal((await take(works,name)).result.taken,1)
  for (const {id} of [askedStops,openStops]) assert.deepEqual(await decide(id).then(({state,code})=>[state,code]),['refused','revision_conflict'])

  // More stops of this version: one nobody here knows, two whom the owner erases later, one that grows old.
  for (const name of ['fresh','erased','aged']) assert.equal((await take(works,name)).result.taken,1)
  const erased = await capture(at('erased'),false), late = await suppress('late')
  assert.deepEqual(await kept('fresh'),[{source:phone,state:'waiting',email:at('fresh'),answer:'for agents'}])
  assert.deepEqual(await kept('late'),[{source:'trowel',state:'waiting',email:at('late'),answer:'for agents'}])
  // Asked on this version, to be decided on v0.1.40.
  const newer = await reply('newer'), newest = await propose('newest'), newerStops = await reply('newer-stops')
  assert.equal((await take(works,'newer-stops')).result.taken,1)
  await adopt(asksAll())
  const takeWaits = await call('stops.take',key({stops:[{email:at('undecided'),at:said,said_to:phone}]}),'approval_required',taking)
  await adopt(autonomousPolicy())
  const before = await listed(), newKeys = await keys(), {mark} = await read()

  await swap(old)
  await holds([told,carried,askedStops,openStops,late,newerStops],['stranger','listed','fresh'])
  // The same people, sources and times. Without a relay it says of the newer ones that they wait for one.
  const shown = await listed(), plain = stops => stops.map(({source,stoppedAt,recordedAt})=>({source,stoppedAt,recordedAt}))
  assert.deepEqual(plain(shown),plain(before))
  assert.ok(before.every(stop=>stop.relay==='not_given'))
  assert.deepEqual(shown.map(stop=>stop.relay),['not_given','not_given','not_given',...Array(shown.length-3).fill('waiting')])
  await scheduled()
  assert.ok((await view(requests)).includes(at('fresh')))
  assert.match(await view(release),/told <b>A call with the owner<\/b> to stop at 2026-03-01T10:00:00.000Z/)
  // Answers asked on the newer version.
  assert.deepEqual([(await decide(newer.id)).state,(await decide(newest.id)).state],['executed','executed'])
  assert.equal((await decide(newerStops.id)).code,'revision_conflict')
  assert.deepEqual(sent(),['asked','open','newer','newest'])
  // It does not know the newer call, so a stop that waited in it is not recorded.
  assert.deepEqual(await decide(takeWaits).then(({state,code})=>[state,code]),['refused','sponsor_unavailable'])
  // Newer keys go on with everything else they hold.
  assert.deepEqual(await keys(),newKeys)
  assert.ok((await looks.call('workspace.version')).result.version)
  assert.equal((await works.call('lead.stops',{since:start})).result.items.length,shown.length)
  assert.deepEqual([(await looks.call('stops.read')).code,(await take(works,'nobody')).code],['tool_not_found','tool_not_found'])
  // Erasing somebody there leaves the address beside their stop. It goes 30 days after the stop was recorded.
  assert.equal(await checks(site).change('erase',erased),303)
  assert.deepEqual(await rows('SELECT email FROM lead_receipts WHERE id=?',erased.id),[{email:null}])
  await scheduled()
  assert.equal((await kept('erased')).length,1)
  await (await database()).prepare(`UPDATE lead_reply_suppressions SET recorded_at=recorded_at-30*86400000
    WHERE digest=(SELECT digest FROM lead_stops WHERE email=?)`).bind(at('aged')).run()
  await scheduled()
  assert.deepEqual([(await kept('aged')).length,(await kept('fresh')).length],[0,1])
  await holds([],['aged'])
  // Stops recorded there meanwhile. That version keeps no address beside them.
  const between = await suppress('between')
  assert.equal((await call('lead.record_stop',key({source:'mailing-list',stops:[{email:at('undecided')}]}),undefined,shared)).recorded,1)
  assert.deepEqual([...await kept('between'),...await kept('undecided')],[])

  await swap('dist')
  assert.deepEqual(await keys(),newKeys)
  // The mark from before still finds what was recorded in between.
  const since = await read(mark)
  assert.deepEqual([since.stops,since.address_unknown],[[['between',here]],1])
  await holds([told,carried,askedStops,openStops,late,newerStops,between],['stranger','listed','fresh','aged','undecided'])
  const names = (await read()).stops.map(([name])=>name)
  for (const name of ['told','carried','stranger','listed','asked-stops','open-stops','fresh','aged','late','newer-stops','between','undecided']) assert.ok(names.includes(name),name)
  assert.equal((await take(works,'again')).result.taken,1)
  // Known limit: agents still read the address of the person erased on v0.1.40, until the stop is 30 days old.
  assert.ok(names.includes('erased'))
  await (await database()).prepare('UPDATE lead_reply_suppressions SET recorded_at=recorded_at-30*86400000').run()
  await scheduled()
  assert.deepEqual(await rows('SELECT email FROM lead_stops WHERE email IS NOT NULL'),[])
  assert.equal((await read()).stops.some(([name])=>name==='erased'),false)
  assert.deepEqual(sent(),['asked','open','newer','newest'])
})

test('stops and waiting answers go the same way with the company’s mail relay',async t=>{
  const relay = mailRelay(), answer = relay.fetch, bare = []
  // v0.1.40 names addresses without a time. The relay then takes the moment it hears of them.
  relay.fetch = async request => {
    if (!request.url.endsWith('/outside/opt-outs')) return answer(request)
    const {method,url,headers} = request, body = await request.json()
    if (body.emails) bare.push(body.emails)
    return answer({method,url,headers,json:async()=>body.emails ? {opt_outs:body.emails.map(email=>({email,at:new Date().toISOString()}))} : body})
  }
  const site = await company(t,relay)
  const {adopt,call,database,decide,holds,listed,old,page,propose,qualified,reply,rows,scheduled,send,suppress,swap,view} = site
  const sent = () => relay.messages.map(mail=>mail.to.split('@')[0])
  const until = async ready => {
    for (let i=0;i<100 && !await ready();i++) await new Promise(resolve=>setTimeout(resolve,50))
    assert.ok(await ready())
  }
  const heard = name => relay.heardAt.get(at(name)), times = name => relay.optedOut.get(at(name))
  const given = async name => {
    await until(async()=>times(name) && !(await rows('SELECT 1 FROM lead_stops WHERE email=?',at(name))).length)
    return heard(name)
  }
  const take = name => call('stops.take',key({stops:[{email:at(name),at:said,said_to:phone}]}),undefined,taking)

  // On v0.1.40.
  const told = await suppress('told')
  await given('told')
  assert.deepEqual(bare,[[at('told')]])
  await adopt(autonomousPolicy())
  const asked = await reply('asked'), open = await propose('open'), askedStops = await reply('asked-stops'), openStops = await propose('open-stops')

  await swap('dist')
  assert.deepEqual([(await decide(asked.id)).state,(await decide(open.id)).state],['executed','executed'])
  await decide(open.id)
  await scheduled()
  assert.deepEqual(sent(),['asked','open'])
  // One stop comes through this version, the other is known to the relay alone.
  assert.equal((await take('asked-stops')).taken,1)
  assert.equal(await given('asked-stops'),said)
  relay.stop(at('open-stops'),'2026-02-03T08:00:00Z')
  assert.deepEqual([(await decide(askedStops.id)).code,(await decide(openStops.id)).code],['revision_conflict','recipient_opted_out'])
  const newer = await reply('newer'), newest = await propose('newest'), newerStops = await reply('newer-stops')
  assert.equal((await take('newer-stops')).taken,1)
  assert.equal(await given('newer-stops'),said)
  // The relay is away while one more arrives, so that one is still owed to it.
  const late = await qualified(at('late'))
  relay.instead['outside/status'] = () => new Response(null,{status:503})
  assert.equal((await take('late')).taken,1)
  await until(async()=>(await rows('SELECT 1 FROM lead_stops WHERE email=? AND answer IS NOT NULL',at('late'))).length)
  const stopped = [told,askedStops,openStops,newerStops,late], before = await listed()

  await swap(old)
  delete relay.instead['outside/status']
  assert.deepEqual(await listed(),before)
  await holds(stopped)
  assert.deepEqual([(await decide(newer.id)).state,(await decide(newest.id)).state,(await decide(newerStops.id)).code],['executed','executed','revision_conflict'])
  assert.deepEqual(sent(),['asked','open','newer','newest'])
  // Its schedule passes on what was owed, without the time it was said.
  await (await database()).prepare('UPDATE lead_stops SET next_at=0').run()
  await scheduled()
  assert.ok(Math.abs(Date.now()-Date.parse(await given('late')))<60_000)
  assert.deepEqual(bare,[[at('told')],[at('late')]])
  assert.ok((await view('/app/requests')).includes(at('late')))
  assert.match(await view(assessment(site).path(late.item)),/told <b>A call with the owner<\/b> to stop at 2026-03-01/)
  assert.ok((await view('/app/leads?release='+page.id)).includes(at('late')))
  const between = await suppress('between')
  await given('between')

  await swap('dist')
  await holds([...stopped,between])
  await scheduled()
  const {stops,address_unknown} = await call('stops.read',{},undefined,reading)
  assert.deepEqual([stops.map(stop=>[stop.email.split('@')[0],stop.said_to]),address_unknown],[[['told',here],['asked-stops',phone],
    ['open-stops','The company’s mail relay'],['newer-stops',phone],['late',phone],['between',here]],0])
  assert.equal(stops.find(stop=>stop.email===at('late')).at,said)
  // Nobody was named to the relay twice.
  assert.deepEqual(['told','asked-stops','open-stops','newer-stops','late','between'].map(times),[1,1,1,1,1,1])
  await send(key((await qualified(at('between'))).args),'revision_conflict')
  assert.deepEqual(sent(),['asked','open','newer','newest'])
})
