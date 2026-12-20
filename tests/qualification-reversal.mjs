// Supply the untouched dist built at e9ff7129 before building this checkout.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { assessment, checks, requestFixture } from './hosted-worker.mjs'

// The hosted fixture applies all migrations before bootstrap. Exercise the
// schema transition separately with a populated confirmation history.
test('0035 preserves populated 0034 with no decisions inferred',async t=>{
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const folder = 'migrations/core/'
  for(const file of (await readdir(folder)).filter(f=>f.endsWith('.sql') && f<'0035').sort()){
    db.exec(await readFile(folder+file,'utf8'))
  }
  db.exec(`INSERT INTO lead_forms VALUES ('past','Local',NULL);
    INSERT INTO lead_receipts VALUES ('receipt','past',NULL,'processor','buyer@example.invalid',0,0,'2026-12-20',NULL,NULL);
    INSERT INTO lead_attempts(release_id,lead_id,event_key,actor,started_at,expires_at,outcome)
      VALUES ('past','receipt','original','fixture','2026-12-20',0,'uncertain');
    INSERT INTO lead_checks VALUES (1,1,'check','owner','2026-12-20',1,'received');`)
  const history = () => db.prepare(`SELECT * FROM lead_receipts r JOIN lead_attempts a ON a.lead_id=r.id
    JOIN lead_checks c ON c.attempt=a.id`).all()
  const before = history()
  assert.equal(before.length,1)
  db.exec(await readFile(folder+'0035_lead_qualifications.sql','utf8'))
  assert.deepEqual(history(),before)
  assert.deepEqual(db.prepare('SELECT * FROM lead_qualifications').all(),[])
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('retained .17 reversal, independent confirmation, erasure under .17 and return',async t=>{
  const old = process.env.TROWEL_V017_DIST
  assert.ok(old)
  const dir = await mkdtemp('.qualification-reversal-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(old,dir,{recursive:true})
  const site = await requestFixture(t,dir+'/server/wrangler.json')
  const {capture,posts,send,read,discovery,rebind,database,view,page} = site
  const {stage,confirm,change} = checks(site)
  const {fields,save,report,path} = assessment(site)
  const available = async () => (await discovery()).some(tool=>tool.name==='trowel.lead.qualification')
  const switchTo = async (build,enabled) => {
    await cp(build,dir,{recursive:true})
    await rebind([])
    assert.equal(await available(),enabled)
    const db = await database()
    for(const number of ['0034','0035']){
      assert.equal(await db.prepare('SELECT state FROM _rer_deploy_migrations WHERE name LIKE ?')
        .bind('%'+number+'%sql').first('state'),'applied')
    }
  }
  assert.equal(await available(),false)
  const retained = await capture(), erased = await capture()
  assert.equal((await send(retained)).status,'uncertain')
  const attempt = await stage(retained)
  await switchTo('dist',true)
  assert.equal((await report(page.id)).releases[0].unknown,2)
  assert.equal(await save(await fields(retained),'ruled_out'),303)
  assert.equal(await save(await fields(erased),'qualified'),303)
  assert.equal((await read(retained)).attemptRef,attempt.attemptRef)
  await switchTo(old,false)
  assert.doesNotMatch(await view(path(retained)),/leads\/qualify/)
  assert.equal((await confirm(attempt)).confirmation,'received')
  assert.equal(await change('erase',{releaseId:page.id,id:erased.id}),303)
  assert.equal(await (await database()).prepare('SELECT COUNT(*) AS n FROM lead_qualifications').first('n'),1)
  await switchTo('dist',true)
  assert.deepEqual((await report(page.id)).releases,[{releaseId:page.id,total:2,qualified:0,ruledOut:1,unknown:1}])
  assert.equal((await read(retained)).confirmation,'received')
  assert.equal((await send(retained)).status,'delivered')
  assert.equal(await save(await fields(retained),'qualified'),303)
  assert.equal((await read(retained)).confirmation,'received')
  assert.equal(posts.length,1)
})
