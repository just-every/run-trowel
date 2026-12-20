// Supply the untouched dist from 050784e17726939f348be4fc5a28c26399ff7154.
import assert from 'node:assert/strict'
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from './agent-signing.mjs'
import { assessment, checks, requestFixture } from './hosted-worker.mjs'
import { grant, manager, yes, no } from './delegated-qualification.mjs'

test('0037 on populated 0036 preserves owner history, processor checks and policy',async t=>{
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const folder = 'migrations/core/'
  for (const name of (await readdir(folder)).filter(name=>name.endsWith('.sql') && name<'0037').sort()) {
    db.exec(await readFile(folder+name,'utf8'))
  }
  db.exec(`INSERT INTO lead_forms VALUES ('past','Local',NULL);
    INSERT INTO lead_receipts VALUES
      ('lead','past',NULL,'processor','buyer@example.invalid',0,0,'2026-12-20',NULL,NULL),
      ('test','past',NULL,NULL,NULL,0,1,'2026-12-20',NULL,NULL),
      ('gone','past',NULL,NULL,NULL,NULL,0,NULL,'2026-12-20','owner');
    INSERT INTO lead_attempts(release_id,lead_id,event_key,actor,started_at,expires_at,outcome)
      VALUES ('past','lead','send','fixture','2026-12-20',0,'uncertain');
    INSERT INTO lead_checks VALUES (1,1,'check','owner','2026-12-20',1,'received');
    INSERT INTO lead_qualifications VALUES ('lead',1,'fit-v1','qualified',1),('lead',2,'fit-v1','unknown',2);
    INSERT INTO lead_check_windows VALUES (1,4,'owner',1);`)
  const before = () => ['lead_checks','lead_attempts','lead_check_windows'].map(name=>db.prepare('SELECT * FROM '+name).all())
  const snapshot = before()
  db.exec(await readFile(folder+'0037_delegated_qualification.sql','utf8'))
  assert.deepEqual(before(),snapshot)
  assert.deepEqual(db.prepare('SELECT id FROM lead_receipts WHERE assessment_ref IS NOT NULL').all().map(r=>r.id),['lead'])
  const rows = db.prepare('SELECT * FROM lead_qualifications ORDER BY version').all()
  assert.deepEqual(rows.map(row=>row.decision),['qualified','unknown'])
  assert.ok(rows.every(r=>r.fit===null && r.follow_up===null && r.basis===null && r.agent_id===null && r.sponsor===null))
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('retained .18 Worker, delegated correction, reversal, intervening edits and return',async t=>{
  const old = process.env.TROWEL_V018_DIST
  assert.ok(old)
  const dir = await mkdtemp('.delegation-reversal-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(old,dir,{recursive:true})
  const site = await requestFixture(t,dir+'/server/wrangler.json')
  const {capture,page,posts,view,discovery,database,rebind} = site
  const {select,prepare,read,submit} = manager(site)
  const {fields,save,report,path} = assessment(site)
  const {change} = checks(site)
  const releaseId = page.id
  const ledger = async () => (await (await database()).prepare(
    'SELECT name,state FROM _rer_deploy_migrations ORDER BY name').all()).results
  const applied = await ledger()
  for (const n of ['0034','0035','0036','0037']) {
    assert.ok(applied.some(row=>row.name.includes(n) && row.state==='applied'))
  }
  // Unrelated held and reviewed calls must survive each switch untouched.
  await site.adopt(heldPolicy())
  await site.call('workspace.version',{},undefined,{scope:'trowel:workspace:read'})
  const hold = await site.call('change.save_draft',{previous:null,draft:{title:'Later',body:'Deferred'}},
    'approval_required',{scope:'trowel:change:write'})
  await site.adopt(autonomousPolicy())
  const queue = async name => (await (await site.request(site.origin+'/agents/api/'+name,
    {headers:{cookie:site.cookie}})).json())[name]
  const [review] = await queue('reviews')
  assert.equal(review.state,'open')
  assert.equal(await change('window',{releaseId,version:0,hours:4}),303)
  const switchTo = async build => {
    await cp(build,dir,{recursive:true})
    await rebind([])
    assert.deepEqual(await ledger(),applied)
    assert.ok((await queue('approvals')).some(item=>item.id===hold && item.state==='pending'))
    assert.ok((await queue('reviews')).some(item=>item.id===review.id && item.state==='open'))
    assert.match(await view('/app/leads?release='+releaseId),/Agent recording window · 4 hours/)
    assert.deepEqual((await discovery(grant)).map(t=>t.name),build===old?[]:['trowel.lead.assessment','trowel.lead.qualify'])
  }
  assert.deepEqual(await discovery(grant),[])
  const retained = await capture(), erased = await capture()
  assert.equal(await save(await fields(retained),'ruled_out'),303)
  await switchTo('dist')
  assert.equal((await read(await select(retained))).recordedBy,'owner')
  const accepted = await prepare(retained,yes)
  await submit(accepted)
  await submit(await prepare(erased,no))
  const stale = await prepare(retained,no)
  await switchTo(old)
  assert.deepEqual((await report(releaseId)).releases,[{releaseId,total:2,qualified:1,ruledOut:1,unknown:0}])
  assert.match(await view(path(retained)),/Decision 2/)
  assert.equal(await save(await fields(retained),'unknown'),303)
  assert.equal(await change('erase',{releaseId,id:erased.id}),303)
  const later = await capture()
  await switchTo('dist')
  await submit(stale,'revision_conflict')
  assert.deepEqual(await submit(accepted),{status:'recorded',version:2})
  assert.equal((await read(await select(retained))).version,3)
  assert.equal(await select(erased),null)
  assert.equal(await (await database()).prepare('SELECT COUNT(*) AS n FROM lead_qualifications WHERE lead_id=?').bind(erased.id).first('n'),0)
  await submit(await prepare(later,yes))
  assert.deepEqual((await report(releaseId)).releases,[{releaseId,total:3,qualified:1,ruledOut:0,unknown:2}])
  assert.equal(posts.length,0)
})
