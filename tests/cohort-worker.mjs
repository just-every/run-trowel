import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { autonomousPolicy, seconds } from './agent-signing.mjs'
import { checks, requestFixture } from './hosted-worker.mjs'
import { clear, manager, no, yes } from './delegated-qualification.mjs'
import { both, name, split } from './split-fixture.mjs'

test('one fit per mature window, with a fixed cutoff and current private evidence',async t=>{
  const site = await requestFixture(t)
  const {call,page} = site
  const {id,start,read,finish,other} = await split(site,4)
  const {prepare,submit} = manager(site)
  const decide = async (item,decision) => submit(await prepare(item,decision))
  const capture = await start()
  const a = await capture(), repeat = await a.repeat()
  const b = await capture(other.id)
  const refused = await capture(page.id,{'Sec-GPC':'1'})
  // The live pages name the split and every release it shows, so no inquiry is missed.
  const day = n => new Date(Date.now()+n*86400000).toISOString().slice(0,10)
  const {items:[shown]} = await call('workspace.read',{view:'pages',start:day(-1),end:day(1)})
  assert.deepEqual([shown.splits.map(item=>item.id),shown.counts.leads],[[id],3])
  assert.deepEqual(shown.releases.map(item=>[item.releaseId,item.counts.leads]),[[page.id,2],[other.id,1]])
  const before = await read()
  assert.equal(before.report.cohort.cutoff,before.asOf)
  assert.equal(before.report.control.total,2)
  assert.equal(before.report.cohort.control.qualifiedRate,null)
  assert.equal(before.report.cohort.control.matureAssignments,0)
  assert.equal(before.report.unattributedInquiries,1)
  await decide(a,yes)
  await decide(repeat,yes)
  await decide(refused,yes)
  await wait(4100)
  const results = async () => (await call('experiment.results',{id},undefined,both)).report
  async function compare() {
    const {report} = await read()
    const native = await results()
    assert.equal(report.cohort.assignmentWindowSeconds,4)
    for (const arm of ['control','treatment']) {
      const row = report.cohort[arm]
      for (const key of ['releaseId','revisionId','matureAssignments','matureConverted','matureExposed']) {
        assert.equal(row[key],native[arm][key])
      }
      assert.equal(row.immatureAssignments+row.matureAssignments,native[arm].assignments)
      assert.equal(row.qualified+row.ruledOut+row.unresolved,row.matureConverted)
      assert.equal(row.noSubmission+row.matureConverted,row.matureAssignments)
      assert.equal(row.qualifiedRate,row.qualified/row.matureAssignments)
      assert.ok(row.unresolvedUnavailable<=row.unresolved)
    }
    assert.equal(report.unattributedInquiries,1)
    return report
  }
  const mature = await compare()
  assert.equal(mature.control.qualified,2)
  assert.equal(mature.cohort.control.qualified,1)
  assert.equal(mature.cohort.control.matureConverted,1)
  assert.equal(mature.cohort.treatment.unresolved,1)
  assert.ok(mature.cohort.control.noSubmission+mature.cohort.treatment.noSubmission>=1)
  const short = await capture()
  await finish()
  const frozen = await results()
  await decide(short,yes)
  await decide(b,yes)
  await wait(4100)
  const closed = await compare()
  assert.equal(closed.cohort.cutoff,closed.finishedAt)
  assert.equal(closed.control.qualified,3)
  assert.equal(closed.cohort.control.qualified,1)
  assert.ok(closed.cohort.control.immatureAssignments>=1)
  assert.equal(closed.cohort.treatment.qualified,1)
  t.diagnostic('Control submissions qualified 3, mature assignments qualified 1 of '+closed.cohort.control.matureAssignments)
  await decide(a,no)
  assert.equal((await compare()).cohort.control.qualified,1)
  await decide(repeat,clear)
  assert.equal((await compare()).cohort.control.unresolved,1)
  await decide(repeat,no)
  assert.equal((await compare()).cohort.control.ruledOut,1)
  await decide(a,yes)
  assert.equal(await checks(site).change('erase',{id:a.id,releaseId:a.releaseId}),303)
  await b.withdraw()
  const lost = await compare()
  for (const arm of ['control','treatment']) {
    assert.equal(lost.cohort[arm].qualified,0)
    assert.equal(lost.cohort[arm].unresolvedUnavailable,1)
    assert.equal(lost.cohort[arm].unresolved,1)
  }
  assert.deepEqual(await results(),frozen)
  assert.equal(site.posts.length,0)
})

test('sensitive cohort discovery, reviewed reads, local Pause, wrong site and retirement',async t=>{
  const site = await requestFixture(t)
  const {discovery,call,adopt,post,cookie,decisions,rebind} = site
  const {id,start,read} = await split(site)
  await start()
  const tool = (await discovery(both)).find(entry=>entry.name===name)
  assert.match(tool.description,/report.cohort/)
  assert.ok(tool.outputSchema.properties.report.anyOf[1].properties.cohort)
  const policy = autonomousPolicy()
  policy.reviewers = ['sponsor']
  policy.rules.push({id:'quality',class:'sensitive',do:'review'})
  await adopt(policy)
  const auth = {...both,jti:randomUUID(),exp:seconds()+240}
  await call('experiment.qualification',{id},401,{...both,aud:'https://wrong.invalid/mcp'})
  assert.ok((await call('experiment.qualification',{id},undefined,auth)).report.cohort)
  await site.retire(auth)
  await rebind([])
  await call('experiment.qualification',{id},401,auth)
  assert.ok((await decisions()).some(row=>row.tool===name && row.review?.state==='open'))
  const pause = paused => post('/agents/api/pause',{paused},{cookie})
  assert.equal((await pause(true)).status,200)
  await call('experiment.qualification',{id},'agents_paused',both)
  assert.equal((await pause(false)).status,200)
  assert.ok((await read()).report.cohort)
})
