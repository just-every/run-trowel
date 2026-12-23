// Build first. Supply TROWEL_V021_DIST for the retained-installation reversal.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { createObservationCommands, googleOrganic } from '../src/trowel/observations/index.ts'
import { answered } from './agent-answer.mjs'
import { autonomousPolicy } from './agent-signing.mjs'
import { store } from './store.mjs'
import { worker } from './hosted-worker.mjs'

const site = 'orchard'
const reader = {scope:'trowel:search:read'}
const evidence = {site,view:'evidence',limit:100}
const history = {site,view:'runs',limit:100}
const name = 'search.observations'

test('paired reader follows recorded runs independently on retained D1', async t => {
  const old = process.env.TROWEL_V021_DIST
  const dir = await mkdtemp('.runs-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  if (old) await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old ?? 'dist',dir,{recursive:true})
  const {database,rebind,call,connect,discovery,adopt} = await worker(t,undefined,undefined,
    {wrangler:dir+'/server/wrangler.json',fixturePreparation:true})
  const read = (args, refusal) => call(name,args,refusal,reader)
  const views = async () => (await discovery(reader)).find(tool=>tool.name==='trowel.'+name).inputSchema.properties.view.enum
  const switchBuild = async build => {
    await cp(build,dir,{recursive:true})
    await rebind([])
  }

  // Collect on migrated SQLite, then load the original rows into disposable D1.
  let calls = 0
  const query = 'pear trees'
  const connection = googleOrganic({
    site, property:'sc-domain:orchard.example', source:'orchard report',
    accessToken:async ()=>'synthetic-placeholder',
    fetch:async () => {
      calls++
      if (calls===1) return new Response(null,{status:429})
      if (calls<=101) return Response.json({})
      return Response.json({rows:[query,'apple trees'].map(key=>({
        keys:[key],clicks:1,impressions:10,position:2,ctr:0.1,
      }))})
    },
  })
  const commands = createObservationCommands(async ()=>connection)
  const db = store()
  t.after(()=>db.close())
  const load = async () => {
    const target = await database()
    for (const table of ['tw_search_runs','tw_search_evidence']) {
      const rows = db.sql.prepare('SELECT * FROM '+table).all()
      if (!rows.length) continue
      const fields = Object.keys(rows[0])
      const values = fields.map(field=>"json_extract(value,'$."+field+"')")
      await target.prepare('INSERT INTO '+table+' ('+fields.join()+') SELECT '+values.join()+
        ' FROM json_each(?) WHERE true ON CONFLICT(id) DO NOTHING').bind(JSON.stringify(rows)).run()
    }
  }
  const ctx = {db,actor:'collector',now:'2026-11-02T00:00:00.000Z'}
  const collect = (operation, scope) => commands['search.sync'](ctx,{site,connection:'orchard',kind:'organic',
    start:'2026-11-01',end:'2026-11-01',operation,scope,dimensions:['query']})
  const quota = await collect('first',{query:'winter pears'})
  assert.equal(quota.coverage.state,'quota')
  ctx.now = '2026-11-03T00:00:00.000Z'
  for (let i=0;i<100;i++) assert.equal((await collect('empty-'+i)).coverage.state,'empty')
  await load()
  const saved = []
  let after
  do {
    const page = await commands['search.export']({db:await database()},{site,section:'runs',after})
    saved.push(...page.records.map(row=>row.id))
    after = page.next
  } while (after)
  assert.equal(saved.length,101)
  assert.ok(saved.includes(quota.id))
  const preview = await read(evidence)
  assert.equal(preview.next,null)
  assert.deepEqual(preview.evidence,[])
  assert.equal(preview.runs.length,100)
  assert.ok(preview.runs.every(run=>run.coverage.state==='empty'))
  assert.deepEqual((await read({...evidence,id:quota.id})).runs,[])
  await read({...evidence,after:quota.id},'record_unavailable')
  if (old) {
    assert.ok(!(await views()).includes('runs'))
    await read(history,'invalid_arguments')
    t.diagnostic('.21 shows 100 empty runs and null evidence next. Export contains 101 including quota.')
    await switchBuild('dist')
  }
  assert.ok((await views()).includes('runs'))
  assert.deepEqual(await read(evidence),preview)
  const first = await read(history)
  assert.equal(first.format,'trowel-runs-1')
  assert.deepEqual(first.runs,preview.runs)
  assert.equal(first.next.length,80)
  const more = {...history,after:first.next}
  const last = await read(more)
  assert.deepEqual(last,{format:first.format,site,runs:[quota],next:null})
  assert.deepEqual([...first.runs,...last.runs].map(run=>run.id),[...saved.filter(id=>id!==quota.id).reverse(),quota.id])
  for (const change of [{site:'elsewhere'},{provider:'google'},{after:quota.id},{after:first.next.slice(1)},
      {limit:101},{limit:0},{start:'2026-11-01'}]) {
    await read({...more,...change},'invalid_arguments')
  }
  await read({...evidence,after:first.next},'record_unavailable')
  assert.deepEqual(await read({...history,site:'elsewhere'}),{format:first.format,site:'elsewhere',runs:[],next:null})
  assert.equal((await read({site,view:'runs'})).runs.length,50)
  assert.deepEqual((await read({...history,query:'winter pears'})).runs,[quota])
  assert.equal(calls,101)

  // A later sync can share evidence with another run. The earlier boundary still works.
  ctx.now = '2026-11-04T00:00:00.000Z'
  const partial = await collect('partial')
  const repeat = await collect('repeat')
  assert.equal(partial.coverage.state,'partial')
  assert.deepEqual(partial.evidence,repeat.evidence)
  assert.equal(partial.evidence.length,2)
  await load()
  assert.deepEqual(await read(more),last)
  const mixed = await read(history)
  const tail = await read({...history,after:mixed.next})
  assert.equal(tail.next,null)
  assert.deepEqual([...mixed.runs,...tail.runs].map(run=>run.id),
    [...[partial.id,repeat.id].sort().reverse(),...first.runs.map(run=>run.id),quota.id])
  const filter = {...history,query,provider:'google',kind:'organic',property:connection.property,limit:1}
  const one = await read(filter)
  const two = await read({...filter,after:one.next})
  assert.equal(two.next,null)
  assert.deepEqual([one.runs[0].id,two.runs[0].id],[partial.id,repeat.id].sort().reverse())
  assert.deepEqual((await read({...history,id:partial.evidence[0]})).runs,[...one.runs,...two.runs])
  const row = await read({...evidence,limit:1})
  const nextRow = await read({...evidence,limit:1,after:row.next})
  assert.equal(nextRow.next,null)
  assert.deepEqual(nextRow.runs,row.runs)
  assert.deepEqual([row.next,nextRow.evidence[0].id],partial.evidence.slice().sort().reverse())
  await read({...history,after:row.next},'invalid_arguments')
  assert.doesNotMatch(JSON.stringify([first,last,one,two]),/synthetic-placeholder|dimensionFilterGroups/)
  if (old) {
    await switchBuild(old)
    assert.ok(!(await views()).includes('runs'))
    await read(more,'invalid_arguments')
    assert.deepEqual(await read({...evidence,limit:1}),row)
    await switchBuild('dist')
    assert.ok((await views()).includes('runs'))
    assert.deepEqual(await read(more),last)
    assert.deepEqual(await read(filter),one)
    t.diagnostic('Retained .21 → candidate → .21 → candidate. Tied timestamps, shared evidence and quota preserved.')
  }
  await call(name,more,403,{scope:'trowel:workspace:read'})
  const target = await database()
  const editor = {email:'editor@example.invalid',sub:'editor-subject',act:{sub:'editor-agent',name:'Editor agent'}}
  await target.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('editor',?,'Editor','admin','active',1)`).bind(editor.email).run()
  await target.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES(?,'editor',1,'active',?,'admin')`).bind(editor.email,editor.sub).run()
  const rpc = await connect({...reader,...editor})
  const resume = async () => (await (await rpc('tools/call',{name:'trowel.'+name,arguments:more})).json()).result
  assert.deepEqual(answered(await resume()),last)
  await target.prepare("UPDATE oa_operators SET role='member' WHERE id='editor'").run()
  const denied = await resume()
  assert.equal(denied._meta['com.runeditrun/error'].code,'forbidden')
  assert.ok(!JSON.stringify(denied).includes(quota.id))

  const restricted = autonomousPolicy()
  restricted.rules = [{id:'default',class:'*',do:'blocked'},{id:'small',class:'sensitive',do:'autonomous',max:1}]
  await adopt(restricted)
  await read(more,'policy_blocked')
  assert.deepEqual(await read({...more,limit:1}),last)
  await adopt(autonomousPolicy(),{paused:true})
  await read(more,'agents_paused')
  await adopt(autonomousPolicy())
  await target.prepare('UPDATE bs_settings SET stopped=1').run()
  await read(more,401)
  await target.prepare('UPDATE bs_settings SET stopped=0').run()
  assert.deepEqual(await read(more),last)
  await adopt(autonomousPolicy(),{revoked:{agents:[],consents:['trial']}})
  await read(more,401)
  const audit = await target.prepare('SELECT row,evidence FROM agent_door_audit').all()
  assert.ok(audit.results.length)
  const log = JSON.stringify(audit.results)
  for (const value of [first.next,quota.id,query,'winter pears','synthetic-placeholder']) assert.ok(!log.includes(value))
  assert.equal(calls,103)
})
