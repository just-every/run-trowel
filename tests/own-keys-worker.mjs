// Run after build. An owner without a Business lets their own agents in, with and without mail, on the built Worker.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { heldPolicy } from './agent-signing.mjs'
import { step, worker } from './hosted-worker.mjs'
import { ownAgents } from './own-agents.mjs'
import { mailRelay } from './relay-fixture.mjs'
import { ownKeys } from '../src/trowel/agent/own-keys.ts'
import surface from '../agent-surface.json' with {type:'json'}

test('an owner without a Business makes, sees and stops keys for their own agents',async t=>{
  const site = await worker(t,undefined,undefined,{localOwner:true})
  const {request,origin,cookie,post} = site
  const {view,make,connect,stop} = ownAgents(site)
  const app = await view('/app')
  assert.match(app.html,/href="\/agents\/keys"/)
  assert.match((await view('/agents')).html,/href="\/agents\/keys"/)
  const page = await view('/agents/keys')
  assert.equal(page.status,200)
  assert.match(page.html,/Make a key/)

  const look = await make('Reader','look'), work = await make('Worker','work')
  assert.deepEqual(look.key.scopes,ownKeys.look)
  assert.deepEqual(work.key.scopes,[...ownKeys.look,...ownKeys.work])
  assert.equal(work.connect.address,origin+'/mcp')
  const reader = connect(look.key.token), writer = connect(work.key.token)
  for (const [agent,scopes] of [[reader,look.key.scopes],[writer,work.key.scopes]]) {
    assert.equal((await agent.rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'own',version:'1'}})).status,200)
    const {tools} = (await (await agent.rpc('tools/list')).json()).result
    assert.deepEqual(tools.map(tool=>tool.name),surface.tools.filter(tool=>scopes.includes(tool.scope)).map(tool=>tool.name))
  }
  assert.ok(surface.tools.every(tool=>tool.readOnly || !ownKeys.look.includes(tool.scope)))
  // What only a Business can record, and what an owner does in person, is no part of a key.
  for (const tool of ['lead.reply','lead.suppress','lead.reply_history','lead.confirm','lead.handoff']) {
    assert.equal((await writer.call(tool,{})).code,'insufficient_scope',tool)
  }

  // A key to look reads who said stop, so its agent leaves them alone elsewhere. Only a key to work adds one.
  const stops = {stops:[{email:'left@example.invalid',at:'2026-03-01',said_to:'A call with the owner'}],idempotency_key:randomUUID()}
  assert.equal((await reader.call('stops.take',stops)).code,'insufficient_scope')
  assert.equal((await writer.call('stops.take',stops)).result.taken,1)
  for (const agent of [reader,writer]) assert.deepEqual((await agent.call('stops.read',{})).result.stops.map(stop=>stop.email),['left@example.invalid'])

  assert.ok((await reader.call('workspace.version')).result.version)
  const observation ={...step('search.snapshot_import'),idempotency_key:randomUUID()}
  const refused = await reader.call('search.snapshot_import',observation)
  assert.deepEqual([refused.status,refused.code],[403,'insufficient_scope'])
  assert.match(refused.problem.next,/Look and work key at \/agents\/keys/)
  const {id:observationId} = (await writer.call('search.snapshot_import',observation)).result
  const proposed = await writer.call('change.propose',{...step('change.propose'),observationId,idempotency_key:randomUUID()})
  const revisionId = proposed.result.revision.id

  // The owner wants to be asked before anything goes live, and answers in the browser.
  const policy = heldPolicy()
  policy.rules = [{id:'all',class:'*',do:'autonomous'},{id:'live',class:'live',do:'approval',approver:['role:owner'],wait:'P30D'}]
  assert.equal((await request(origin+'/agents/api/policy',{method:'PUT',body:JSON.stringify({document:policy}),
    headers:{cookie,origin,'Content-Type':'application/json'}})).status,200)
  const publish = {revisionId,expected:null,operation:revisionId,idempotency_key:randomUUID()}
  const held = await writer.call('release.publish',publish)
  assert.equal(held.code,'approval_required')
  const {id} = held.problem.approval, path = '/agents/api/approvals/'+id
  assert.equal((await request(origin+'/p/trial')).status,404)
  const waiting = /A request from an agent waits for an answer/
  assert.match((await view('/app')).html,waiting)
  const shown = (await view('/agents/approvals/'+id)).html
  assert.match(shown,/Publish a page/)
  assert.match(shown,/Worker/)
  const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
  // Neither key can say yes.
  for (const {key} of [look,work]) assert.equal((await post(path+'/approve',{revision,summary_sha256},{authorization:'Bearer '+key.token})).status,403)
  assert.equal((await (await post(path+'/approve',{revision,summary_sha256},{cookie})).json()).approval.state,'executed')
  assert.doesNotMatch((await view('/app')).html,waiting)
  const live = await writer.call('release.publish',publish)
  assert.ok(live.result.id)
  assert.equal((await request(origin+'/p/trial')).status,200)

  const keys = (await view('/agents/keys')).html
  assert.match(keys,/Reader[\s\S]*Look only|Worker[\s\S]*Look and work/)
  assert.ok(![look,work].some(({key})=>keys.includes(key.token)))
  await stop(work.key.agent)
  const ended = await writer.call('workspace.version')
  assert.deepEqual([ended.status,ended.code],[401,'unauthenticated'])
  assert.match(ended.problem.next,/\/agents\/keys/)
  assert.ok((await reader.call('workspace.version')).result.version)
  assert.equal((await connect('rerk_'+'0'.repeat(64)).call('workspace.version')).status,401)

  for (const paused of [true,false]) {
    assert.equal((await post('/agents/api/pause',{paused},{cookie})).status,200)
    assert.equal((await reader.call('workspace.version')).code,paused ? 'agents_paused' : undefined)
  }
})

