import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'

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
