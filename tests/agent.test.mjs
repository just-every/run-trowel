import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { installation, installEditor, origin, agentSurface, code, done } from './agent-installation.mjs'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { publicPage } from '../src/trowel/public.ts'

const observation = {
  query: 'trial', url: 'https://site.test/trial', source: 'Search Console',
  capturedAt: '2026-01-03T00:00:00Z', start: '2026-01-01', end: '2026-01-02',
  impressions: 10, clicks: 1, coverage: 'One page',
}
const proposal = {
  observationId: 'observation', slug: 'trial', previous: null, rationale: 'Answer the trial query.',
  brief: { audience: 'Buyers', channel: 'search', offer: 'Trials are available', goal: 'Trial request', cta: 'Send request', href: 'lead',
    fact: { assertion: 'Trials are available', source: observation.url, capturedAt: observation.capturedAt } },
  copy: { title: 'Trial?', heading: 'Trial?', description: 'Trials are available', answer: 'Trials are available', indexed: true },
}

const siteRead = {
  companySite: 'https://coffee.example.org/wholesale/',
  question: 'Can my café request a sample?',
  fact: {
    source: 'https://coffee.example.org/wholesale/samples',
    capturedAt: '2026-01-03T11:30:00.000Z',
    assertion: 'Wholesale customers can request a sample of either seasonal espresso blend.',
  },
}

test('a scoped editor can draft and preview a company page without importing search data', async t => {
  const { adopt, tool, sql, env } = await installation(t, () => nativeCommands)
  await adopt(autonomousPolicy())
  const editor = installEditor(sql)
  const write = { ...editor, scope: 'trowel:change:write' }
  const read = { ...editor, scope: 'trowel:page:read' }
  const workspace = async () => done(await tool('workspace.read', {}, {scope:'trowel:workspace:read'}))
  const observe = (args, key, auth = write) => tool('change.observe_site', {...args, idempotency_key:key}, auth)
  assert.equal((await workspace()).observations.length, 0)
  assert.equal((await observe(siteRead, 'no-write', read)).status, 403)
  assert.equal((await tool('search.snapshot_import', {...observation,idempotency_key:'import'}, write)).status, 403)
  assert.equal(code(await tool('change.propose', {...proposal,idempotency_key:'missing'}, write)), 'record_unavailable')
  for (const [i, extra] of [
    {source:'https://coffee.example.org.evil.example.com/wholesale/samples'},
    {source:'https://coffee.example.org/wholesale-other/'},
    {source:'https://coffee.example.org/wholesale/%2e%2e/private'},
    {source:'https://user@coffee.example.org/wholesale/samples'},
    {source:'https://coffee.example.org/wholesale/samples?token=private'},
    {capturedAt:'2999-01-01T00:00:00Z'}, {capturedAt:null}, {impressions:1}, {provider:'search'},
  ].entries()) {
    const result = await observe({...siteRead, fact:{...siteRead.fact,...extra}}, 'invalid-'+i)
    assert.ok(['invalid_arguments','forbidden'].includes(code(result)), JSON.stringify(result))
  }
  assert.equal((await workspace()).observations.length, 0)
  const receipt = await observe(siteRead, 'read')
  const record = done(receipt)
  const decision = receipt._meta['com.runeditrun/decision']
  assert.equal(decision.disposition, 'autonomous')
  assert.deepEqual(done(await observe(siteRead, 'read')), record)
  assert.deepEqual(done(await observe(siteRead, 'same-read')), record)
  assert.equal(code(await observe({...siteRead, question:'Another question?'}, 'read')), 'idempotency_conflict')
  assert.equal(record.impressions, null)
  assert.equal(record.clicks, null)
  assert.ok(record.coverage)
  assert.equal(record.url, siteRead.fact.source)
  assert.equal(record.capturedAt, siteRead.fact.capturedAt)
  assert.equal(done(await tool('search.observations', {}, {scope:'trowel:search:read'})).items.length, 0)
  assert.deepEqual(done(await tool('search.observations', {id:record.id})).items, [])
  const {fact, question} = siteRead
  const brief = {...proposal.brief, fact, audience:'Café owners', channel:'Company website', goal:'Sample request', offer:fact.assertion}
  const args = {observationId:record.id, previous:null, slug:'samples', rationale:'Make the sample policy easy to find.',
    brief, copy:{title:question, heading:question, answer:fact.assertion, description:fact.assertion, indexed:false},
    idempotency_key:'propose'}
  const wrong = {...brief, fact:{...fact, source:'https://outside.example.org/'}}
  assert.equal(code(await tool('change.propose', {...args,brief:wrong,idempotency_key:'wrong'},write)), 'invalid_arguments')
  const {revision} = done(await tool('change.propose', args, write))
  assert.equal(done(await tool('change.propose', args, write)).revision.id, revision.id)
  const preview = done(await tool('page.preview', {revisionId:revision.id}, read))
  assert.deepEqual(preview.revision.observation, record)
  assert.deepEqual(preview.revision.brief.fact, fact)
  const state = await workspace()
  assert.equal(state.observations.length, 1)
  assert.equal(state.revisions.length, 1)
  assert.deepEqual(state.history, [])
  assert.equal((await publicPage({origin,db:env.DB,actor:'visitor',now:new Date().toISOString()}, new Request(preview.url))).status, 404)
  const audit = sql.prepare("SELECT row FROM agent_door_audit WHERE json_extract(row,'$.tool')='trowel.change.observe_site'").all()
  const rows = audit.map(({row}) => JSON.parse(row))
  assert.ok(rows.some(row => row.id === decision.id && row.outcome === 'done' && row.agent.id === editor.act.sub))
  assert.ok(rows.some(row => row.outcome === 'replayed' && row.replay_of === decision.id))
})

