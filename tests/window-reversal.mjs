// Supply the untouched dist built at e9ff7129 before building this checkout.
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { assessment, checks } from './hosted-worker.mjs'
import { hour, iso, pending, stored, timedSite, windowSettings } from './check-window.mjs'

test('0036 adds no new time or decisions to populated 0035 storage',async t=>{
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const folder = 'migrations/core/'
  for(const name of (await readdir(folder)).filter(name=>name.endsWith('.sql') && name<'0036').sort()){
    db.exec(await readFile(folder+name,'utf8'))
  }
  db.exec(`INSERT INTO lead_forms VALUES ('prior','Local',NULL);
    INSERT INTO lead_destinations VALUES ('prior','request-v1','https://receiver.example.invalid/request',1,1);
    INSERT INTO lead_receipts VALUES ('lead','prior','request-v1','processor','buyer@example.invalid',0,0,'2026-12-20',NULL,NULL);
    INSERT INTO lead_attempts(release_id,lead_id,event_key,actor,started_at,expires_at,outcome)
      VALUES ('prior','lead','send','fixture','2026-12-20',0,'uncertain');
    INSERT INTO lead_checks VALUES (1,1,'prior-check','owner','2026-12-20',1,'received');
    INSERT INTO lead_qualifications VALUES ('lead',1,'fit-v1','qualified',1);`)
  const records = () => ['lead_receipts','lead_attempts','lead_checks','lead_qualifications']
    .map(name=>db.prepare('SELECT * FROM '+name).all())
  const before = records()
  db.exec(await readFile(folder+'0036_lead_check_windows.sql','utf8'))
  assert.deepEqual(records(),before)
  for (const name of ['lead_check_windows','lead_check_generations']) {
    assert.deepEqual(db.prepare('SELECT * FROM '+name).all(),[])
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('retained .17 checks, .18 reversal and return preserve deadlines, withdrawals, qualification and ledgers',async t=>{
  const old = process.env.TROWEL_V017_DIST
  assert.ok(old)
  const {site,start,at} = await timedSite(t,old)
  const {page,read,view,database,posts,send} = site
  const {confirm,change} = checks(site)
  const {fields,save,report,path} = assessment(site)
  const settings = windowSettings(site)
  const ledger = async () => {
    const db = await database()
    for (const number of ['0034','0035','0036']) {
      assert.equal(await db.prepare('SELECT state FROM _rer_deploy_migrations WHERE name LIKE ?')
        .bind('%'+number+'%sql').first('state'),'applied')
    }
  }
  const early = await pending(site), exact = await pending(site), short = await pending(site)
  const previous = await stored(site,exact.args)
  assert.equal(previous.expires_at,start+hour)
  assert.equal((await read(exact.item)).confirmBefore,undefined)
  // Historical check with only ten seconds of its disclosed 30 days left.
  await (await database()).prepare('UPDATE lead_receipts SET captured_at=? WHERE id=?')
    .bind(iso(start-30*24*hour+10000),short.item.id).run()
  await at(1,'dist')
  await ledger()
  await settings.save(4)
  assert.deepEqual(await stored(site,exact.args),previous)
  assert.equal((await read(short.item)).confirmBefore,iso(start+10000))
  assert.ok((await view(path(short.item))).includes('before '+iso(start+10000)))
  assert.equal((await read(exact.item)).confirmBefore,iso(start+hour))
  assert.equal(await change('delegate',{...exact.form,outcome:'received'}),409)
  const live = await pending(site), withdrawn = await pending(site)
  const longCheck = await stored(site,live.args)
  assert.equal(longCheck.expires_at,start+1+4*hour)
  assert.equal(await save(await fields(live.item),'qualified'),303)
  await at(hour-1)
  assert.equal((await confirm(early.args)).status,'delivered')
  await at(hour)
  assert.equal((await confirm(exact.args)).status,'held')
  assert.equal((await confirm(short.args)).status,'held')
  await settings.save(1)
  await at(hour+1,old)
  await ledger()
  assert.doesNotMatch(await view(path(live.item)),/leads\/(window|qualify)/)
  // .17 still honours a longer stored expiry. Changing the default cannot
  // drain it. Operators must account for these rows before reversing.
  assert.equal((await read(live.item)).attemptRef,live.args.attemptRef)
  assert.equal((await read(exact.item)).attemptRef,undefined)
  assert.equal(await change('withdraw',{...await site.form(withdrawn.item),reference:withdrawn.args.attemptRef}),303)
  assert.equal((await confirm(withdrawn.args)).status,'held')
  assert.equal((await send(withdrawn.item)).status,'uncertain')
  const legacy = await pending(site)
  assert.equal((await stored(site,legacy.args)).expires_at,start+2*hour+1)
  await at(hour+2,'dist')
  await ledger()
  assert.equal((await settings.fields()).hours,'1')
  assert.deepEqual(await stored(site,live.args),longCheck)
  assert.equal((await read(live.item)).confirmBefore,iso(longCheck.expires_at))
  assert.equal((await confirm(live.args)).status,'delivered')
  assert.equal((await read(legacy.item)).confirmBefore,iso(start+2*hour+1))
  assert.equal((await confirm(exact.args)).status,'held')
  assert.equal((await confirm(withdrawn.args)).status,'held')
  assert.equal(await change('delegate',{...withdrawn.form,outcome:'received'}),409)
  assert.equal((await read(withdrawn.item)).attemptRef,undefined)
  assert.deepEqual((await report(page.id)).releases,[{releaseId:page.id,total:6,qualified:1,ruledOut:0,unknown:5}])
  assert.equal(posts.length,6)
})
