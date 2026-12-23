// Use the untouched v0.1.22 dist from 1f09d0a22dfde57f161a872286c52413b0213ef8.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { heldPolicy } from './agent-signing.mjs'
import { assessment, checks } from './hosted-worker.mjs'
import { manager, yes } from './delegated-qualification.mjs'
import { access, contactPolicy, fixture } from './reply-fixture.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

test('0039 on populated 0038 preserves decisions and grants, issues no contact or synthetic route',async t=>{
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const folder = 'migrations/core/'
  for (const name of (await readdir(folder)).filter(f=>f.endsWith('.sql') && f<'0039').sort()) {
    db.exec(await readFile(folder+name,'utf8'))
  }
  db.exec(`INSERT INTO lead_forms VALUES ('release','Local',NULL);
    INSERT INTO lead_receipts(id,release_id,email,synthetic,captured_at,erased_at) VALUES
      ('original','release','buyer@example.invalid',0,'2026-12-20',NULL),
      ('synthetic','release','test@example.invalid',1,'2026-12-20',NULL),
      ('gone','release',NULL,0,NULL,'2026-12-20');
    INSERT INTO lead_qualifications(lead_id,version,criterion,decision,recorded_at)
      VALUES ('original',1,'fit-v1','qualified',1);
    INSERT INTO agent_door_agents(id,name,sponsor,sponsor_name,revoked) VALUES('gone','Writer','owner','Owner',1);`)
  const read = table=>db.prepare('SELECT * FROM '+table).all()
  const snapshot = ()=>['lead_receipts','lead_qualifications','agent_door_agents'].map(read)
  const original = snapshot()
  db.exec(await readFile(folder+'0039_lead_replies.sql','utf8'))
  assert.deepEqual(snapshot(),original)
  assert.deepEqual(read('lead_reply_routes').map(row=>row.lead_id),['original'])
  assert.deepEqual(read('lead_replies'),[])
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('retained .22 → candidate → .22 → candidate keeps claims, withdrawals, edits and both queues',async t=>{
  const old = process.env.TROWEL_V022_DIST
  assert.ok(old)
  const dir = await mkdtemp('.reply-reversal-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old,dir,{recursive:true})
  const site = await fixture(t,dir+'/server/wrangler.json')
  const {capture,adopt,call,plan,send,qualified,discovery,rebind,messages,database,suppress,status,edge} = site
  const {fields,save} = assessment(site)
  const {prepare,submit} = manager(site)
  const prior = await capture('before@example.invalid',false)
  await submit(await prepare(prior,yes))
  assert.deepEqual(await discovery(access),[])
  await adopt(heldPolicy())
  await call('workspace.version',{},undefined,{scope:'trowel:workspace:read'})
  const hold = await call('change.save_draft',{previous:null,draft:{title:'Later',body:'Deferred'}},
    'approval_required',{scope:'trowel:change:write'})
  await adopt(contactPolicy())
  const queue = async key => (await (await site.request(site.origin+'/agents/api/'+key,
    {headers:{cookie:site.cookie}})).json())[key]
  const [review] = await queue('reviews')
  const switchTo = async build => {
    await cp(build,dir,{recursive:true})
    await rebind([])
    const db = await database()
    const ledger = await db.prepare('SELECT name,sha256,state FROM _rer_deploy_migrations ORDER BY rowid').all()
    assert.deepEqual(ledger.results,spec.migrations.map(({name,sha256})=>({name,sha256,state:'applied'})))
    assert.ok((await queue('approvals')).some(row=>row.id===hold && row.state==='pending'))
    assert.ok((await queue('reviews')).some(row=>row.id===review.id && row.state==='open'))
    assert.deepEqual((await discovery(access)).map(tool=>tool.name),
      build===old?[]:['trowel.lead.propose_reply','trowel.lead.reply','trowel.lead.reply_status'])
  }
  await switchTo('dist')
  const accepted = await plan(prior)
  const uncertain = await qualified('uncertain@example.invalid')
  const stale = await qualified('stale@example.invalid')
  const blocked = await qualified('blocked@example.invalid')
  const gone = await qualified('gone@example.invalid')
  assert.equal((await send(accepted.args)).disposition,'accepted')
  assert.equal((await send(gone.args)).disposition,'accepted')
  edge.post=()=>new Response(null,{status:504})
  assert.equal((await send(uncertain.args)).disposition,'uncertain')
  await suppress(blocked.item)
  const retired = {...access,act:{sub:'retired',name:'Earlier manager'}}
  await discovery(retired)
  assert.equal((await site.post('/agents/api/agents/retired/revoke',{},{cookie:site.cookie})).status,200)
  const restore = await rebind(['TROWEL_REPLY_DOMAIN_ID'])
  await switchTo(old)
  await send(stale.args,400)
  assert.equal(await save(await fields(stale.item),'unknown'),303)
  assert.equal(await save(await fields(stale.item),'qualified'),303)
  assert.equal(await checks(site).change('erase',{releaseId:gone.item.releaseId,id:gone.item.id}),303)
  const later = await capture('after@example.invalid',false)
  await submit(await prepare(later,yes))
  await switchTo('dist')
  assert.equal((await status(stale.selection)).eligibility,'sender_unavailable')
  await restore()
  await send(stale.args,401,retired)
  await send(stale.args,'revision_conflict')
  assert.equal((await status(blocked.selection)).eligibility,'suppressed')
  assert.equal((await status(gone.selection)).eligibility,'erased')
  const rows = await (await database()).prepare('SELECT provider_id FROM lead_replies').all()
  assert.equal(rows.results.length,2)
  assert.ok(!rows.results.some(r=>r.provider_id===messages[1].id))
  for (const [record,state] of [[accepted,'accepted'],[uncertain,'uncertain']]) {
    assert.equal((await send(record.args)).disposition,state)
    assert.equal((await status(record.selection)).disposition,state)
    await send({...record.args,idempotency_key:randomUUID()},'revision_conflict')
  }
  assert.equal(messages.length,3)
  edge.post=undefined
  assert.equal((await send((await plan(later)).args)).disposition,'accepted')
  assert.deepEqual(messages[3].body.to,['after@example.invalid'])
  assert.equal(messages.length,4)
})
