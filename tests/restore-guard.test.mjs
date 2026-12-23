// What `rer import --input OLDER --journal NEWER` may restore, on archive files as rer writes them.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive } from '@runeditrun/rer/modules/portability/files'
import { erasureStatements } from '@runeditrun/rer/modules/portability/journal'
import { portabilityPolicy } from '../scripts/installer/portability.mjs'
import { guarded } from '../scripts/installer/restore.mjs'
import { commands as leads } from '../src/trowel/leads/index.ts'
import { newestAnswers } from '../src/trowel/leads/choices.ts'
import { store } from './store.mjs'

async function installation(t) {
  const db = store(), folder = await mkdtemp(join(tmpdir(),'trowel-restore-'))
  t.after(async()=>{db.close();await rm(folder,{recursive:true})})
  const service = await createPortability({db,policy:portabilityPolicy})
  const backup = async name => {
    const path = join(folder,name+'.rer')
    await exportArchive(service,path,[])
    return path
  }
  const restored = []
  const {import:restore} = guarded({import:async context=>{restored.push(context);return 'restored'}})
  return {db,folder,backup,restore,restored}
}

test('an older backup is refused once somebody was erased or asked to stop, and the newest is restored',async t=>{
  const {db,backup,restore,restored} = await installation(t)
  const older = await backup('older')
  const agentWrite = (effect,rest) => db.batch([effect,...rest])
  await leads['lead.record_stop']({db,agentWrite,actor:'owner',now:'2026-10-03T12:00:00.000Z',origin:'https://cafe.example.com'},
    {source:'mailing-list',stops:[{email:'left@example.invalid'}]})
  const newest = await backup('newest')
  await assert.rejects(restore({path:older,journal:newest}),error=>
    error.code==='restore_refused' && error.exitCode===4 && /Nothing was changed\. Restore the backup given with --journal/.test(error.message))
  assert.deepEqual(restored,[])
  for (const context of [{path:newest,journal:newest},{path:newest}]) assert.equal(await restore(context),'restored')
})

test('an older backup is refused once a visitor changed what they asked or took their number back',async t=>{
  const {db,backup,restore,restored} = await installation(t)
  db.sql.exec(`INSERT INTO tw_releases(id,slug,operation,action,previous,body) VALUES('one','repair','one','publish',NULL,'{}');
    INSERT INTO lead_forms(release_id,notice) VALUES('one','Notice');
    INSERT INTO lead_receipts(id,release_id,delivery_id,email,marketing,synthetic,captured_at) VALUES('ana','one','d','ana@example.invalid',0,0,'2026-10-03T12:00:00.000Z')`)
  const send = (delivery,question,telephone) => newestAnswers(db,{releaseId:'one',form:'open',first:'ana',id:'ana',delivery,question,telephone})
  const plain = await backup('plain')
  await send('e','Do you fit pumps?','030 901820')
  const added = await backup('added')
  // Nothing went, so the backup from before is as good as ever.
  assert.equal(await restore({path:plain,journal:added}),'restored')
  await send('f','Do you fit pumps?',null)
  const newest = await backup('newest')
  await assert.rejects(restore({path:added,journal:newest}),{code:'restore_refused'})
  assert.equal(await restore({path:newest,journal:newest}),'restored')
  assert.equal(restored.length,2)
})

test('backups the restore can tell apart by itself are left to it',async t=>{
  const {db,folder,backup,restore} = await installation(t), other = await installation(t)
  const older = await backup('older')
  // A deleted row is named in the journal, so the restore leaves out just that one.
  await db.batch(await erasureStatements(db,'move_leads',{id:'one'}))
  assert.equal(await restore({path:older,journal:await backup('deleted')}),'restored')
  // It also refuses another installation's journal and a damaged file, with its own reason.
  assert.equal(await restore({path:older,journal:await other.backup('elsewhere')}),'restored')
  const damaged = join(folder,'damaged.rer')
  await writeFile(damaged,(await readFile(older,'utf8')).slice(0,40))
  assert.equal(await restore({path:older,journal:damaged}),'restored')
})