test('an owner whom mail reaches confirms by a mailed link before a key is made',async t=>{
  const relay = mailRelay()
  const site = await worker(t,undefined,undefined,{localOwner:true,mail:relay})
  const {request,origin,cookie,post} = site
  const refused = await post('/agents/api/keys',{name:'Reader',access:'look',days:30},{cookie})
  assert.deepEqual([refused.status,(await refused.json()).code],[403,'step_up_required'])
  const {html} = await ownAgents(site).view('/agents/keys')
  assert.match(html,/To make a key, confirm it is you/)
  const form = html.match(/<form method="post" action="\/auth\/step-up">[\s\S]*?<\/form>/)[0]
  const send = (path,fields,sent) => request(origin+path,{method:'POST',redirect:'manual',headers:{origin,cookie:sent},body:new URLSearchParams(fields)})
  const asked = await send('/auth/step-up',Object.fromEntries([...form.matchAll(/name="(\w+)" value="([^"]+)"/g)].map(([,name,value])=>[name,value])),cookie)
  assert.equal(asked.status,303)
  for (let i=0;i<100 && !relay.links.length;i++) await new Promise(resolve=>setTimeout(resolve,50))
  assert.deepEqual(relay.links.map(link=>link.to),['owner@example.invalid'])
  const token = new URL(relay.links[0].text.match(/https?:\/\/\S+\/auth\/confirm\?\S+/)[0]).searchParams.get('token')
  const confirmed = await send('/auth/confirm',{token},cookie)
  assert.deepEqual([confirmed.status,confirmed.headers.get('location')],[303,'/agents/keys'])
  const proven = {...site,cookie:confirmed.headers.getSetCookie().map(value=>value.split(';',1)[0]).join('; ') || cookie}
  const agents = ownAgents(proven)
  assert.match((await agents.view('/agents/keys')).html,/Make a key/)
  const {key} = await agents.make('Reader','look')
  assert.ok((await agents.connect(key.token).call('workspace.version')).result.version)
})

test('the schedule clears sign-ins that ended over a month ago and leaves the others',async t=>{
  const {request,origin,cookie,database,scheduled} = await worker(t,undefined,undefined,{localOwner:true})
  const db = await database(), day = 86_400_000
  for (const [id,ended] of [['long',31],['lately',29]]) await db.prepare(`INSERT INTO oa_sessions(id,token_hash,operator_id,operator_version,kind,created_at,expires_at)
    SELECT ?1,?1,id,version,'native',?2,?2 FROM oa_operators WHERE role='owner'`).bind(id,Date.now()-ended*day).run()
  await scheduled()
  const {results} = await db.prepare("SELECT id FROM oa_sessions WHERE id IN ('long','lately')").all()
  assert.deepEqual(results,[{id:'lately'}])
  assert.equal((await request(origin+'/agents/keys',{headers:{cookie}})).status,200)
})

test('an agent sees what people outside did, by ids and times alone',async t=>{
  const site = await worker(t,undefined,undefined,{localOwner:true})
  const {request,origin,cookie,database} = site
  const {make,connect} = ownAgents(site)
  const writer = connect((await make('Worker','work')).key.token), reader = connect((await make('Reader','look')).key.token)
  const run = async (name,args) => {
    const {result,problem} = await writer.call(name,{...args,idempotency_key:randomUUID()})
    assert.ok(result,name+' '+problem?.message)
    return result
  }
  const {id:observationId} = await run('search.snapshot_import',step('search.snapshot_import'))
  const {revision} = await run('change.propose',{...step('change.propose'),observationId})
  const page = await run('release.publish',{revisionId:revision.id,expected:null,operation:revision.id})
  const since = new Date(Date.now()-60_000).toISOString()
  const events = async (from=since) => {
    const {result,problem} = await reader.call('outside.list',{since:from})
    assert.equal(problem,undefined)
    return result
  }
  assert.deepEqual(await events(),{events:[],more:false})
  const submit = async email => {
    const html = await (await request(page.url)).text()
    const response = await request(origin+'/lead/'+revision.id,{method:'POST',headers:{origin},body:new URLSearchParams({
      release:page.id,request:html.match(/name="request" value="([^"]+)"/)[1],email,consent:'on'})})
    assert.equal(response.status,200)
  }
  const inbox = async () => (await reader.call('lead.requests',{releaseId:page.id})).result.items
  // The owner tries the form too. That is nobody outside.
  await submit('owner@example.invalid')
  await submit('first@example.invalid')
  await submit('second@example.invalid')
  const wrote = await events()
  assert.equal(wrote.events.length,2)
  assert.ok(!JSON.stringify(wrote).includes('@') && !/first|second/.test(JSON.stringify(wrote)))
  const shown = await inbox()
  for (const event of wrote.events) {
    assert.deepEqual([event.kind,event.waits,event.open],['wrote',true,{tool:'trowel.lead.requests',args:{releaseId:page.id}}])
    assert.equal(shown.find(row=>row.id===event.id)?.capturedAt,event.at)
  }

  // The first person tells the owner to stop. The request no longer waits, and the stop is an event of its own.
  const db = await database()
  const first = await db.prepare(`SELECT r.id,t.reference FROM lead_receipts r JOIN lead_reply_routes t ON t.lead_id=r.id WHERE r.email='first@example.invalid'`).first()
  assert.equal((await request(origin+'/app/leads/suppress',{method:'POST',headers:{origin,cookie},
    body:new URLSearchParams({releaseId:page.id,id:first.id,replyRef:first.reference})})).status,303)
  const {events:after} = await events()
  assert.deepEqual(after.map(event=>[event.kind,event.waits]),[['wrote',false],['wrote',true],['asked_to_stop',false]])
  const stopped = after.at(-1)
  assert.equal(stopped.open.tool,'trowel.lead.stops')
  assert.deepEqual((await writer.call(stopped.open.tool.slice('trowel.'.length),stopped.open.args)).result.items.map(item=>item.email),['first@example.invalid'])
  assert.ok(!stopped.id.includes((await db.prepare('SELECT digest FROM lead_reply_suppressions').first('digest'))))

  // A stop an agent carries over is the other tool's event. A request ruled out here is dealt with.
  await run('lead.record_stop',{source:'mailing-list',stops:[{email:'elsewhere@example.invalid'}]})
  // Only a key that may assess a request is given the reference for it.
  assert.ok(shown.every(row=>row.assessmentRef===undefined))
  const second = (await writer.call('lead.requests',{releaseId:page.id})).result.items.find(row=>row.id===after[1].id)
  const {result:assessment,problem} = await writer.call('lead.assessment',{releaseId:page.id,assessmentRef:second.assessmentRef})
  assert.equal(problem,undefined)
  const {version} = assessment
  await run('lead.qualify',{releaseId:page.id,assessmentRef:second.assessmentRef,version,criterion:'fit-v1',decision:'ruled_out',
    evidence:{fit:'no',followUp:'unknown',basis:'company_record'}})
  assert.deepEqual((await events()).events.map(event=>event.kind),['wrote','asked_to_stop'])

  // More than one page of events says so and goes on from its last time.
  const many30 = Date.now()-30_000
  for (let i=0;i<120;i++) await db.prepare(`INSERT INTO lead_receipts(id,release_id,email,marketing,synthetic,captured_at) VALUES(?,?,?,0,0,?)`)
    .bind('many-'+i,page.id,`many-${i}@example.invalid`,new Date(many30+i).toISOString()).run()
  const many = await events()
  assert.deepEqual([many.events.length,many.more],[100,true])
  const rest = await events(many.events.at(-1).at)
  assert.equal(rest.more,false)
  assert.equal(new Set([...many.events,...rest.events].map(event=>event.id)).size,122)
})
