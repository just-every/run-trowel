import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { installation, installEditor, origin, agentSurface, code, done } from './agent-installation.mjs'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { publicPage } from '../src/trowel/public.ts'
import { visitor as person } from './visitor.mjs'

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
  const words = async change => JSON.parse((await tool('change.propose', {...args,...change,idempotency_key:'words'},write)).content[0].text).message
  // One answer lists every member of an object argument, once, whatever stood in its place.
  assert.match(await words({previous:7,brief:'text'}), /brief must be an object, not a string\..*brief needs audience, channel/)
  assert.equal((await words({brief:undefined})).split('audience, channel').length, 2)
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
  globalThis.fetch=(url,init)=>publicPage(ctx,new Request(url,person(init)))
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
  const boards = 'The team workspace brings project boards and task lists together.'
  const calendar = 'Teams plan projects on shared boards and track project deadlines on a calendar.'
  const features = boards + ' ' + calendar
  const terms = 'New teams may request a trial for up to 14 days, subject to approval. No card is required.'
  const fact = {assertion:features + ' ' + terms, source:'https://studio.example.org/workspace', capturedAt:siteRead.fact.capturedAt}
  const variant = {
    observationId:from('workspace.search'), slug:'workspace', previous:null, rationale:'Private hypothesis about planning.',
    brief:{audience:'Private segment', channel:'Private campaign', goal:'Workspace details', fact, href:fact.source,
      offer:'Project boards and task lists, together in your team workspace', cta:'Explore the project boards'},
    copy:{heading:'Plan your projects on shared boards', title:'Shared boards for your projects',
      description:'See how teams plan projects and track project deadlines on a calendar.',
      answer:'Explore the team workspace. Plan projects on shared boards and track project deadlines on the calendar. ' + terms, indexed:true},
    support:{siteReadId:from('workspace.read-site'), citations:{
      title:calendar, heading:calendar, offer:boards, answer:fact.assertion, description:calendar, cta:boards}},
  }
  const alternative = {
    ...variant, previous:from('control.propose','/revision/id'),
    brief:{...variant.brief, offer:'Track project deadlines in your team workspace', cta:'View the calendar'},
    copy:{heading:'From task lists to the calendar', title:'Your team workspace | Task lists and deadlines',
      description:'Explore the team workspace with project boards, task lists and a calendar.',
      answer:'See the deadlines on your calendar. Plan projects with task lists and shared boards. ' + terms, indexed:true},
    support:{...variant.support, citations:{
      title:features, heading:features, offer:features, answer:fact.assertion, description:features, cta:calendar}},
  }
  const control = from('control.publish'), treatment = from('treatment.publish')
  const split = { id:control, expected:treatment }
  const journey = [
    ['workspace.version', {}, ['standard']],
    ['workspace.read', {}, ['sensitive']],
    ['change.save_draft', {draft:{title:'Trial options',body:'Could we explain how to ask for a trial?'},previous:null}, ['standard', 'sensitive']],
    ['page.list_drafts', {}, ['sensitive']],
    ['page.read_draft', {draftId:from('change.save_draft')}, ['sensitive']],
    ['page.look', {}, ['standard']],
    ['page.set_look', {version:from('page.look','/version'), colour:'#7A1F3D'}, ['standard', 'sensitive']],
    ['site.check_page', {url:'https://www.coffee.example.com/wholesale'}, ['standard', 'external']],
    ['site.list', {}, ['standard']],
    ['change.observe_site', siteRead, ['standard', 'sensitive']],
    ['search.snapshot_import', observation, ['standard', 'sensitive']],
    ['search.report_import', {source:observation.source, coverage:observation.coverage, capturedAt:observation.capturedAt,
      start:observation.start, end:observation.end, rows:[{query:'team trial length', url:observation.url, impressions:40, clicks:null, position:8.2}]},
      ['standard', 'sensitive']],
    ['search.observations', {}, ['sensitive']],
    ['page.import_plan', {campaign:'trial', kind:'source', source:{provider:'unbounce', pages:[{url:'https://go.site.test/trial',
      targetPath:'/p/trial', variant:'trial A', html:'<h1>Start a trial</h1>'}],
      notes:[{date:'2025-11-04', url:'https://go.site.test/trial', change:'Price in the headline', result:'Failed'}]}}, ['standard', 'sensitive']],
    ['page.import_apply', {campaign:'trial', planId:from('page.import_plan','/planId')}, ['standard', 'sensitive']],
    ['page.import_apply', {campaign:'trial', planId:from('page.import_plan','/planId'), undo:true}, ['standard', 'sensitive', 'destructive'], 'import.undo'],
    ['change.propose', {...proposal,observationId:from('search.snapshot_import')}, ['standard', 'sensitive']],
    ['page.preview', revision, ['sensitive']],
    ['release.prepare', revision, ['standard', 'sensitive']],
    ['release.publish', { ...revision, expected:from('release.prepare','/expected'), operation:revision.revisionId }, ['live', 'external']],
    ['release.verify', release, ['standard', 'external']],
    ['page.import_apply', {campaign:'trial', planId:from('page.import_plan','/planId')}, ['standard', 'sensitive', 'live'], 'import.live'],
    ['lead.qualification', release, ['sensitive']],
    ['lead.requests', release, ['sensitive']],
    ['lead.requests', {view:'months'}, ['sensitive'], 'lead.months'],
    ['lead.record_elsewhere', {...release,assessmentRef:from('lead.requests','/items/0/assessmentRef'),
      state:from('lead.requests','/items/0/elsewhereState'),dealt:{how:'telephone',day:from('lead.months','/since')}}, ['sensitive']],
    ['lead.record_elsewhere', {...release,assessmentRef:from('lead.requests','/items/0/assessmentRef'),
      state:from('lead.record_elsewhere','/state'),dealt:null}, ['sensitive'], 'lead.taken_back'],
    ['lead.assessment', {...release,assessmentRef:from('lead.requests','/items/0/assessmentRef')}, ['sensitive']],
    ['lead.reply_status', {...release,replyRef:from('lead.requests','/items/0/replyRef')}, ['sensitive'], 'lead.undecided'],
    ['lead.propose_reply', {...release,replyRef:from('lead.requests','/items/0/replyRef'),
      version:from('lead.undecided','/version'), precondition:from('lead.undecided','/precondition'),
      text:'Thanks for asking. Trials are available. Which dates work for you?'}, ['sensitive','external']],
    ['lead.qualify', {...release,assessmentRef:from('lead.requests','/items/0/assessmentRef'),
      version:from('lead.assessment','/version'),criterion:'fit-v1',decision:'qualified',
      evidence:{fit:'yes',followUp:'yes',basis:'company_record'}}, ['sensitive']],
    ['lead.qualification', release, ['sensitive'], 'lead.verified'],
    ['lead.reply_status', {...release,replyRef:from('lead.requests','/items/0/replyRef')}, ['sensitive']],
    ['lead.reply', {...release,replyRef:from('lead.requests','/items/0/replyRef'),
      version:from('lead.reply_status','/version'), precondition:from('lead.reply_status','/precondition'),
      text:'Thanks for asking. Trials are available. Which dates work for you?'}, ['sensitive','external']],
    ['lead.reply_status', {...release,replyRef:from('lead.requests','/items/0/replyRef'),checkDelivery:true},
      ['sensitive','external'],'lead.delivery_readback'],
    ['lead.reply_history', {...release,replyRef:from('lead.requests','/items/0/replyRef'),attempt:1}, ['sensitive']],
    ['lead.suppress', {...release,replyRef:from('lead.requests','/items/0/replyRef')}, ['sensitive','destructive']],
    ['lead.record_stop', {source:'mailing-list',stops:[{email:'left@example.invalid',stoppedAt:'2026-08-01T00:00:00Z'}]}, ['sensitive','destructive']],
    ['lead.stops', {since:'2026-08-01T00:00:00Z'}, ['sensitive']],
    ['outside.list', {since:'2026-08-01T00:00:00Z'}, ['standard']],
    ['stops.read', {}, ['standard']],
    ['stops.take', {stops:[{email:'left@example.invalid',at:'2026-08-01',said_to:'mailing-list'}],since:from('stops.read','/mark')}, ['standard']],
    ['lead.handoff', {...release,id:from('lead.requests','/items/0/id'),receiver:'https://receiver.example.invalid/request'}, ['sensitive','external']],
    ['lead.confirm', {attemptRef:'check-00000000-0000-4000-8000-000000000000'}, ['sensitive']],
    ['campaign.results', release, ['sensitive']],
    ['search.compare', release, ['sensitive']],
    ['release.rollback', { ...release, expected:release.releaseId, operation:release.releaseId }, ['live', 'external', 'destructive']],
    ['release.unpublish', { expected:from('release.rollback'), operation:from('release.rollback') }, ['live', 'external', 'destructive']],
    ['search.snapshot_import', {...observation, query:'project planning workspace', url:fact.source,
      coverage:'Private sample window'}, ['standard','sensitive'], 'workspace.search'],
    ['change.observe_site', {companySite:'https://studio.example.org/', question:'How do teams plan projects?', fact},
      ['standard','sensitive'], 'workspace.read-site'],
    ['change.propose', variant, ['standard','sensitive'], 'control.propose'],
    ['release.prepare', { revisionId:from('control.propose','/revision/id') }, ['standard','sensitive'], 'control.prepare'],
    ['release.publish', { revisionId:from('control.propose','/revision/id'), expected:from('control.prepare','/expected'),
      operation:from('control.propose','/revision/id') }, ['live','external'], 'control.publish'],
    ['release.verify', {releaseId:control}, ['standard','external'], 'control.verify'],
    ['change.propose', alternative, ['standard','sensitive'], 'treatment.propose'],
    ['page.preview', {revisionId:from('treatment.propose','/revision/id')}, ['sensitive'], 'treatment.preview'],
    ['release.publish', {revisionId:from('treatment.propose','/revision/id'), expected:control,
      operation:from('treatment.propose','/revision/id')}, ['live','external'], 'treatment.publish'],
    ['release.verify', {releaseId:treatment}, ['standard','external'], 'treatment.verify'],
    ['experiment.prepare', {id:control, url:from('control.publish','/url'), goal:variant.brief.goal,
      hypothesis:'Leading with the calendar increases clicks.', controlReleaseId:control, treatmentReleaseId:treatment,
      source:'local', metric:'clicks', consentMode:'explicit', assignmentWindowSeconds:60, minimumSamplePerArm:10}, ['standard','sensitive']],
    ['experiment.start', split, ['live','external']],
    ['experiment.list', {}, ['sensitive']],
    ['experiment.results', {id:control}, ['sensitive']],
    ['experiment.qualification', {id:control}, ['sensitive']],
    ['experiment.finish', {...split,releaseId:control}, ['live','external','destructive']],
    ['release.unpublish', {expected:from('experiment.finish','/publishedReleaseId'),operation:from('experiment.finish','/publishedReleaseId')},
      ['live','external','destructive'], 'trial.unpublish'],
  ].map(([name, args, classes, id=name]) => ({ id, tool: 'trowel.' + name, args,
    ...(name.startsWith('lead.reply') || name==='lead.propose_reply' || name==='lead.suppress' ? {target:{kind:'inquiry',id:from('lead.requests','/items/0/replyRef')}} : {}),
    expect: classes.map(risk => ({ class: risk })) }))
  const surface = agentSurface(commands, { witness, journey, verification:{
    journey:'tests/agent-journey.mjs',
    network:{module:'tests/agent-network.mjs',origins:['https://rer-hosted-check.invalid','https://www.coffee.example.com','https://cloudflare-dns.com']}
  } })
  if (process.env.WRITE_SURFACE) writeFileSync('agent-surface.json', JSON.stringify(surface,null,2)+'\n')
  assert.deepEqual(JSON.parse(readFileSync(new URL('../agent-surface.json', import.meta.url))),surface)
  // The journey credential omits all lead scopes and events:read. Check discovery against
  // the complete registry in each scope, including an empty scope set.
  const discover = async (auth, expected) => {
    const {tools, cacheScope} = await call('tools/list', {}, auth)
    assert.equal(cacheScope, 'private')
    assert.deepEqual(tools.map(item => [item.name,item._meta['com.runeditrun/scope']]),
      expected.map(item => [item.name,item.scope]))
    return tools
  }
  const listed = await discover(undefined, surface.tools.filter(tool => !/^(trowel:lead|stops|events):/.test(tool.scope)))
  for (const scope of ['events:read','trowel:lead:read','trowel:lead:manage','trowel:lead:confirm','trowel:lead:quality','trowel:lead:qualify','trowel:lead:reply','trowel:lead:recover','trowel:lead:suppress','trowel:lead:stops','stops:read','stops:write','trowel:page:read','trowel:site:read','trowel:site:write','']) {
    await discover({scope}, surface.tools.filter(tool => tool.scope === scope && tool.name !== 'trowel.experiment.qualification'))
  }
  const propose = listed.find(tool => tool.name === 'trowel.change.propose')
  assert.deepEqual(propose.inputSchema.properties.support.required, ['siteReadId', 'citations'])
  assert.match(propose.description, /support.citations/)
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
  assert.deepEqual(done(await tool('lead.requests',{}, {...editor,scope:'trowel:lead:read'})),{requestReceiver:null})
  assert.equal(code(await tool('lead.handoff',{id:'request',releaseId:'release',
    receiver:'https://receiver.example.invalid/request',idempotency_key:'editor-handoff'},
    {...editor,scope:'trowel:lead:manage'})),'forbidden')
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
  const reader = {...editor, scope:'trowel:lead:read'}
  assert.equal(code(await tool('lead.requests',{releaseId},reader)),'forbidden')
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

