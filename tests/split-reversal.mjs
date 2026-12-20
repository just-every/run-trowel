// Supply untouched dist from 795786411f1b518a606523fe88c8e4bcc34b1606.
import assert from 'node:assert/strict'
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from './agent-signing.mjs'
import { assessment, checks, requestFixture } from './hosted-worker.mjs'
import { manager, yes } from './delegated-qualification.mjs'
import { both, name, split } from './split-fixture.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

test('0038 leaves populated 0037 histories unlinked',async t=>{
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const folder = 'migrations/core/'
  for (const file of (await readdir(folder)).filter(f=>f.endsWith('.sql') && f<'0038').sort()) {
    db.exec(await readFile(folder+file,'utf8'))
  }
  db.exec(`INSERT INTO lead_forms VALUES ('old','Local',NULL);
    INSERT INTO lead_receipts(id,release_id,synthetic,captured_at) VALUES('receipt','old',0,'2026-12-20');
    INSERT INTO lead_qualifications(lead_id,version,criterion,decision,recorded_at)
      VALUES ('receipt',1,'fit-v1','qualified',1),('receipt',2,'fit-v1','unknown',2);
    INSERT INTO tw_experiments(id,url,config,prepared,started,accepted_inquiries)
      VALUES('trial','https://example.invalid','{}','{}','{}',1);
    INSERT INTO tw_experiment_assignments VALUES('trial','unit','control',2000,0);
    INSERT INTO tw_experiment_visits(experiment_id,id,assignment_id,exposed_at,goal_receipt,form_hash)
      VALUES('trial','view','unit',1,'goal','goal');`)
  const snapshot = () => ['lead_receipts','lead_qualifications','tw_experiments','tw_experiment_assignments',
    'tw_experiment_visits'].map(table=>db.prepare('SELECT * FROM '+table).all())
  const before = snapshot()
  db.exec(await readFile(folder+'0038_experiment_inquiries.sql','utf8'))
  assert.deepEqual(snapshot(),before)
  assert.deepEqual(db.prepare('SELECT * FROM tw_experiment_inquiries').all(),[])
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('retained .19 → candidate → .19 → candidate on one split and both queues',async t=>{
  const old = process.env.TROWEL_V019_DIST
  assert.ok(old)
  const dir = await mkdtemp('.split-reversal-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  // The host enumerates module paths only at boot. Include both builds'
  // hashed filenames, with the original .19 entry and assets taking precedence.
  await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old,dir,{recursive:true})
  const site = await requestFixture(t,dir+'/server/wrangler.json')
  const {database,call,adopt,page,discovery,rebind,posts} = site
  const {fields,save,report} = assessment(site)
  const {prepare,submit} = manager(site)
  const {id,start,read,finish} = await split(site)
  const capture = await start()
  const prior = await capture()
  await submit(await prepare(prior,yes))
  assert.ok(!(await discovery(both)).some(tool=>tool.name===name))
  await adopt(heldPolicy())
  await call('workspace.version',{},undefined,{scope:'trowel:workspace:read'})
  const hold = await call('change.save_draft',{previous:null,draft:{title:'Later',body:'Deferred'}},
    'approval_required',{scope:'trowel:change:write'})
  await adopt(autonomousPolicy())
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
    assert.equal((await discovery(both)).some(tool=>tool.name===name),build!==old)
  }
  await switchTo('dist')
  await prior.retry()
  const counts = async (total,qualified,ruledOut,unavailable) => {
    const {report:{control}} = await read()
    assert.deepEqual(control,{releaseId:page.id,total,qualified,ruledOut,unknown:total-qualified-ruledOut,unavailable})
    assert.equal((await call('experiment.results',{id})).report.control.completions,total)
  }
  await counts(1,0,0,1)
  const retained = await capture(), erased = await capture()
  await submit(await prepare(retained,yes))
  await submit(await prepare(erased,yes))
  await counts(3,2,0,1)
  await switchTo(old)
  assert.equal((await report(page.id)).releases[0].qualified,3)
  assert.equal(await save(await fields(retained),'ruled_out'),303)
  assert.equal(await checks(site).change('erase',{releaseId:page.id,id:erased.id}),303)
  const gap = await capture()
  assert.equal(await save(await fields(gap),'qualified'),303)
  await switchTo('dist')
  await gap.retry()
  await finish()
  await counts(4,0,1,3)
  assert.deepEqual((await report(page.id)).releases,[{releaseId:page.id,total:4,qualified:2,ruledOut:1,unknown:1}])
  const db = await database()
  assert.equal(await db.prepare('SELECT count(*) AS n FROM tw_experiment_inquiries').first('n'),1)
  assert.equal(await db.prepare('SELECT count(*) AS n FROM lead_qualifications WHERE lead_id=?').bind(retained.id).first('n'),2)
  assert.equal(posts.length,0)
})
