import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { answered } from './agent-answer.mjs'
import { accessToken, policyEnvelope, seconds, signJws } from './agent-signing.mjs'
import { browser } from './visitor.mjs'
import { opaqueToken } from '../src/modules/operator-auth/crypto.mjs'
import { createAuthHandler } from '../src/modules/operator-auth/index.mjs'
import { ownerSigninDigest } from '../src/modules/operator-auth/owner-signin-grant.mjs'

// Resolve the intact foundation's bundler-style imports under Node stripping.
const foundation = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/src/trowel/http.ts')) {
      if (specifier === '../auth.server') return next(specifier + '.ts', context)
      if (specifier === '../branding.json') return { ...next(specifier, context), format: 'module' }
    }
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
const { trowel } = await import('../src/trowel/http.ts')
foundation.deregister()

const folder = new URL('../migrations/core/', import.meta.url)
const migrate = (sql, chosen) => {
  for (const file of readdirSync(folder).filter(name => name.endsWith('.sql') && chosen(name)).sort()) {
    sql.exec(readFileSync(new URL(file,folder),'utf8'))
  }
}

// `before` leaves out that migration and every later one.
function database(t, file = ':memory:', before = '9999') {
  const sql = new DatabaseSync(file)
  t.after(() => sql.close())
  migrate(sql, name => name < before)
  const prepare = (query, args = []) => ({
    bind: (...args) => prepare(query, /\?\d/u.test(query)
      ? [Object.fromEntries(args.map((value, i) => [i + 1, value]))] : args),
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
const code = result => result._meta?.['com.runeditrun/error']?.code ?? result.error?.data?.code
const done = result => {
  assert.equal(code(result), undefined)
  return answered(result)
}

async function installation(t, setupCommands, file, before) {
  const { sql, db } = database(t, file, before)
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
  let cookie = claim.headers.get('set-cookie').split(';')[0]
  const session = await operatorAuth(env).getSession(req('/app', undefined, { cookie }))
  env.RER_BUSINESS_TRUST = JSON.stringify({ v:1, issuer:signer.issuer, audience:origin, subject:signer.installationId,
    email, keys:JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS) })
  const iat = seconds()
  const settings = await signJws(signer.privateKey, signer.kid, 'rer-business-settings+jwt', {
    v:1, iss:signer.issuer, aud:origin, sub:signer.installationId, business, email, owner_id:subject,
    jti:crypto.randomUUID(), iat, exp:iat+300, rev:1, values:{}, logo:null, team:null,
  })
  assert.equal((await trowel(req('/api/rer/business-settings', { settings }), env)).status, 200)
  // The claim shows only that somebody holds the deployment. The owner who decides opened Trowel from the Business.
  const open = async () => {
    const id = 'business_open:' + crypto.randomUUID(), token = opaqueToken(), now = Date.now()
    sql.prepare(`INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin)
      SELECT ?,?,id,version,?,?,?,? FROM oa_operators WHERE role='owner'`).run(id, await ownerSigninDigest(token), now, now + 60000, signer.issuer, origin)
    const signed = await signJws(signer.privateKey, signer.kid, 'rer-business-open+jwt', {
      v:1, iss:signer.issuer, aud:origin, installationId:signer.installationId, sub:subject, jti:id, iat:seconds(), exp:seconds()+60 })
    const navigate = (path, from, fields, sent) => createAuthHandler(operatorAuth(env))(new Request(origin + path, {
      method:'POST', body:new URLSearchParams({ ...fields, signed }), headers:{ origin:from, 'content-type':'application/x-www-form-urlencoded',
        'sec-fetch-mode':'navigate', 'sec-fetch-dest':'document', 'cf-connecting-ip':'192.0.2.1', ...(sent && { cookie:sent }) } }))
    const cookies = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    const page = await navigate('/auth/business-open', signer.issuer, { token })
    assert.equal(page.status, 200)
    const opened = await navigate('/auth/owner-signin', origin, { businessOpen:id }, cookies(page))
    assert.equal(opened.status, 303)
    return cookies(opened)
  }
  if (!before) cookie = await open()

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
    const scope = 'trowel:workspace:read trowel:search:read trowel:search:write trowel:change:write trowel:page:read trowel:page:write trowel:page:manage trowel:release:write trowel:release:manage trowel:campaign:read trowel:experiment:read trowel:experiment:write trowel:experiment:manage trowel:site:read trowel:site:write'
    const bearer = await accessToken(context, { scope, ...overrides })
    const response = await send('/mcp', { jsonrpc: '2.0', id: 1, method, params }, { authorization: 'Bearer ' + bearer })
    const payload = await response.json()
    return payload.result ?? { status: response.status, error: payload.error }
  }
  const tool = (name, args = {}, overrides, _meta, requestState) => call('tools/call', { name: 'trowel.' + name, arguments: args, _meta, requestState }, overrides)
  const get = (path, headers) => trowel(req(path, undefined, { ...browser, ...headers }), env)
  return { send, adopt, tool, call, cookie, open, sql, commands, env, get }
}

function installEditor(sql) {
  const editorEmail='editor@example.test'
  sql.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('editor',?,'Site editor','admin','active',?)`).run(editorEmail,Date.now())
  sql.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES(?,'editor',1,'active','editor-subject','admin')`).run(editorEmail)
  return {email:editorEmail,sub:'editor-subject',act:{sub:'editor-agent',name:'Editor agent'}}
}

export { installation, installEditor, migrate, origin, agentSurface, code, done }
