// Run after build. Use the same disposable workerd and migrated D1 as agent conformance.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { serveHosted } from '../node_modules/@runeditrun/rer/cli/hosted-output.mjs'
import { businessOpenSession, signedOpenBinding } from '../node_modules/@runeditrun/rer/cli/hosted-business-open.mjs'
import { bootstrapOwner, hostedRequest, ownerBindings, ownerKeys, ownerSession } from '../node_modules/@runeditrun/rer/cli/hosted-owner.mjs'
import { answered } from './agent-answer.mjs'
import { accessToken, autonomousPolicy, policyEnvelope, seconds, signJws } from './agent-signing.mjs'
import { visitor } from './visitor.mjs'
import surface from '../agent-surface.json' with {type:'json'}

export const receiver = 'https://receiver.example.invalid/request'
export async function worker(t, deliveries, reply, {wrangler, fixturePreparation = true, mail, bindings, meter, checkPairing = false, localOwner = false} = {}) {
  const person = {email:'owner@example.invalid', sub:'owner'}
  const keys = await ownerKeys(process.cwd(), {}, person)
  const owner = localOwner ? {OWNER_EMAIL:person.email,SETUP_TOKEN:keys.token}
    : ownerBindings(keys, {native:{}, email:person.email})
  const hosted = await serveHosted(process.cwd(), {
    wrangler, fixturePreparation, meter,
    bindings: {...owner, MAIL_PROVIDER:'none', ...mail?.bindings, ...bindings,
      ...(deliveries && {TROWEL_REQUEST_RECEIVER:receiver})},
    async outboundService(request) {
      if (mail && !request.url.startsWith(hosted.origin+'/p/') && request.url!==receiver) return mail.fetch(request)
      if (deliveries && request.method === 'POST') {
        const raw = await request.text()
        deliveries.push({id:request.headers.get('Idempotency-Key'), body:JSON.parse(raw), raw})
        if (request.url !== receiver) return new Response(null,{status:403})
        return reply ? reply(deliveries.at(-1)) : new Response(null,{status:204})
      }
      // Only the live page readback may cross this boundary. Dispatch to this Worker.
      if (request.method !== 'GET' || !request.url.startsWith(hosted.origin + '/p/')) return new Response(null, {status:403})
      return hostedRequest(hosted)(request.url, {headers:request.headers})
    },
  })
  t.after(() => hosted.close())
  const {origin} = hosted
  const direct = hostedRequest(hosted)
  // Whoever opens a public page here is a person unless the test says otherwise.
  const request = (url, init) => direct(url, /^\/(?:p|go|lead)\//.test(new URL(url).pathname) ? visitor(init) : init)
  let {cookie, failure} = await ownerSession(await bootstrapOwner({hosted, request, native:{},
    path:'/auth/bootstrap', claimToken:keys.token}))
  assert.equal(failure, undefined)
  const post = (path, body, headers) => request(origin + path, {method:'POST', body:JSON.stringify(body),
    headers:{origin, 'Content-Type':'application/json', ...headers}})
  const database = async () => (await hosted.preparation()).database('DB')
  // Each run comes an hour after the one before, unless the test names its time.
  let hours = 0
  const scheduled = async (scheduledTime = Date.now() + hours++ * 3_600_000) => (await hosted.preparation()).scheduled({scheduledTime})
  if (localOwner) return {request,origin,cookie,post,database,scheduled,rebind:hosted.rebind}
  const {issuer, installationId, kid, pair, business} = keys
  async function settingsRevision(rev, detached = false) {
    const iat = seconds()
    const settings = await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', {
      v:1, iss:issuer, aud:origin, sub:installationId, business, email:person.email, owner_id:person.sub,
      jti:randomUUID(), iat, exp:iat+300, rev, values:{}, logo:null, team:null, ...(detached && {detached}),
    })
    assert.equal((await post('/api/rer/business-settings', {settings})).status, 200)
  }
  const stop = () => settingsRevision(2, true)
  async function retire({jti, exp}) {
    const iat = seconds()
    const revocation = await signJws(pair.privateKey, kid, 'rer-agent-access-revocation+jwt', {
      iss:issuer, aud:origin, installation_id:installationId, business, token_id:jti, token_exp:exp, iat, exp:iat+120,
    })
    assert.equal((await post('/api/rer/agent-access/revoke', {revocation})).status,200)
  }
  const context = {origin, person, business, surface, signer:{issuer, installationId, kid, privateKey:pair.privateKey},
    agentId:'writer', consent:'trial', seq:0, revision:0}
  async function adopt(document, options) {
    const {policy,payload} = await policyEnvelope(context, document, options)
    assert.equal((await post('/api/rer/agent-policy', {policy})).status, 200)
    Object.assign(context,{revision:payload.revision,seq:payload.seq})
  }
  async function refuseFirstPolicy(identity) {
    const {policy} = await policyEnvelope({...context,business:identity},autonomousPolicy())
    const response = await post('/api/rer/agent-policy',{policy})
    assert.equal(response.status,409)
    assert.equal((await response.json()).code,'policy_stale')
  }
  if (checkPairing) await refuseFirstPolicy(business)
  await settingsRevision(1)
  if (checkPairing) await refuseFirstPolicy(randomUUID())
  // The claim shows only that somebody holds the deployment. The owner who decides opened Trowel from the Business.
  const claimed = cookie
  const open = () => businessOpenSession(hosted, {signer:context.signer, ownerId:person.sub})
  // Releases before v0.1.40 know no signed Open. There the claimed session decides.
  if (!wrangler || await signedOpenBinding(hosted)) cookie = await open()
  await adopt(autonomousPolicy())
  // Keep one synthetic bearer across role changes and Worker restarts.
  async function connect(overrides) {
    const authorization = 'Bearer ' + await accessToken(context,overrides)
    return (method, params = {}) => post('/mcp', {jsonrpc:'2.0', id:1, method, params}, {authorization})
  }
  const rpc = async (method, params, overrides) => (await connect(overrides))(method,params)
  async function call(name, args, refusal, overrides) {
    const tool = surface.tools.find(tool => tool.name === 'trowel.' + name)
    const input = tool.readOnly ? args : {idempotency_key:randomUUID(), ...args}
    const response = await rpc('tools/call', {name:tool.name, arguments:input}, overrides)
    const {result, error} = await response.json()
    if (typeof refusal === 'number') return assert.equal(response.status,refusal)
    if (refusal === 'approval_required') {
      const meta = result._meta
      const pending = meta['com.runeditrun/approval'] ?? meta['com.runeditrun/error']?.approval
      assert.ok(pending?.id)
      return pending.id
    }
    const problem = result?.isError ? JSON.parse(result.content[0].text) : error?.data
    assert.equal(problem?.code, refusal, name + ' ' + (problem?.message ?? response.status))
    return refusal ? problem.message : answered(result)
  }
  async function discovery(overrides) {
    const response = await rpc('tools/list',{},overrides)
    assert.equal(response.status,200)
    return (await response.json()).result.tools
  }
  async function decisions(expected=200) {
    const iat = seconds()
    const pull = await signJws(pair.privateKey,kid,'rer-agent-decisions+jwt',{
      v:1,iss:issuer,aud:origin,sub:installationId,business,after:0,limit:200,iat,exp:iat+60,jti:randomUUID(),
    })
    const response = await post('/api/rer/agent-decisions',{pull})
    assert.equal(response.status,expected)
    if (expected===404) return assert.equal(await response.text(),'')
    const feed = await response.json()
    assert.equal(feed.more,false)
    return feed.decisions
  }
  // One minute-long read that the owner's Business signs for this installation.
  async function businessRead(path, type, claims, headers) {
    const iat = seconds()
    const pull = await signJws(pair.privateKey,kid,type,{
      v:1,iss:issuer,aud:origin,sub:installationId,business,owner:person.sub,iat,exp:iat+60,jti:randomUUID(),...claims,
    })
    const response = await post('/api/rer/'+path,{pull},headers)
    return {status:response.status,body:await response.json()}
  }
  // Sign the original text against a revision for its parsed value. A rejection
  // must come from the wire check, even when the rounded digest matches.
  async function signedSource(source, revision, options) {
    const {policy} = await policyEnvelope(context,JSON.parse(source),{seq:revision,revision,...options},source)
    return policy
  }
  return {signedSource, stop, settingsRevision, retire, call, rpc, connect, discovery, decisions, businessRead, request, origin, cookie, claimed, open, adopt, post, rebind:hosted.rebind, database, scheduled}
}

