import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { code, done, installation, migrate, origin } from './agent-installation.mjs'
import { visitor } from './visitor.mjs'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { publicPage } from '../src/trowel/public.ts'
import { storageProblem } from '../src/trowel/readiness.ts'

test('0040 then 0041 preserve evidence and close only unbound Business work on populated 0039', t=>{
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const folder = 'migrations/core/'
  const apply = file => db.exec(readFileSync(folder+file,'utf8'))
  for (const file of readdirSync(folder).filter(name=>name.endsWith('.sql') && name<'0040').sort()) apply(file)
  const receipt = JSON.stringify({outcome:'done',receipt:{decision_id:'finished',id:'original'}})
  function save(id,state,source='business',result=null) {
    const saved = {door:'mcp',key:id,decision_id:id,result:{outcome:'pending'},principal:{source,consent:'trial',agent:{id:'writer'}}}
    db.prepare('INSERT INTO agent_door_approvals(id,state,saved,result) VALUES(?,?,?,?)')
      .run(id,state,JSON.stringify(saved),result)
    db.prepare("INSERT INTO agent_door_calls VALUES('writer',?,'digest',?,1,?,?,NULL)").run(id,id,state,result)
  }
  save('legacy','pending',null)
  save('pending','pending')
  save('running','executing')
  save('finished','executed','business',receipt)
  save('closed','rejected')
  save('local','pending','local')
  db.exec(`INSERT INTO agent_door_reviews VALUES('open','open','{"decision_id":"a"}',NULL,NULL),
      ('marked','reviewed','{"decision_id":"b"}','owner','2026-12-20');
    INSERT INTO agent_door_access_revocations VALUES('issuer','origin','business','test','retired',2000000000);
    INSERT INTO lead_reply_suppressions VALUES('suppressed',1,'owner');
    INSERT INTO agent_door_usage VALUES('finished',1,'trowel',NULL,'writer','[]')`)
  const retained = () => ['agent_door_access_revocations','lead_reply_suppressions','agent_door_usage',
    'agent_door_relay'].map(table=>db.prepare('SELECT * FROM '+table).all())
  const before = retained()
  const reviews = db.prepare('SELECT rowid,* FROM agent_door_reviews').all()
  apply('0040_agent_review_version.sql')
  assert.deepEqual(db.prepare('SELECT rowid,* FROM agent_door_reviews').all().map(row=>({...row})),
    reviews.map(row=>({...row,version:0})))
  apply('0041_agent_saved_authority.sql')
  const approval = id => db.prepare('SELECT * FROM agent_door_approvals WHERE id=?').get(id)
  for (const id of ['legacy','pending']) {
    const row = approval(id)
    assert.deepEqual([row.state,JSON.parse(row.result).code],['refused','approval_unbound'])
    const call = db.prepare('SELECT * FROM agent_door_calls WHERE key=?').get(id)
    assert.deepEqual([call.state,call.outcome],['refused',row.result])
  }
  assert.equal(approval('running').state,'uncertain')
  assert.equal(approval('finished').result,receipt)
  assert.equal(approval('closed').state,'rejected')
  assert.equal(approval('local').state,'pending')
  assert.equal(db.prepare("SELECT count(*) n FROM agent_door_approvals WHERE json_type(saved,'$.businessAuthority') IS NOT NULL").get().n,0)
  assert.deepEqual(retained(),before)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('a reply held before 0045 is sent once after it, and nothing on the store changes with the migration',async t=>{
  const {adopt,tool,call,sql,env,send,open} = await installation(t,()=>nativeCommands,undefined,'0045')
  // Today's code cannot count without the column of 0046 nor take a request without those of 0050, and the owner cannot
  // open Trowel from the Business without the table of 0047. None of these touches a table of 0045, so they can go first.
  migrate(sql,name=>name>='0046')
  const cookie = await open()
  Object.assign(env,{AUTH_LOCAL:'false',MAIL_PROVIDER:'resend',MAIL_API_KEY:'synthetic',TROWEL_REPLY_DOMAIN_ID:crypto.randomUUID()})
  const visit = (path,init) => publicPage({origin,db:env.DB,actor:'visitor',now:new Date().toISOString()},new Request(origin+path,visitor(init)))
  // Only the mail provider beyond the network is simulated.
  const messages = []
  t.mock.method(globalThis,'fetch',async (input,init)=>{
    const request = new Request(input,init), {pathname} = new URL(request.url)
    assert.equal(new URL(request.url).origin,'https://api.resend.com')
    if (request.method==='GET') return Response.json({id:env.TROWEL_REPLY_DOMAIN_ID,name:'example.test',status:'verified'})
    assert.equal(pathname,'/emails')
    messages.push(await request.json())
    return Response.json({id:crypto.randomUUID()})
  })
  const lead = {scope:'trowel:lead:read trowel:lead:qualify trowel:lead:reply'}
  const run = async (name,args,auth) => done(await tool(name,args,auth))
  const key = () => ({idempotency_key:crypto.randomUUID()})
  await adopt(autonomousPolicy())
  const assertion = 'Trials are available.', source = 'https://studio.example.org/plans', capturedAt = '2026-01-01T00:00:00Z'
  const {id:observationId} = await run('change.observe_site',{companySite:source,question:'A trial?',fact:{source,capturedAt,assertion},...key()})
  const {revision:{id:revisionId}} = await run('change.propose',{observationId,slug:'trial',previous:null,rationale:'Answer the question.',...key(),
    brief:{audience:'Teams',channel:'Site',offer:assertion,goal:'Trial',cta:'Send request',href:'lead',fact:{source,capturedAt,assertion}},
    copy:{title:'A trial?',heading:'A trial?',answer:assertion,description:assertion,indexed:false}})
  const {id:releaseId} = await run('release.publish',{revisionId,expected:null,operation:'first',...key()})
  async function inquiry(email) {
    const request = (await (await visit('/p/trial')).text()).match(/name="request" value="([^"]+)"/)[1]
    const response = await visit('/lead/'+revisionId,{method:'POST',headers:{origin},
      body:new URLSearchParams({release:releaseId,request,email,consent:'on'})})
    assert.equal(response.status,200)
    const {items:[{assessmentRef,replyRef}]} = await run('lead.requests',{releaseId,limit:1},lead)
    await run('lead.qualify',{releaseId,assessmentRef,version:0,criterion:'fit-v1',decision:'qualified',
      evidence:{fit:'yes',followUp:'yes',basis:'company_record'},...key()},lead)
    const {version,precondition} = await run('lead.reply_status',{releaseId,replyRef},lead)
    return {releaseId,replyRef,version,precondition,text:'Thanks for asking. Trials are available.',...key()}
  }
  const asks = autonomousPolicy()
  asks.rules.push({id:'contact',class:'external',do:'approval',approver:['person:business-owner'],wait:'P30D'})
  await adopt(asks)
  const held = await inquiry('buyer@example.invalid')
  const waiting = await tool('lead.reply',held,lead)
  assert.equal(code(waiting),'approval_required')
  const {id} = waiting._meta['com.runeditrun/error'].approval
  // The earlier door kept no reference for the Business with a request.
  sql.exec("UPDATE agent_door_approvals SET saved=json_remove(saved,'$.today')")
  const tables = sql.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all().map(({name})=>name)
  const rows = () => JSON.stringify(tables.map(name=>[name,sql.prepare(`SELECT * FROM "${name}"`).all()]))
  const before = rows()
  assert.equal((await storageProblem(env.DB))?.missing,'no such table: agent_door_standing_approvals')
  migrate(sql,name=>name.startsWith('0045'))
  assert.equal(await storageProblem(env.DB),undefined)
  assert.equal(rows(),before)

  const path = '/agents/api/approvals/'+id
  const {approval:{state,revision,summary_sha256}} = await (await send(path,undefined,{cookie})).json()
  assert.equal(state,'pending')
  for (let i=0;i<2;i++) {
    const answer = await (await send(path+'/approve',{revision,summary_sha256},{cookie})).json()
    assert.equal(answer.approval.state,'executed')
  }
  assert.equal((await run('lead.reply',held,lead)).disposition,'accepted')
  assert.deepEqual(messages.map(mail=>mail.to),[['buyer@example.invalid']])
  assert.equal(sql.prepare('SELECT count(*) AS n FROM agent_door_standing_approvals').get().n,0)

  // Under one rule for everything the owner is now asked about the next one.
  await adopt(autonomousPolicy())
  const {tools} = await call('tools/list',{},lead)
  assert.deepEqual(tools.find(({name})=>name==='trowel.lead.reply')._meta['com.runeditrun/standing'].map(({surface,yes})=>[surface,yes]),
    [['trowel.inquiry-reply','needed']])
  assert.equal(code(await tool('lead.reply',await inquiry('next@example.invalid'),lead)),'approval_required')
  assert.equal(messages.length,1)
})
