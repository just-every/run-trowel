import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { accessToken, autonomousPolicy, policyEnvelope } from './agent-signing.mjs'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { publicPage } from '../src/trowel/public.ts'
import { createAuthHandler } from '../src/modules/operator-auth/index.mjs'

// Resolve the intact foundation's bundler-style imports under Node stripping.
const foundation = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes('/src/auth.server.ts') || context.parentURL?.includes('/src/base/')) {
      if (/^\.\.?\/[a-z/-]+$/.test(specifier)) return next(specifier + '.ts', context)
      if (specifier === './branding.json') return { ...next(specifier, context), format: 'module' }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith('/src/branding.json')) return {
      format: 'module', shortCircuit: true, source: 'export default ' + readFileSync(new URL(url), 'utf8'),
    }
    return next(url, context)
  },
})
const { agentResponse, agentSurface } = await import('../src/trowel/agent/index.ts')
const { operatorAuth } = await import('../src/auth.server.ts')
foundation.deregister()

function database(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const folder=new URL('../migrations/core/', import.meta.url)
  for (const file of readdirSync(folder).filter(name => name.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(new URL(file,folder),'utf8'))
  }
  const prepare = (query, args = []) => ({
    bind: (...args) => prepare(query, args),
    first: async column => {
      const row = sql.prepare(query).get(...args)
      return row ? (column ? row[column] : row) : null
    },
    all: async () => ({ success: true, results: sql.prepare(query).all(...args) }),
    run: async () => {
      const statement = sql.prepare(query)
      if (statement.columns().length) {
        const results = statement.all(...args)
        return { success: true, results, meta: sql.prepare('SELECT changes() AS changes').get() }
      }
      return { success: true, results: [], meta: { changes: statement.run(...args).changes } }
    },
  })
  const batch = async statements => {
    sql.exec('BEGIN')
    try {
      const result = []
      for (const statement of statements) result.push(await statement.run())
      sql.exec('COMMIT')
      return result
    } catch (error) {
      sql.exec('ROLLBACK')
      throw error
    }
  }
  return { sql, db: { prepare, batch } }
}

const origin = 'https://trowel.test'
const business = 'example-business'
const subject = 'business-owner'
const email = 'owner@example.test'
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
const code = result => result._meta?.['com.runeditrun/error']?.code ?? result.error?.data?.code
const done = result => {
  assert.equal(code(result), undefined)
  return result.structuredContent
}

async function installation(t, setupCommands) {
  const { sql, db } = database(t)
  const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const signer = { privateKey: key.privateKey, kid: 'test', issuer: 'https://business.test', installationId: 'trowel-test' }
  const env = {
    DB: db, AUTH_ORIGIN: origin, OWNER_EMAIL: email, MAIL_FROM: 'app@example.test', SETUP_TOKEN: crypto.randomUUID(), SESSION_SECRET: crypto.randomUUID(),
    RER_OWNER_CLAIM_ISSUER: signer.issuer, RER_OWNER_CLAIM_INSTALLATION_ID: signer.installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ test: await crypto.subtle.exportKey('jwk', key.publicKey) }),
  }
  const req = (path, body, headers) => new Request(origin + path, {
    method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body),
    headers: { origin, 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1', ...headers },
  })
  const claim = await createAuthHandler(operatorAuth(env))(req('/auth/bootstrap', { token: env.SETUP_TOKEN, displayName: 'Owner' }))
  assert.equal(claim.status, 303)
  const cookie = claim.headers.get('set-cookie').split(';')[0]
  const session = await operatorAuth(env).getSession(req('/app', undefined, { cookie }))
  sql.prepare('INSERT INTO bs_settings(singleton,owner_id) VALUES(1,?)').run(subject)

  const commands = setupCommands({ sql, env, session, cookie, req })
  const send = (path, body, headers) => agentResponse(req(path, body, headers), env, commands)
  const context = { signer, origin, business, person: { sub: subject, email }, surface: { specialist: 'acquisition', tools: [] },
    agentId: 'workflow-agent', consent: 'consent', revision: 0, seq: 0 }
  const adopt = async (document, options) => {
    const envelope = await policyEnvelope(context, document, options)
    const response = await send('/api/rer/agent-policy', { policy: envelope.policy })
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()))
    Object.assign(context, { revision: envelope.payload.revision, seq: envelope.payload.seq })
  }
  const call = async (method, params, overrides) => {
    const scope = 'trowel:workspace:read trowel:search:read trowel:search:write trowel:change:write trowel:page:read trowel:page:manage trowel:release:write trowel:release:manage trowel:campaign:read'
    const bearer = await accessToken(context, { scope, ...overrides })
    const response = await send('/mcp', { jsonrpc: '2.0', id: 1, method, params }, { authorization: 'Bearer ' + bearer })
    const payload = await response.json()
    return payload.result ?? { status: response.status, error: payload.error }
  }
  const tool = (name, args = {}, overrides, _meta, requestState) => call('tools/call', { name: 'trowel.' + name, arguments: args, _meta, requestState }, overrides)
  return { send, adopt, tool, call, cookie, sql, commands, env }
}

function installEditor(sql) {
  const editorEmail='editor@example.test'
  sql.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('editor',?,'Site editor','admin','active',?)`).run(editorEmail,Date.now())
  sql.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES(?,'editor',1,'active','editor-subject','admin')`).run(editorEmail)
  return {email:editorEmail,sub:'editor-subject',act:{sub:'editor-agent',name:'Editor agent'}}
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
  const journey = [
    ['workspace.version', {}, ['standard']],
    ['workspace.read', {}, ['sensitive']],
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
  ].map(([name, args, classes]) => ({ id: name, tool: 'trowel.' + name, args, expect: classes.map(risk => ({ class: risk })) }))
  const surface = agentSurface(commands, { witness, journey, verification:{
    journey:'tests/agent-journey.mjs',
    network:{module:'tests/agent-network.mjs',origins:['https://rer-hosted-check.invalid']}
  } })
  if (process.env.WRITE_SURFACE) writeFileSync('agent-surface.json', JSON.stringify(surface,null,2)+'\n')
  const listed = (await call('tools/list')).tools
  assert.deepEqual(listed.map(item => item.name), surface.tools.map(item => item.name))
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
  assert.equal(done(await tool('search.compare',{releaseId,days:7})).elapsed,false)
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