/** A held answer without the classes of its reference for the owner's Business, and those classes. They say how much
 * the call asked for and of which kind, so a test for withheld values reads both. */
export function apartFromReference(answer) {
  const rest = structuredClone(answer), classes = [], {result} = rest
  const take = held => {
    if (!held?.business_request) return
    classes.push(...held.business_request.arguments.classes)
    delete held.business_request.arguments.classes
  }
  take(result?._meta?.['com.runeditrun/error'])
  for (const item of result?.content ?? []) {
    const text = JSON.parse(item.text)
    take(text)
    item.text = JSON.stringify(text)
  }
  return {rest,classes}
}

export const step = id => surface.journey.find(s => s.id === id).args

// One published form with real visitor submissions on disposable D1.
export async function requestFixture(t, wrangler, mail) {
  const posts = [], commits = new Set()
  let mode = 'lost'
  const site = await worker(t, posts, ({id}) => {
    if (mode === 'reject') return new Response(null,{status:422})
    if (mode === 'unavailable') return new Response(null,{status:503})
    commits.add(id)
    if (typeof mode === 'function') return mode()
    // The processor committed, but the gateway never got the acknowledgement.
    return new Response(null,{status:mode === 'lost' ? 504 : 204})
  }, {wrangler, mail})
  const {call,request,origin,cookie} = site
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const {revision} = await call('change.propose',{...step('change.propose'),observationId,requestReceiver:receiver})
  const page = await call('release.publish',{revisionId:revision.id,expected:null,operation:revision.id})
  assert.equal((await call('release.verify',{releaseId:page.id})).outcome,'verified')
  const list = () => call('lead.requests',{releaseId:page.id})
  async function capture(email='buyer@example.invalid',handoff=true) {
    const html = await (await request(page.url)).text()
    const body = new URLSearchParams({release:page.id,request:html.match(/name="request" value="([^"]+)"/)[1],
      email,consent:'on',...(handoff && {handoff:'on'})})
    const response = await request(origin+'/lead/'+page.revision,{method:'POST',headers:{origin},body})
    assert.equal(response.status,200)
    const receipt = await response.text()
    assert.doesNotMatch(receipt,/buyer|marketing|deliveryId|replyRef|assessmentRef/)
    assert.ok(!receipt.includes(email))
    const {items:[item]} = await list()
    assert.equal(item.receiver,handoff ? receiver : null)
    return {id:item.id,releaseId:page.id,receiver:item.receiver}
  }
  const send = args => call('lead.handoff',args)
  const read = async args => (await list()).items.find(row=>row.id===args.id)
  const view = async path => {
    const response = await request(origin+path,{headers:{cookie}})
    assert.equal(response.status,200)
    assert.equal(response.headers.get('cache-control'),'no-store')
    return response.text()
  }
  async function form(args) {
    const html = await view((await read(args)).ownerPath)
    const fields = html.match(/<form action="\/app\/leads\/reconcile"[^>]*>([\s\S]*?)<\/form>/)?.[1]
    assert.ok(fields)
    const body = Object.fromEntries([...fields.matchAll(/name="(\w+)" value="([^"]+)"/g)].map(m=>[m[1],m[2]]))
    assert.equal(body.id,args.id)
    return body
  }
  const decide = async (fields,outcome,headers={origin,cookie}) => (await request(origin+'/app/leads/reconcile',
    {method:'POST',headers,body:new URLSearchParams({...fields,outcome})})).status
  return {...site,page,posts,commits,mode:value=>{mode=value},list,capture,send,read,view,form,decide}
}

