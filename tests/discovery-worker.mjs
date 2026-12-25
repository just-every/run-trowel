// After build, optionally supply TROWEL_DISCOVERY_BEFORE_DIST from 69073ee6.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import surface from '../agent-surface.json' with {type:'json'}
import { app } from '../src/trowel/app.ts'
import { workspaceRole } from '../src/trowel/access.ts'
import { answered } from './agent-answer.mjs'
import { autonomousPolicy } from './agent-signing.mjs'
import { receiver, requestFixture, step } from './hosted-worker.mjs'

const all = surface.tools.map(tool => tool.name)
const ownerOnly = ['experiment.qualification','experiment.start','experiment.finish','lead.reply','lead.propose_reply','lead.reply_status','lead.stops','lead.record_stop','stops.read','stops.take','lead.record_elsewhere','lead.suppress','lead.reply_history','lead.assessment','lead.qualify','lead.confirm','lead.qualification','lead.handoff','page.import_apply','page.set_look','release.publish','release.rollback','release.unpublish']
const previous = all.filter(name => !name.startsWith('trowel.page.import_') && !name.startsWith('trowel.stops.') && !name.startsWith('trowel.site.') && name !== 'trowel.page.look' && name !== 'trowel.page.set_look' && name !== 'trowel.lead.stops' && name !== 'trowel.lead.record_stop' && name !== 'trowel.lead.suppress' && name !== 'trowel.lead.reply_history' && name !== 'trowel.lead.reply' && name !== 'trowel.lead.propose_reply' &&name !== 'trowel.lead.reply_status' && name !== 'trowel.experiment.qualification' && name !== 'trowel.lead.assessment' && name !== 'trowel.lead.qualify' && name !== 'trowel.lead.record_elsewhere' && name !== 'trowel.lead.confirm' && name !== 'trowel.lead.qualification')
const editable = all.filter(name => !ownerOnly.includes(name.slice('trowel.'.length)))

async function list(rpc, expected) {
  const response = await rpc('tools/list')
  assert.equal(response.status,200)
  const {result} = await response.json()
  assert.equal(result.cacheScope,'private')
  assert.equal(result.ttlMs,0)
  assert.deepEqual(result.tools.map(tool => tool.name),expected)
  for (const tool of result.tools) {
    assert.equal(tool._meta['com.runeditrun/scope'],surface.tools.find(t=>t.name===tool.name).scope)
  }
}

async function direct(rpc, name, args, code, status = 200) {
  const tool = surface.tools.find(t => t.name === 'trowel.'+name)
  const input = tool?.readOnly ? args : {...args,idempotency_key:randomUUID()}
  const response = await rpc('tools/call',{name:'trowel.'+name,arguments:input})
  assert.equal(response.status,status,name)
  const {result,error} = await response.json()
  assert.equal(error?.data.code ?? result?._meta['com.runeditrun/error']?.code,code,name)
  if (status === 403) {
    assert.equal(error.data.scope,tool.scope)
    assert.ok(response.headers.get('www-authenticate').includes('scope="'+tool.scope+'"'))
  }
  if (code === 'forbidden') assert.match(result.content[0].text,/role/)
  if (!code) return answered(result)
}

async function preparePair({call,page}) {
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const proposal = step('change.propose')
  const {revision} = await call('change.propose',{...proposal,observationId,requestReceiver:receiver,
    previous:page.revision,copy:{...proposal.copy,indexed:false}})
  const other = await call('release.publish',{revisionId:revision.id,expected:page.id,operation:revision.id})
  assert.equal((await call('release.verify',{releaseId:other.id})).outcome,'verified')
  return {...step('experiment.prepare'),id:'weighted',url:page.url,goal:proposal.brief.goal,metric:'leads',
    treatmentPercent:20,controlReleaseId:page.id,treatmentReleaseId:other.id}
}

async function delegate(db) {
  const email = 'editor@example.invalid'
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('editor',?,'Editor','admin','active',1)`).bind(email).run()
  await db.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES(?,'editor',1,'active','editor-subject','admin')`).bind(email).run()
  return {email,sub:'editor-subject',act:{sub:'editor-agent',name:'Editor agent'},consent:'delegation'}
}

