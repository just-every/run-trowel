import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { autonomousPolicy } from './agent-signing.mjs'
import { installation, installEditor, code, done } from './agent-installation.mjs'

test('a paired editor saves private copy before evidence and the owner reopens the exact version', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'editorial-'))
  t.after(() => rmSync(dir,{recursive:true}))
  const { adopt, tool, sql, get, cookie, send } = await installation(t, () => nativeCommands, join(dir,'installation.db'))
  await adopt(autonomousPolicy())
  const editor = installEditor(sql)
  const write = { ...editor, scope:'trowel:change:write' }
  const read = { ...editor, scope:'trowel:page:read' }
  const draft = { title:'How do I collect a parcel?', body:'Bring the collection slip.\nAsk at the front desk.', notes:'Check <hours> before sharing.' }
  const save = (key, changes={}, auth=write) => tool('change.save_draft',{draft,previous:null,...changes,idempotency_key:key},auth)
  const open = (draftId, auth=read) => tool('page.read_draft',{draftId},auth)
  const version = async () => done(await tool('workspace.version')).version
  const initial = await version()
  assert.equal((await save('denied',{},read)).status,403)
  assert.equal(code(await save('empty',{draft:{...draft, body:' '}})),'invalid_arguments')
  assert.equal(code(await save('unsupported',{draft:{...draft, impressions:10}})),'invalid_arguments')
  assert.equal(code(await save('unknown',{previous:'missing'})),'record_unavailable')
  await send('/agents/api/pause',{paused:true},{cookie})
  assert.equal(code(await save('paused')),'agents_paused')
  await send('/agents/api/pause',{paused:false},{cookie})
  assert.equal(await version(),initial)

  const receipt = await save('first')
  const saved = done(receipt)
  const decision = receipt._meta['com.runeditrun/decision']
  const after = await version()
  assert.notEqual(after,initial)
  sql.close()
  sql.open()
  assert.deepEqual(done(await save('first')),saved)
  assert.deepEqual(done(await save('duplicate')),saved)
  assert.equal(await version(),after)
  const revised = { ...draft, body:'Take your collection slip to the front desk.' }
  assert.equal(code(await save('first',{draft:revised})),'idempotency_conflict')
  assert.equal((await open(saved.id,write)).status,403)
  assert.equal(code(await open('missing')),'record_unavailable')
  assert.deepEqual(done(await open(saved.id)).draft,draft)
  const next = done(await save('update',{draft:revised,previous:saved.id}))
  assert.equal(code(await save('stale',{previous:saved.id})),'revision_conflict')
  assert.deepEqual(done(await open(saved.id)),{...saved,draft,next:next.id})
  assert.deepEqual(done(await open(next.id)),{...next,draft:revised,next:null})
  assert.equal(next.previous,saved.id)

  assert.equal((await get(saved.path)).status,303)
  const home = await (await get('/app',{cookie})).text()
  assert.ok(home.includes('href="/app/drafts"'))
  const list = await (await get('/app/drafts',{cookie})).text()
  assert.ok(list.includes(saved.path) && list.includes(revised.body))
  const page = await get(saved.path,{cookie})
  assert.equal(page.status,200)
  assert.match(page.headers.get('cache-control'),/no-store/)
  assert.match(page.headers.get('x-robots-tag'),/noindex/)
  const html = await page.text()
  assert.ok(html.includes(draft.body) && html.includes(next.path))
  assert.ok(!html.includes(draft.notes) && html.includes('&lt;hours&gt;'))
  assert.equal((await get('/app/preview/'+saved.id,{cookie})).status,404)
  assert.equal((await get('/p/'+saved.id)).status,404)
  assert.equal(code(await tool('release.prepare',{revisionId:saved.id,idempotency_key:'prepare'})),'record_unavailable')
  assert.equal(code(await tool('release.publish',{revisionId:saved.id,expected:null,operation:'publish',idempotency_key:'publish'})),'record_unavailable')
  const state = done(await tool('workspace.read'))
  assert.deepEqual(state.observations,[])
  assert.deepEqual(state.revisions,[])
  assert.deepEqual(state.history,[])
  assert.equal(state.totals,null)
  const audit = sql.prepare('SELECT row FROM agent_door_audit').all().map(({row})=>JSON.parse(row))
  assert.ok(audit.some(row=>row.id===decision.id && row.outcome==='done' && row.agent.id===editor.act.sub))
  assert.ok(audit.some(row=>row.replay_of===decision.id && row.outcome==='replayed'))
  assert.ok(!audit.some(row=>row.tool==='trowel.search.snapshot_import'))

  sql.prepare("UPDATE oa_operators SET role='member' WHERE id='editor'").run()
  assert.equal(code(await open(saved.id)),'forbidden')
  assert.equal(code(await save('first')),'forbidden')
  sql.exec('UPDATE bs_settings SET stopped=1')
  assert.equal((await open(saved.id,{scope:read.scope})).status,401)
  assert.equal((await save('stop',{}, {scope:write.scope})).status,401)
})