export function checks(site) {
  const {request,origin,cookie,form,read,call,view,posts,commits} = site
  const change = async (path,data,headers={origin,cookie}) => (await request(origin+'/app/leads/'+path,
    {method:'POST',headers,body:new URLSearchParams(data)})).status
  async function stage(item) {
    const row = await read(item)
    const html = await view(row.ownerPath)
    const fields = await form(item)
    const delivery = html.match(/Delivery ID <code>([^<]+)<\/code>/)[1]
    assert.ok(posts.some(post=>post.id===delivery))
    // Only this synthetic processor knows that 'unavailable' finished without a commit.
    const outcome = commits.has(delivery) ? 'received' : 'not_received'
    assert.equal(await change('delegate',{...fields,outcome}),303)
    const {attemptRef,status} = await read(item)
    assert.equal(status,'uncertain')
    assert.match(attemptRef,/^check-/)
    return {attemptRef}
  }
  const confirm = args => call('lead.confirm',args,undefined,{scope:'trowel:lead:confirm'})
  return {stage,change,confirm}
}

export function assessment(site) {
  const {view,call} = site
  const {change} = checks(site)
  const path = item => '/app/leads?release='+item.releaseId+'&receipt='+item.id
  async function fields(item) {
    const html = await view(path(item))
    const form = html.match(/<form action="\/app\/leads\/qualify"[^>]*>([\s\S]*?)<\/form>/)?.[1]
    assert.ok(form)
    const data = Object.fromEntries([...form.matchAll(/name="(\w+)" value="([^"]+)"/g)].map(m=>[m[1],m[2]]))
    assert.equal(data.id,item.id)
    assert.equal(data.releaseId,item.releaseId)
    assert.equal(data.criterion,'fit-v1')
    return data
  }
  const save = (data,decision,headers) => change('qualify',{...data,decision},headers)
  // Each release also carries its own id as id. Builds up to v0.1.38 leave that out.
  const report = async (releaseId,compareReleaseId) => {
    const {releases,...result} = await call('lead.qualification',{releaseId,compareReleaseId},undefined,{scope:'trowel:lead:quality'})
    return {...result,releases:releases.map(({id,...row})=>{
      assert.equal(id ?? row.releaseId,row.releaseId)
      return row
    })}
  }
  return {fields,save,report,path}
}