async function checkReconciliation(site,owner,delegated,manage,item,uncertain,fields) {
  const {database,origin} = site
  // The exact owner decision is session-only, even for an owner-sponsored agent.
  for (const rpc of [owner,delegated]) await direct(rpc,'lead.reconcile',{...fields,outcome:'received'},'tool_not_found',400)
  await direct(manage,'lead.handoff',{...item,outcome:'received'},'undeclared_arguments')
  assert.deepEqual(await direct(manage,'lead.handoff',item),uncertain)
  const editorRole = workspaceRole({role:'admin',active:true})
  const ctx = {db:await database(),actor:'editor',origin,now:new Date().toISOString(),requestReceiver:receiver}
  const forbidden = req => assert.rejects(app(ctx,req,'Test',editorRole),{status:403,message:'Owner access required'})
  await forbidden(new Request(origin+uncertain.ownerPath))
  for (const outcome of ['received','not_received']) {
    await forbidden(new Request(origin+'/app/leads/reconcile',{method:'POST',headers:{origin},
      body:new URLSearchParams({...fields,outcome})}))
  }
  assert.equal((await site.read(item)).confirmation,null)
}

test('current native access on populated D1 through role change, Stop and restart', async t => {
  const before = process.env.TROWEL_DISCOVERY_BEFORE_DIST
  const dir = before ? await mkdtemp('.discovery-') : 'dist'
  if (before) {
    t.after(()=>rm(dir,{recursive:true,force:true}))
    await cp(before,dir,{recursive:true})
  }
  const site = await requestFixture(t,dir+'/server/wrangler.json')
  const {call,connect,database,rebind,request,origin,post,cookie,adopt,posts} = site
  const restart = async build => {
    if (build) await cp(build,dir,{recursive:true})
    await rebind([])
  }
  const editor = await delegate(await database())
  const owner = await connect(), delegated = await connect(editor)
  const intake = await connect({...editor,scope:'trowel:lead:read'})
  const experiments = await connect({...editor,scope:'trowel:experiment:read'})
  const independent = await connect({...editor,consent:'separate'})
  const manage = await connect({scope:'trowel:lead:manage'})
  const erased = await site.capture()
  const deletion = await request(origin+'/app/leads/erase',{method:'POST',headers:{origin,cookie},
    body:new URLSearchParams({releaseId:erased.releaseId,id:erased.id})})
  assert.equal(deletion.status,303)
  const item = await site.capture()
  const receipt = {releaseId:item.releaseId}
  const uncertain = await site.send(item)
  assert.equal(uncertain.status,'uncertain')
  const fields = await site.form(item)
  const plan = await preparePair(site)
  const {id,expected} = await direct(delegated,'experiment.prepare',plan)
  const split = {id,expected}
  const finish = {...split,releaseId:expected}
  const role = async value => (await database()).prepare("UPDATE oa_operators SET role=? WHERE id='editor'").bind(value).run()
  const handoff = await connect({...editor,scope:'trowel:lead:manage'})
  async function checkGrants(expectedOwner,expectedTools,expectedHandoff) {
    // Door admission counts requests. Listing must not create calls, decisions or product work.
    const work = async () => (await database()).prepare(`SELECT
      (SELECT count(*) FROM agent_door_calls) AS calls, (SELECT count(*) FROM agent_door_audit) AS audit,
      (SELECT count(*) FROM agent_door_approvals) AS approvals, (SELECT count(*) FROM agent_door_reviews) AS reviews,
      (SELECT count(*) FROM tw_experiments) AS plans, (SELECT count(*) FROM lead_attempts) AS attempts`).first()
    const prior = await work()
    await list(owner,expectedOwner)
    await list(delegated,expectedTools)
    await list(intake,['trowel.lead.requests'])
    await list(experiments,['trowel.experiment.list','trowel.experiment.results'])
    await list(manage,['trowel.lead.handoff'])
    await list(handoff,expectedHandoff)
    await list(await connect({scope:''}),[])
    assert.deepEqual(await work(),prior)
    const {result} = await (await owner('initialize')).json()
    assert.equal(result.capabilities.tools.listChanged,false)
    const listen = await owner('subscriptions/listen',{notifications:{toolsListChanged:true}})
    assert.equal((await listen.json()).error.data.code,'capability_not_declared')
    await direct(handoff,'lead.handoff',item,'forbidden')
    await direct(intake,'lead.handoff',item,'insufficient_scope',403)
    await direct(experiments,'lead.requests',receipt,'insufficient_scope',403)
    await direct(manage,'lead.requests',receipt,'insufficient_scope',403)
    await direct(experiments,'experiment.prepare',plan,'insufficient_scope',403)
    assert.equal((await direct(experiments,'experiment.list',{})).items[0].id,id)
    const intakeRow = (await direct(intake,'lead.requests',receipt)).items[0]
    assert.equal(intakeRow.status,'uncertain')
    assert.doesNotMatch(JSON.stringify(intakeRow),/buyer|marketing|deliveryId/)
    assert.equal((await direct(manage,'lead.handoff',{...item,receiver:receiver+'/wrong'})).status,'receiver_unavailable')
    await direct(delegated,'experiment.start',split,'forbidden')
    await direct(delegated,'experiment.finish',finish,'forbidden')
    await direct(delegated,'lead.handoff',item,'forbidden')
  }
  if (before) {
    await checkGrants(previous,previous,['trowel.lead.handoff'])
    await role('member')
    await list(delegated,previous)
    await direct(delegated,'lead.requests',receipt,'forbidden')
    await role('admin')
    t.diagnostic('Starting Worker listed all 24 for both roles despite native refusals.')
  }

  // Carry a pending decision and the exact evidence across the upgrade.
  const held = autonomousPolicy()
  held.rules.push({id:'hold',class:'sensitive',do:'approval',approver:['person:owner'],wait:'PT1H'})
  await adopt(held)
  const approvalId = await call('experiment.prepare',{...plan,id:'held'},'approval_required',editor)
  const path = '/agents/api/approvals/'+approvalId
  const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
  if (before) await restart('dist')
  await list(delegated,editable)
  await role('member')
  await list(delegated,[])
  await list(intake,[])
  await direct(delegated,'experiment.list',{},'forbidden')
  await direct(delegated,'lead.requests',receipt,'forbidden')
  await restart()
  await list(delegated,[])
  const {approval} = await (await post(path+'/approve',{revision,summary_sha256},{cookie})).json()
  assert.deepEqual([approval.state,approval.code],['refused','forbidden'])
  assert.equal(await (await database()).prepare('SELECT count(*) AS n FROM tw_experiments').first('n'),1)
  await role('admin')
  await adopt(autonomousPolicy())

  await checkGrants(all,editable,[])
  await checkReconciliation(site,owner,delegated,manage,item,uncertain,fields)

  assert.equal((await direct(delegated,'experiment.prepare',plan)).id,id)
  await direct(owner,'experiment.start',split)
  await direct(delegated,'experiment.finish',finish,'forbidden')
  const {report} = await direct(delegated,'experiment.results',{id})
  assert.deepEqual(report.split,{control:0.8,treatment:0.2})
  assert.ok((await direct(owner,'experiment.finish',finish)).publishedReleaseId)

  const partial = autonomousPolicy()
  partial.rules = [{id:'status',class:'sensitive',do:'autonomous'}]
  await adopt(partial)
  await list(manage,[])
  await list(intake,['trowel.lead.requests'])
  await direct(manage,'lead.handoff',item,'policy_unset')
  await adopt(autonomousPolicy(),{paused:true})
  await list(owner,[])
  await direct(owner,'lead.requests',receipt,'agents_paused')
  await adopt(autonomousPolicy(),{revoked:{agents:[],consents:['delegation']}})
  async function withdrawn(rpc) {
    assert.equal((await rpc('tools/list')).status,401)
    await direct(rpc,'lead.requests',receipt,'unauthenticated',401)
  }
  await withdrawn(delegated)
  await list(independent,editable)
  await list(owner,all)
  const stop = async value => (await database()).prepare('UPDATE bs_settings SET stopped=?').bind(value).run()
  await stop(1)
  await withdrawn(owner)
  await restart()
  await withdrawn(owner)
  await stop(0)
  await withdrawn(delegated)
  await list(independent,editable)
  await list(owner,all)
  assert.equal(await site.decide(fields,'received'),303)
  const retained = async () => {
    assert.equal(await site.read(erased),undefined)
    assert.equal((await site.send(erased)).status,'erased')
    assert.equal((await site.read(item)).confirmation,'received')
    assert.equal((await site.send(item)).status,'delivered')
    assert.equal(posts.length,1)
    assert.equal((await call('experiment.results',{id})).experiment.finished.releaseId,expected)
    assert.equal((await (await request(origin+path,{headers:{cookie}})).json()).approval.state,'refused')
    await withdrawn(delegated)
  }
  if (before) {
    await restart(before)
    await retained()
    await list(independent,previous)
    await direct(independent,'lead.handoff',item,'forbidden')
    await restart('dist')
    await list(independent,editable)
  } else await restart()
  await retained()
  t.diagnostic('Owner 36, editor 20, member 0. Retained refusal, split and confirmation with one simulated POST.')
})
