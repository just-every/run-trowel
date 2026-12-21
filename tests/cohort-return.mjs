// Supply the untouched build of 9d499e093bbb2a6d4103ef5817a96d33531d2765.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { autonomousPolicy } from './agent-signing.mjs'
import { checks, requestFixture } from './hosted-worker.mjs'
import { manager, no, yes } from './delegated-qualification.mjs'
import { both, name, split } from './split-fixture.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

test('retained .26 → .27 → .26 → .27 preserves missing links, corrections and audit',async t=>{
  const old = process.env.TROWEL_V026_DIST
  assert.ok(old)
  const dir = await mkdtemp('.cohort-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old,dir,{recursive:true})
  const site = await requestFixture(t,dir+'/server/wrangler.json')
  const {page,call,adopt,rebind,database,discovery,decisions} = site
  const {id,start,read,finish,other} = await split(site,2)
  const {prepare,submit} = manager(site)
  const capture = await start()
  const privateFit = await capture(page.id,{},{link:false})
  const linked = await capture()
  const erased = await capture(other.id)
  for (const item of [privateFit,linked,erased]) await submit(await prepare(item,yes))
  await wait(2100)
  await finish()
  const before = (await read()).report
  assert.equal(before.cohort,undefined)
  assert.equal(before.control.qualified,1)
  assert.equal(before.control.unavailable,1)
  const results = async () => (await call('experiment.results',{id},undefined,both)).report
  const baseline = await results()
  const swap = async build=>{
    await cp(build,dir,{recursive:true})
    await rebind([])
    const ledger = await (await database()).prepare('SELECT name,sha256,state FROM _rer_deploy_migrations ORDER BY rowid').all()
    assert.deepEqual(ledger.results,spec.migrations.map(({name,sha256})=>({name,sha256,state:'applied'})))
    const tool = (await discovery(both)).find(entry=>entry.name===name)
    assert.equal(!!tool.outputSchema.properties.report.anyOf[1].properties.cohort,build!==old)
    assert.deepEqual(await results(),baseline)
  }
  await swap('dist')
  const policy = autonomousPolicy()
  policy.reviewers = ['sponsor']
  policy.rules.push({id:'review',class:'sensitive',do:'review'})
  await adopt(policy)
  const {cohort,...outer} = (await read()).report
  assert.deepEqual(outer,before)
  assert.equal(cohort.control.qualified,1)
  assert.equal(cohort.control.unresolvedUnavailable,1)
  assert.equal(cohort.treatment.qualified,1)
  const reviewed = (await decisions()).find(entry=>entry.tool===name && entry.review?.state==='open')
  assert.ok(reviewed)
  await adopt(autonomousPolicy())
  await swap(old)
  assert.deepEqual((await read()).report,before)
  await submit(await prepare(linked,no))
  assert.equal(await checks(site).change('erase',{releaseId:other.id,id:erased.id}),303)
  const changed = (await read()).report
  assert.equal(changed.control.ruledOut,1)
  assert.equal(changed.treatment.unavailable,1)
  await swap('dist')
  const {cohort:returned,...current} = (await read()).report
  assert.deepEqual(current,changed)
  assert.equal(returned.control.qualified,0)
  assert.equal(returned.control.ruledOut,1)
  assert.equal(returned.control.unresolvedUnavailable,1)
  assert.equal(returned.treatment.unresolvedUnavailable,1)
  assert.equal(returned.treatment.qualified,0)
  assert.ok((await decisions()).some(entry=>entry.id===reviewed.id && entry.review?.state==='open'))
  assert.equal(site.posts.length,0)
})
