// Supply the untouched dist built at 05012932 before building this checkout.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { autonomousPolicy } from './agent-signing.mjs'
import { checks, requestFixture } from './hosted-worker.mjs'

// The hosted fixture starts with all migrations. Check the upgrade itself
// separately on the prior schema, including data awaiting reconciliation.
test('0034 preserves a populated 0033 installation and starts with no delegated checks', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const folder = 'migrations/core/'
  for (const file of (await readdir(folder)).filter(f=>f.endsWith('.sql') && f<'0034').sort()) {
    db.exec(await readFile(folder+file,'utf8'))
  }
  db.exec(`INSERT INTO lead_forms VALUES ('past','Optional sharing',NULL);
    INSERT INTO lead_destinations VALUES ('past','request-v1','https://prior.example.invalid/inbox',30,1);
    INSERT INTO lead_receipts VALUES ('receipt','past','request-v1','processor','buyer@example.invalid',0,0,'2026-12-20',NULL,NULL);
    INSERT INTO lead_attempts(release_id,lead_id,event_key,actor,started_at,expires_at,outcome)
      VALUES ('past','receipt','original','fixture','2026-12-20',0,'uncertain');`)
  const records = () => db.prepare('SELECT * FROM lead_receipts JOIN lead_attempts ON lead_id=lead_receipts.id').all()
  const before = records()
  assert.equal(before.length,1)
  db.exec(await readFile(folder+'0034_lead_checks.sql','utf8'))
  assert.deepEqual(records(),before)
  assert.deepEqual(db.prepare('SELECT * FROM lead_checks').all(),[])
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('owner-only Worker, delegation, retained-data reversal and return', async t => {
  const old = process.env.TROWEL_V016_DIST
  assert.ok(old)
  const dir = await mkdtemp('.confirm-reversal-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(old,dir,{recursive:true})
  const site = await requestFixture(t,dir+'/server/wrangler.json')
  const {send,read,capture,view,rebind,posts,commits,discovery,database,form,decide} = site
  const {call,adopt,post,request,origin,cookie} = site
  const {stage,confirm,change} = checks(site)
  const available = async () => (await discovery()).some(tool=>tool.name==='trowel.lead.confirm')
  assert.equal(await available(),false)
  const item = await capture()
  await send(item)
  const lost = await send(item)
  assert.equal(lost.status,'uncertain')
  assert.doesNotMatch(await view(lost.ownerPath),/leads\/delegate/)
  assert.equal(posts.length,1)
  await cp('dist',dir,{recursive:true})
  await rebind([])
  assert.equal(await available(),true)
  const args = await stage(item)
  assert.equal((await confirm(args)).status,'delivered')
  const pending = await capture()
  await send(pending)
  const waiting = await stage(pending)
  const fields = await form(pending)
  const held = autonomousPolicy()
  held.rules.push({id:'record',class:'sensitive',do:'approval',approver:['sponsor'],wait:'PT1H'})
  await adopt(held)
  const scope = 'trowel:lead:confirm'
  const path = '/agents/api/approvals/'+await call('lead.confirm',waiting,'approval_required',{scope})
  const inspect = async () => (await (await request(origin+path,{headers:{cookie}})).json()).approval
  const {revision,summary_sha256} = await inspect()
  assert.equal((await post(path+'/reject',{revision,summary_sha256},{cookie})).status,200)
  assert.equal((await inspect()).state,'rejected')
  await adopt(autonomousPolicy())
  await (await database()).prepare("UPDATE lead_destinations SET enabled=0 WHERE id='request-v1'").run()
  assert.equal((await confirm(waiting)).status,'held')
  assert.equal(await change('withdraw',{...fields,reference:waiting.attemptRef}),303)
  const drained = async () => {
    const db = await database()
    assert.equal(await db.prepare(`SELECT COUNT(*) AS n FROM lead_checks c WHERE NOT EXISTS
      (SELECT 1 FROM lead_attempts WHERE event_key='confirm:'||c.attempt)`).first('n'),0)
    assert.equal(await db.prepare("SELECT state FROM _rer_deploy_migrations WHERE name LIKE '%0034_lead_checks.sql'").first('state'),'applied')
    assert.equal((await inspect()).state,'rejected')
  }
  await drained()
  await cp(old,dir,{recursive:true})
  const restore = await rebind(['TROWEL_REQUEST_RECEIVER'])
  assert.equal(await available(),false)
  await drained()
  assert.equal((await read(item)).confirmation,'received')
  assert.equal((await read(pending)).status,'uncertain')
  assert.equal((await send(pending)).status,'receiver_unavailable')
  await cp('dist',dir,{recursive:true})
  await restore()
  await (await database()).prepare("UPDATE lead_destinations SET enabled=1 WHERE id='request-v1'").run()
  assert.equal((await send(item)).status,'delivered')
  assert.equal((await send(pending)).status,'uncertain')
  await drained()
  assert.equal((await read(pending)).attemptRef,undefined)
  assert.equal((await confirm(waiting)).status,'held')
  assert.equal(await decide(await form(pending),'received'),303)
  assert.equal((await confirm(waiting)).status,'held')
  assert.equal(posts.length,2)
  assert.equal(commits.size,2)
  t.diagnostic('baseline 1 POST with fresh key held, second receipt 1 POST. No additional POST across reversal and return')
})