test('a release comparison is ready at midnight UTC after both receipt windows close', async t => {
  // SQLite's clock stays real, so move the installation forward to the next publication dates.
  const day = 86400000
  const tomorrow = Date.parse(new Date().toISOString().slice(0, 10)) + day
  const secondDate = new Date(tomorrow + day).toISOString().slice(0, 10)
  t.mock.timers.enable({ apis: ['Date'], now: tomorrow + 18 * 3600000 })
  const { adopt, tool, get, env } = await installation(t, () => nativeCommands)
  const { trowel } = await import('../src/trowel/http.ts')
  const call = async (name, args, auth) => done(await tool(name, args, auth))
  const write = (name, args) => call(name, { ...args, idempotency_key: crypto.randomUUID() })
  const requests = args => call('lead.requests', args, { scope: 'trowel:lead:read' })
  await adopt(autonomousPolicy())
  const { id: observationId } = await write('search.snapshot_import', { ...observation, url: origin + '/p/trial' })
  async function publish(heading, previous) {
    const { revision } = await write('change.propose', { ...proposal, observationId, previous: previous?.revision ?? null,
      copy: { ...proposal.copy, heading }, form: { question: 'What would you like to know?' } })
    return write('release.publish', { revisionId: revision.id, expected: previous?.id ?? null, operation: revision.id })
  }

  const first = await publish('Trial?')
  const page = '/p/trial?utm_campaign=workshops'
  const html = await (await get(page)).text()
  const action = html.match(/action="(\/lead\/[^"]+)"/)[1]
  const body = new URLSearchParams({ release: first.id, request: html.match(/name="request" value="([^"]+)"/)[1],
    email: 'buyer@example.invalid', consent: 'on', question: 'Can a group join?' })
  const submit = () => trowel(new Request(origin + action, person({ method: 'POST', headers: { origin }, body })), env)
  assert.equal((await submit()).status, 200)
  const deals = (won, lost) => requests({ view: 'searches', deals: [{ releaseId: first.id, won, lost, open: 0 }] })
  assert.equal((await deals(0, 1)).searches[0].lost, 1)

  t.mock.timers.tick(day)
  assert.equal((await submit()).status, 200) // A retry on another date is still the original inquiry.
  await adopt(autonomousPolicy())
  const second = await publish('Looking for trial?', first)
  await get(page)
  const input = { releaseId: second.id, previousReleaseId: first.id, days: 1 }
  t.mock.timers.setTime(tomorrow + 2 * day - 1)
  await adopt(autonomousPolicy())
  const early = await call('search.compare', input)
  assert.deepEqual([early.elapsed, early.delta], [false, null])

  t.mock.timers.tick(1)
  await get(page) // Outside the second release's first UTC date.
  const history = await call('workspace.read', { view: 'pages', start: secondDate, end: secondDate })
  assert.equal(history.elapsed, true)
  assert.deepEqual([history.items[0].before.leads, history.items[0].counts.leads], [1, 0])
  const report = await call('search.compare', input)
  assert.equal(report.elapsed, true)
  assert.deepEqual(report.delta, { visits: 0, clicks: 0, leads: -1, goals: null })
  assert.deepEqual([report.search.window.elapsed, report.searchDelta], [false, null])
  // Only the earlier release has had two dates. A comparison needs both.
  assert.equal((await call('campaign.results', { releaseId: first.id, days: 2 })).elapsed, true)
  assert.equal((await call('campaign.results', { ...input, days: 2 })).elapsed, false)
  assert.equal((await call('campaign.results', { releaseId: second.id })).current.counts.visits, 2)

  // Correcting the supplied deal counts changes neither the release nor the day of the request.
  const intake = await requests({ releaseId: first.id })
  assert.deepEqual([intake.origin.revisionId, intake.items.length, intake.items[0].hasQuestion], [first.revision, 1, true])
  const [corrected] = (await deals(1, 0)).searches
  assert.deepEqual(corrected.pages.map(p => [p.releaseId, p.inquiries, p.won, p.lost]),
    [[second.id, 0, null, null], [first.id, 1, 1, 0]])
  const original = await call('campaign.results', { releaseId: first.id, days: 1 })
  assert.equal(original.campaigns.named[0].leads, 1)
  assert.doesNotMatch(JSON.stringify([report, corrected, original]), /buyer@|Can a group join/)
})
