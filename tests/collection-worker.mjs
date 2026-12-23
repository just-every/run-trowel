// Run after build. Set TROWEL_V020_DIST to the saved c8408649 build for reversal.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { requestFixture, step, worker } from './hosted-worker.mjs'

function external(disposition) {
  const policy = autonomousPolicy()
  policy.reviewers = ['sponsor']
  policy.rules.push({id:'outbound',class:'external',do:disposition,
    ...(disposition==='approval' && {approver:['sponsor'],wait:'PT1H'})})
  return policy
}

async function refused(site, tool, args, code) {
  const {result} = await (await site.rpc('tools/call',{name:'trowel.'+tool,arguments:args})).json()
  const words = JSON.parse(result.content[0].text)
  assert.equal(words.code,code)
  assert.equal(result._meta['com.runeditrun/error'].approval,undefined)
  assert.equal(result.structuredContent,undefined)
  return words
}

test('a daily limit gives identical guidance for blocked collection and a first refusal', async t => {
  const site = await worker(t,undefined,undefined,{fixturePreparation:true})
  const {call,adopt,request,database} = site
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const propose = previous => call('change.propose',{...step('change.propose'),observationId,previous})
  const {revision} = await propose(null)
  const args = {revisionId:revision.id,expected:null,operation:'first',idempotency_key:'original'}
  const first = {...args,operation:'other',idempotency_key:'unused'}
  const tool = 'release.publish'
  const daily = external('blocked')
  daily.rules.push({id:'one',class:'external',do:'autonomous',seed:'trowel',max_per_day:1})
  await adopt(daily)
  await call(tool,args) // discard the reply
  const history = after => call('workspace.read',{view:'releases',limit:1,...(after && {after})},
    undefined,{scope:'trowel:workspace:read'})
  const [original] = (await history()).items
  assert.equal(original.revisionId,revision.id)
  const live = async () => (await request(site.origin+'/p/'+original.slug)).headers.get('X-Trowel-Release')
  assert.equal(await live(),original.id)

  // Same-revision collection charges only the original execution. A distinct
  // operation still hits the cap, as does collection across revisions.
  assert.equal((await call(tool,args)).id,original.id)
  await refused(site,tool,first,'policy_blocked')
  await adopt(daily)
  const blocked = await refused(site,tool,args,'policy_blocked')
  assert.deepEqual(await refused(site,tool,first,'policy_blocked'),blocked)
  const db = await database()
  assert.equal(await db.prepare('SELECT count(*) AS n FROM tw_releases').first('n'),1)
  assert.equal(await db.prepare("SELECT count(*) AS n FROM tw_releases WHERE operation='other'").first('n'),0)
  assert.match(blocked.message,/this attempt was refused/i)
  assert.match(blocked.next,/authorized read/)
  const usage = await db.prepare(`SELECT u.decision_id FROM agent_door_usage u
    JOIN agent_door_audit a ON u.decision_id=a.id WHERE json_extract(a.row,'$.tool')='trowel.release.publish'`).all()
  assert.equal(usage.results.length,1)
  const audit = await (await site.request(site.origin+'/agents/api/audit',{headers:{cookie:site.cookie}})).json()
  assert.equal(audit.differs_from_policy,0)
  assert.deepEqual(audit.rows.filter(r=>r.tool==='trowel.release.publish').map(r=>r.outcome),['done','replayed','refused','refused','refused'])
  for (const rule of ['approval','review']) {
    await adopt(external(rule))
    const answer = await refused(site,tool,args,rule+'_required')
    assert.match(answer.next,/Do not repeat/)
  }
  for (const table of ['approvals','reviews']) {
    assert.equal(await db.prepare('SELECT count(*) AS n FROM agent_door_'+table).first('n'),0)
  }
  await adopt(autonomousPolicy())
  const {revision:b} = await propose(revision.id)
  const replacement = await call(tool,{revisionId:b.id,expected:original.id,operation:'second'})
  const head = await history()
  assert.equal(head.items[0].id,replacement.id)
  const [past] = (await history(head.next)).items
  assert.equal(past.id,original.id)
  assert.equal(past.current,0)
  assert.equal((await call('release.verify',{releaseId:past.id})).outcome,'superseded')
  const {current,history:entries} = await call('workspace.read',{revisionId:revision.id})
  assert.equal(entries.find(e=>e.release.id===original.id).release.revision,revision.id)
  assert.equal(current.release.id,replacement.id)
  assert.equal(await live(),replacement.id)
  const conflict = await refused(site,tool,{...first,idempotency_key:'stale'},'revision_conflict')
  assert.match(conflict.next,/Read/)
  assert.doesNotMatch(conflict.next,/same idempotency_key/)
  const missing = await refused(site,tool,{...args,revisionId:'absent',idempotency_key:'missing'},'record_unavailable')
  assert.match(missing.next,/Do not repeat/)
  assert.equal(await live(),replacement.id)
  assert.equal(entries.length,2)
  assert.equal(await db.prepare("SELECT count(*) AS n FROM tw_releases WHERE operation='first'").first('n'),1)
})