test('signed Business access carries an observation through a guarded, replay-safe public release', async t => {
  const state = await installation(t, () => nativeCommands)
  const oldFetch=globalThis.fetch
  t.after(()=>{globalThis.fetch=oldFetch})
  const ctx={origin, actor:'visitor', now:new Date().toISOString(), db:state.env.DB}
  globalThis.fetch=(url,init)=>publicPage(ctx,new Request(url,init))
  const { send, adopt, tool, call, cookie, sql, commands } = state

  assert.equal(await send('/app', undefined, { cookie }), null)
  assert.equal((await send('/mcp', {}, { cookie })).status, 401)
  assert.equal((await tool('workspace.read')).status, 401)
  await adopt(autonomousPolicy())
  assert.equal((await tool('workspace.read', {}, { sub: 'unmapped' })).status, 401)
  assert.equal((await tool('workspace.read', {}, { scope: '' })).status, 403)
  assert.equal(code(await tool('unknown.write')), 'tool_not_found')

  const witness = { tool: 'trowel.workspace.version', args: {} }
  const from=($from,pointer='/id')=>({$from,pointer})
  const revision={revisionId:from('change.propose','/revision/id')}
  const release={releaseId:from('release.publish')}
  // Conformance has no downstream goal receiver. Explicitly measure native
  // clicks here. Signed trials have their own connected test installation.
  const variant = {
    ...proposal, observationId:from('search.snapshot_import'), slug:'signup',
    brief:{...proposal.brief, goal:'Learn more', cta:'Learn more', href:'https://site.test/signup'},
  }
  const control = from('control.publish'), treatment = from('treatment.publish')
  const split = { id:control, expected:treatment }
  const journey = [
    ['workspace.version', {}, ['standard']],
    ['workspace.read', {}, ['sensitive']],
    ['change.save_draft', {draft:{title:'Trial options',body:'Could we explain how to ask for a trial?'},previous:null}, ['standard', 'sensitive']],
    ['page.read_draft', {draftId:from('change.save_draft')}, ['sensitive']],
    ['change.observe_site', siteRead, ['standard', 'sensitive']],
    ['search.snapshot_import', observation, ['standard', 'sensitive']],
    ['search.observations', {}, ['sensitive']],
    ['change.propose', {...proposal,observationId:from('search.snapshot_import')}, ['standard', 'sensitive']],
    ['page.preview', revision, ['sensitive']],
    ['release.prepare', revision, ['standard', 'sensitive']],
    ['release.publish', { ...revision, expected:from('release.prepare','/expected'), operation:revision.revisionId }, ['live', 'external']],
    ['release.verify', release, ['standard', 'external']],
    ['campaign.results', release, ['sensitive']],
    ['search.compare', release, ['sensitive']],
    ['release.rollback', { ...release, expected:release.releaseId, operation:release.releaseId }, ['live', 'external', 'destructive']],
    ['release.unpublish', { expected:from('release.rollback'), operation:from('release.rollback') }, ['live', 'external', 'destructive']],
    ['change.propose', variant, ['standard','sensitive'], 'control.propose'],
    ['release.prepare', { revisionId:from('control.propose','/revision/id') }, ['standard','sensitive'], 'control.prepare'],
    ['release.publish', { revisionId:from('control.propose','/revision/id'), expected:from('control.prepare','/expected'),
      operation:from('control.propose','/revision/id') }, ['live','external'], 'control.publish'],
    ['release.verify', {releaseId:control}, ['standard','external'], 'control.verify'],
    ['change.propose', {...variant,previous:from('control.propose','/revision/id'),
      copy:{...variant.copy,title:'Looking for trial?',heading:'Looking for trial?'}}, ['standard','sensitive'], 'treatment.propose'],
    ['release.publish', {revisionId:from('treatment.propose','/revision/id'), expected:control,
      operation:from('treatment.propose','/revision/id')}, ['live','external'], 'treatment.publish'],
    ['release.verify', {releaseId:treatment}, ['standard','external'], 'treatment.verify'],
    ['experiment.prepare', {id:control, url:from('control.publish','/url'), goal:variant.brief.goal,
      hypothesis:'A shorter question increases clicks.', controlReleaseId:control, treatmentReleaseId:treatment,
      source:'local', metric:'clicks', consentMode:'explicit', assignmentWindowSeconds:60, minimumSamplePerArm:10}, ['standard','sensitive']],
    ['experiment.start', split, ['live','external']],
    ['experiment.results', {id:control}, ['sensitive']],
    ['experiment.finish', {...split,releaseId:control}, ['live','external','destructive']],
    ['release.unpublish', {expected:from('experiment.finish','/publishedReleaseId'),operation:from('experiment.finish','/publishedReleaseId')},
      ['live','external','destructive'], 'trial.unpublish'],
  ].map(([name, args, classes, id=name]) => ({ id, tool: 'trowel.' + name, args, expect: classes.map(risk => ({ class: risk })) }))
  const surface = agentSurface(commands, { witness, journey, verification:{
    journey:'tests/agent-journey.mjs',
    network:{module:'tests/agent-network.mjs',origins:['https://rer-hosted-check.invalid']}
  } })
  if (process.env.WRITE_SURFACE) writeFileSync('agent-surface.json', JSON.stringify(surface,null,2)+'\n')
  const listed = (await call('tools/list')).tools
  assert.deepEqual(listed.map(item => [item.name,item._meta['com.runeditrun/scope']]),
    surface.tools.map(item => [item.name,item.scope]))
  assert.equal((await call('prompts/list')).prompts.length, 3)

  const version=async()=>done(await tool('workspace.version')).version
  const initial=await version()
  const snapshot = { ...observation, idempotency_key: 'import' }
  assert.equal(code(await tool('search.snapshot_import', { ...snapshot, impressions: -1 })), 'invalid_arguments')
  assert.equal(code(await tool('search.snapshot_import', { ...snapshot, url: 'file:///private' })), 'invalid_arguments')
  assert.equal(code(await tool('search.snapshot_import', { ...snapshot, end: '2025-01-01' })), 'invalid_arguments')
  const observationId = done(await tool('search.snapshot_import',snapshot)).id
  assert.notEqual(await version(),initial)
  assert.equal(done(await tool('search.observations')).items[0].id, observationId)
  const args={...proposal,observationId,idempotency_key:'draft'}
  const unsafeFact={...proposal.brief,fact:{...proposal.brief.fact,source:'javascript:alert(1)'}}
  assert.equal(code(await tool('change.propose',{...args,brief:unsafeFact})),'invalid_arguments')
  const {revision:draft}=done(await tool('change.propose',args))
  const revisionId=draft.id
  assert.equal(done(await tool('page.preview',{revisionId})).revision.observation.id,observationId)
  // A paired native editor can draft, but neither a broad token nor a live
  // tool grant elevates that editor to owner. Revoking the native role applies immediately.
  const editor = installEditor(sql)
  const edit={...args,previous:revisionId, idempotency_key:'editor-draft'}
  const draftDenied=await tool('change.propose',edit,{...editor,scope:'trowel:workspace:read'})
  assert.equal(draftDenied.status,403)
  assert.notEqual(done(await tool('change.propose',edit,editor)).revision.id,revisionId)
  assert.equal(code(await tool('release.publish',{
    revisionId,expected:null,operation:'editor-publish',idempotency_key:'editor-publish'
  },editor)),'forbidden')
  sql.prepare("UPDATE oa_operators SET role='member' WHERE id='editor'").run()
  assert.equal(code(await tool('change.propose',edit,editor)),'forbidden')
  const prepared=done(await tool('release.prepare',{revisionId,idempotency_key:'prepare'}))
  assert.equal(prepared.url,origin+'/p/trial')
  const publish={revisionId,expected:prepared.expected,operation:'first',idempotency_key:'publish'}
  await send('/agents/api/pause',{paused:true},{cookie})
  assert.equal(code(await tool('release.publish',publish)),'agents_paused')
  assert.equal((await fetch(prepared.url)).status,404)
  await send('/agents/api/pause',{paused:false},{cookie})
  const releaseId=done(await tool('release.publish',publish)).id
  assert.equal(done(await tool('release.publish',publish)).id,releaseId)
  assert.equal(code(await tool('release.publish',{...publish,operation:'other',idempotency_key:'other'})),'revision_conflict')
  assert.equal(done(await tool('release.verify',{releaseId,idempotency_key:'verify'})).outcome,'verified')
  const visitor=await fetch(prepared.url)
  assert.equal(visitor.status,200)
  const token=(await visitor.text()).match(/name="request" value="([^"]+)"/)?.[1]
  assert.ok(token)
  const request=await fetch(origin+'/lead/'+revisionId,{method:'POST',headers:{origin},body:new URLSearchParams({
    release:releaseId,request:token,email:'buyer@example.invalid',consent:'on'
  })})
  assert.equal(request.status,200)
  assert.equal(done(await tool('campaign.results',{releaseId})).current.counts.leads,1)
  const compared=done(await tool('search.compare',{releaseId,days:7}))
  assert.equal(compared.elapsed,false)
  assert.deepEqual([compared.search.reportedThrough,compared.search.reports.map(item=>item.window)],[observation.end,['before']])
  const retire={expected:releaseId,operation:'retire',idempotency_key:'retire'}
  const policy=autonomousPolicy()
  policy.rules.push({id:'stop-destructive',class:'destructive',do:'blocked'})
  policy.rules.push({id:'private-reports',class:'sensitive',do:'blocked'})
  await adopt(policy)
  assert.equal(code(await tool('workspace.read')),'policy_blocked')
  const before=await version()
  assert.equal(code(await tool('release.unpublish',retire)),'policy_blocked')
  assert.equal(await version(),before)
  assert.equal((await fetch(prepared.url)).status,200)
  await adopt(autonomousPolicy())
  done(await tool('release.unpublish',retire))
  assert.equal((await fetch(prepared.url)).status,404)
  sql.exec('UPDATE bs_settings SET stopped=1')
  assert.equal((await tool('workspace.read')).status,401)
})