test('an approved search report records every row once', async t => {
  const site = await worker(t,undefined,undefined,{fixturePreparation:true})
  const {call,adopt,post,request,origin,cookie} = site
  const policy = autonomousPolicy()
  policy.reviewers = ['sponsor']
  policy.rules.push({id:'reports',class:'standard',do:'approval',approver:['sponsor'],wait:'PT1H'})
  await adopt(policy)
  const {query:_,url,impressions,clicks,...report} = step('search.snapshot_import')
  const args = {...report,rows:['one','two','three'].map(query=>({query,url,impressions,clicks})),idempotency_key:'report'}
  Object.assign(args.rows[2],{start:'2025-05-01',end:'2025-05-02'})
  // A faulty report is refused before anyone is asked to approve it.
  await call('search.report_import',{...args,rows:[...args.rows,{...args.rows[0],impressions:1}],idempotency_key:'faulty'},'invalid_arguments')
  await call('search.report_import',{...args,capturedAt:'2099-01-01T00:00:00Z',idempotency_key:'future'},'invalid_arguments')
  const id = await call('search.report_import',args,'approval_required')
  const total = async () => (await call('search.observations',{view:'ranked',start:'2025-01-01',end:report.end})).total
  assert.equal(await total(),0)
  const path = '/agents/api/approvals/'+id
  const {approval} = await (await request(origin+path,{headers:{cookie}})).json()
  assert.ok(approval.summary.items.some(item=>item.startsWith('Record 3 search rows')))
  assert.ok(approval.summary.items.includes('Dates 2025-05-01 to '+report.end))
  assert.equal((await post(path+'/approve',{revision:approval.revision,summary_sha256:approval.summary_sha256},{cookie})).status,200)
  assert.equal((await call('search.report_import',args)).recorded,3)
  assert.equal(await total(),3)
  await adopt(autonomousPolicy())
  // A held lead file is recorded whole after approval, and once.
  const held = autonomousPolicy()
  held.reviewers = ['sponsor']
  held.rules.push({id:'imports',class:'sensitive',do:'approval',approver:['sponsor'],wait:'PT1H'},
    {id:'one-record',class:'sensitive',do:'autonomous',max:1}) // a file counts each of its rows against the limit
  const csv = 'Date,Email\n2026-01-02 10:00:00 UTC,one@example.invalid\n2026-01-03 10:00:00 UTC,two@example.invalid\n'
  const leads = {namespace:'unbounce',csv,mapping:{email:'Email',createdAt:'Date'}}
  const scope = {scope:'trowel:page:write trowel:page:manage trowel:workspace:read'}
  const {planId} = await call('page.import_plan',{campaign:'trial',kind:'leads',leads},undefined,scope)
  await adopt(held)
  const apply = {campaign:'trial',planId,csv,idempotency_key:'leads'}
  const pending = '/agents/api/approvals/'+await call('page.import_apply',apply,'approval_required',scope)
  const {approval:ask} = await (await request(origin+pending,{headers:{cookie}})).json()
  assert.ok(ask.summary.items.some(item=>/file of 2 rows/.test(item)))
  assert.match(await call('page.import_apply',{...apply,csv:csv+'\n\n',idempotency_key:'other-file'},'revision_conflict',scope),/differs from the plan/)
  assert.equal((await post(pending+'/approve',{revision:ask.revision,summary_sha256:ask.summary_sha256},{cookie})).status,200)
  assert.equal((await call('page.import_apply',apply,undefined,scope)).staged,2)
  await call('page.import_apply',{campaign:'trial',planId,undo:true},'approval_required',scope)
  // Settled, the call lets go of the file. One that waits closes when the owner erases somebody in it.
  const holding = async email => (await (await site.database()).prepare(`SELECT id FROM agent_door_approvals
    WHERE instr(saved||coalesce(result,''),?)>0`).bind(email).all()).results.length
  assert.equal(await holding('one@example.invalid'),0)
  const waits = {campaign:'later',kind:'leads',leads:{...leads,namespace:'later'},idempotency_key:'waits'}
  await call('page.import_plan',waits,'approval_required',scope)
  assert.equal(await holding('one@example.invalid'),1)
  await adopt(autonomousPolicy())
  // A person the owner erased stays out of every later file, even where nobody has sent an inquiry yet.
  const erased = await request(origin+'/app/move?leads',{method:'POST',headers:{origin,cookie},body:new URLSearchParams({erase:'ONE@example.invalid'})})
  assert.match(await erased.text(),/1 imported records erased/)
  await call('page.import_plan',waits,'subject_erased',scope)
  assert.equal(await holding('one@example.invalid'),0)
  const again = await call('page.import_plan',{campaign:'other',kind:'leads',leads:{...leads,namespace:'sheet'}},undefined,scope)
  assert.deepEqual([again.review.eligible,again.review.erased],[1,1])
  // Many products use the address as the ID. It goes with the person.
  const accounts = 'Login,Email,Date\nmia@example.invalid,Mia@example.invalid,2026-01-02\n\u00c5SA@example.invalid,\u00e5sa@example.invalid,2026-01-02\n'
  const known = {campaign:'trial',kind:'leads',leads:{namespace:'accounts',csv:accounts,mapping:{sourceId:'Login',email:'Email',createdAt:'Date'}}}
  const members = await call('page.import_plan',known,undefined,scope)
  assert.equal((await call('page.import_apply',{campaign:'trial',planId:members.planId,csv:accounts},undefined,scope)).staged,2)
  for (const erase of ['mia@example.invalid','\u00e5sa@example.invalid'])
    await request(origin+'/app/move?leads',{method:'POST',headers:{origin,cookie},body:new URLSearchParams({erase})})
  assert.equal((await (await site.database()).prepare("SELECT count(*) AS n FROM tw_move_leads WHERE instr(lower(source_id||email),'mia@')>0 OR email='' AND instr(source_id,'@')>0").first()).n,0)
  assert.equal((await call('page.import_plan',known,undefined,scope)).review.erased,2)
  // The largest report with the longest shared text exceeds one database value if that text is repeated for each row.
  const long = {...args,source:'検'.repeat(2048),coverage:'索'.repeat(500),idempotency_key:'long',
    rows:Array.from({length:1100},(_,i)=>({query:'問'.repeat(240)+i,url,impressions:i,clicks:0,position:3.5}))}
  assert.equal((await call('search.report_import',long)).recorded,1100)
  const {items:[most]} = await call('search.observations',{view:'ranked',start:report.start,end:report.end,source:long.source,limit:1})
  assert.deepEqual([most.query,most.source,most.coverage,most.impressions,most.position],[long.rows[1099].query,long.source,long.coverage,1099,3.5])
  // The owner types an accented letter in the usual way, whatever way the file wrote it.
  const accented = {campaign:'trial',kind:'leads',leads:{...leads,csv:'Email,Date\njo\u0308rg@example.invalid,2026-01-02\n'}}
  const named = await call('page.import_plan',accented,undefined,scope)
  await call('page.import_apply',{campaign:'trial',planId:named.planId,csv:accented.leads.csv},undefined,scope)
  const gone = await request(origin+'/app/move?leads',{method:'POST',headers:{origin,cookie},body:new URLSearchParams({erase:'J\u00f6rg@example.invalid'})})
  assert.match(await gone.text(),/1 imported records erased/)
  assert.equal((await call('page.import_plan',accented,undefined,scope)).review.erased,1)
})

test('approval can send before collection, leaving an uncertain delivery on hold', async t => {
  const before = process.env.TROWEL_V020_DIST
  const dir = before ? await mkdtemp('.collection-') : 'dist'
  if (before) {
    t.after(()=>rm(dir,{recursive:true,force:true}))
    // The host enumerates modules once. Register both sets of hashed chunks at boot.
    await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
    await cp(before,dir,{recursive:true})
  }
  const site = await requestFixture(t,dir+'/server/wrangler.json')
  const {adopt,capture,posts,commits,call,post,request,origin,cookie,database,rebind,view} = site
  const item = await capture()
  const args = {...item,idempotency_key:'handoff'}
  const tool = 'lead.handoff'
  await adopt(external('approval'))
  const id = await call(tool,args,'approval_required')
  const path = '/agents/api/approvals/'+id
  const approval = async () => (await (await request(origin+path,{headers:{cookie}})).json()).approval
  const {revision,summary_sha256,summary} = await approval()
  const restart = async build => {
    if (before) await cp(build,dir,{recursive:true})
    await rebind([])
  }
  await restart('dist')
  const retainedApproval = await approval()
  assert.equal(retainedApproval.summary_sha256,summary_sha256)
  assert.deepEqual(retainedApproval.summary,summary)
  const pending = (await (await site.rpc('tools/call',{name:'trowel.'+tool,arguments:args})).json()).result
  assert.equal(pending._meta['com.runeditrun/error'].approval.id,id)
  assert.match(JSON.parse(pending.content[0].text).next,/Wait for the decision/)
  assert.equal(pending.structuredContent,undefined)
  assert.equal((await approval()).state,'pending')
  assert.equal(posts.length,0)
  const activity = async () => (await (await request(origin+'/agents/api/audit',{headers:{cookie}})).json()).rows
    .filter(r=>r.tool==='trowel.lead.handoff')
  assert.deepEqual((await activity()).map(r=>r.outcome),['pending','replayed'])
  assert.equal((await post(path+'/approve',{revision,summary_sha256},{cookie})).status,200)
  assert.equal(posts.length,1)
  const approved = async () => {
    assert.equal((await approval()).state,'executed')
    assert.ok((await view('/agents/approvals/'+id)).includes('data-approval-state="executed"'))
  }
  await approved()
  await adopt(external('blocked'))
  const block = await refused(site,tool,args,'policy_blocked')
  assert.match(block.next,/Do not repeat/)
  assert.equal((await activity()).at(-1).code,'policy_blocked')
  const read = () => call('lead.requests',{releaseId:item.releaseId},undefined,{scope:'trowel:lead:read'})
  await call('lead.requests',{releaseId:item.releaseId},403,{scope:'trowel:lead:manage'})
  const [held] = (await read()).items
  assert.equal(held.id,item.id)
  assert.equal(held.receiver,item.receiver)
  assert.equal(held.confirmation,null)
  assert.equal(held.status,'uncertain')
  assert.equal(held.next,'owner_reconciliation')
  assert.equal(held.attemptRef,undefined)
  assert.ok((await view(held.ownerPath)).includes(posts[0].id))
  assert.ok(!JSON.stringify([held,block]).includes(posts[0].id))
  const retained = async () => {
    const db = await database()
    const rows = {}
    for (const table of ['agent_door_calls','agent_door_approvals','agent_door_usage','lead_attempts','tw_releases','agent_door_reviews']) {
      rows[table] = (await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results
    }
    return rows
  }
  await adopt(external('blocked'),{paused:true})
  await call('lead.requests',{releaseId:item.releaseId},'agents_paused')
  const snapshot = await retained()
  assert.equal(snapshot.lead_attempts.length,1)
  assert.equal(snapshot.lead_attempts[0].outcome,'uncertain')
  assert.equal(snapshot.tw_releases.length,1)
  assert.equal(snapshot.agent_door_approvals.length,1)
  for (const build of [before,'dist']) {
    await restart(build)
    await approved()
    await call('lead.requests',{releaseId:item.releaseId},'agents_paused')
    const actual = await retained()
    for (const table of Object.keys(snapshot)) {
      assert.ok(JSON.stringify(actual[table])===JSON.stringify(snapshot[table]),table+' changed on restart')
    }
  }
  await adopt(external('blocked'))
  assert.deepEqual((await read()).items,[held])
  const restore = await rebind(['TROWEL_REQUEST_RECEIVER'])
  assert.deepEqual((await read()).items,[{...held,receiver:null}])
  await restore()
  assert.deepEqual((await read()).items,[held])
  assert.equal(posts.length,1)
  assert.equal(commits.size,1)
})
