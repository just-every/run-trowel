// Run after build. Use the same disposable workerd and migrated D1 as agent conformance.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { serveHosted } from '../node_modules/@runeditrun/rer/cli/hosted-output.mjs'
import { bootstrapOwner, hostedRequest, ownerBindings, ownerKeys, ownerSession } from '../node_modules/@runeditrun/rer/cli/hosted-owner.mjs'
import { accessToken, autonomousPolicy, policyEnvelope, seconds, signJws } from './agent-signing.mjs'
import surface from '../agent-surface.json' with {type:'json'}

const receiver = 'https://receiver.example.invalid/request'
async function worker(t, deliveries) {
  const person = {email:'owner@example.invalid', sub:'owner'}
  const keys = await ownerKeys(process.cwd(), {}, person)
  const hosted = await serveHosted(process.cwd(), {
    bindings: {...ownerBindings(keys, {native:{}, email:person.email}), MAIL_PROVIDER:'none',
      ...(deliveries && {TROWEL_REQUEST_RECEIVER:receiver})},
    async outboundService(request) {
      if (deliveries && request.method === 'POST' && request.url === receiver) {
        deliveries.push({id:request.headers.get('Idempotency-Key'), body:await request.json()})
        return new Response(null,{status:204})
      }
      // Only the live page readback may cross this boundary. Dispatch to this Worker.
      if (request.method !== 'GET' || !request.url.startsWith(hosted.origin + '/p/')) return new Response(null, {status:403})
      return hostedRequest(hosted)(request.url, {headers:request.headers})
    },
  })
  t.after(() => hosted.close())
  const {origin} = hosted
  const request = hostedRequest(hosted)
  const {cookie, failure} = await ownerSession(await bootstrapOwner({hosted, request, native:{},
    path:'/auth/bootstrap', claimToken:keys.token}))
  assert.equal(failure, undefined)
  const post = (path, body, headers) => request(origin + path, {method:'POST', body:JSON.stringify(body),
    headers:{origin, 'Content-Type':'application/json', ...headers}})
  const {issuer, installationId, kid, pair, business} = keys
  const iat = seconds()
  const settings = await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', {
    v:1, iss:issuer, aud:origin, sub:installationId, business, email:person.email, owner_id:person.sub,
    jti:randomUUID(), iat, exp:iat+300, rev:1, values:{}, logo:null, team:null,
  })
  assert.equal((await post('/api/rer/business-settings', {settings})).status, 200)
  const context = {origin, person, business, surface, signer:{issuer, installationId, kid, privateKey:pair.privateKey},
    agentId:'writer', consent:'trial', seq:0, revision:0}
  async function adopt(document, options) {
    const {policy,payload} = await policyEnvelope(context, document, options)
    assert.equal((await post('/api/rer/agent-policy', {policy})).status, 200)
    Object.assign(context,{revision:payload.revision,seq:payload.seq})
  }
  await adopt(autonomousPolicy())
  async function call(name, args, refusal, overrides) {
    const tool = surface.tools.find(tool => tool.name === 'trowel.' + name)
    const input = tool.readOnly ? args : {idempotency_key:randomUUID(), ...args}
    const response = await post('/mcp', {jsonrpc:'2.0', id:1, method:'tools/call', params:{name:tool.name, arguments:input}},
      {authorization:'Bearer ' + await accessToken(context,overrides)})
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
    return refusal ? problem.message : result.structuredContent
  }
  return {call, request, origin, cookie, adopt, post, rebind:hosted.rebind}
}

const step = id => surface.journey.find(s => s.id === id).args

async function quotation(call) {
  const acq = step('workspace.search')
  const {id:observationId} = await call('search.snapshot_import', acq)
  const {brief, copy, slug, rationale} = step('control.propose')
  const {assertion} = brief.fact, question = acq.query + '?'
  const draft = {observationId, slug, previous:null, rationale,
    brief:{...brief, offer:assertion, cta:'Learn more'},
    copy:{title:question, heading:question, answer:assertion, description:assertion, indexed:true}}
  const {revision} = await call('change.propose', draft)
  const release = await call('release.publish',{revisionId:revision.id,expected:null,operation:revision.id})
  const proof = await call('release.verify',{releaseId:release.id})
  assert.equal(proof.outcome,'verified')
  return {draft,brief,copy,release}
}

test('the built Worker rejects individual edits to a quotation page', async t => {
  const {call} = await worker(t)
  const {draft,brief,copy} = await quotation(call)
  for (const key of ['heading','offer','answer','description','title','cta']) {
    const update = key in copy ? {copy:{...draft.copy,[key]:copy[key]}} : {brief:{...draft.brief,[key]:brief[key]}}
    t.diagnostic(key + ' ' + await call('change.propose', {...draft, ...update}, 'invalid_arguments'))
  }
})

async function publish(t, {call, request, origin, cookie}, args, expected) {
  const {revision, digest} = await call('change.propose', args)
  const revisionId = revision.id
  const preview = await call('page.preview', {revisionId})
  assert.equal(preview.staleEvidence, false)
  assert.deepEqual(preview.revision.brief.fact, args.brief.fact)
  assert.deepEqual(preview.revision.support.citations, args.support.citations)
  assert.equal(preview.revision.observation.id, args.observationId)
  const review = await request(origin+preview.review, {headers:{cookie}})
  assert.equal(review.status, 200)
  const evidence = await review.text()
  assert.ok(evidence.includes(args.support.siteReadId) && evidence.includes(args.brief.fact.assertion))
  assert.match(evidence, /Copy and citations/)
  const page = await request(origin+preview.preview, {headers:{cookie}})
  assert.match(page.headers.get('X-Robots-Tag'), /noindex/)
  assert.equal((await call('release.prepare', {revisionId})).expected, expected)
  const release = await call('release.publish', {revisionId, expected, operation:revisionId})
  const proof = await call('release.verify', {releaseId:release.id})
  assert.deepEqual([proof.outcome,proof.digest], ['verified',digest])
  assert.deepEqual([proof.scope,proof.claimAccuracy], ['served-artifact','unverified'])
  const live = await request(release.url)
  assert.equal(live.headers.get('X-Trowel-Release'), release.id)
  const html = await live.text()
  assert.equal(html, await page.text())
  const {heading, title, description, answer} = args.copy
  for (const fragment of [`<h1>${heading}</h1>`, `<title>${title}</title>`, `name="description" content="${description}"`,
    `<strong>${args.brief.offer}</strong>`, `class="answer">${answer}</p>`, `href="/go/${revisionId}">${args.brief.cta}`]) {
    assert.ok(html.includes(fragment), fragment)
  }
  assert.doesNotMatch(html, /Private|project planning workspace|How do teams plan projects|brings project boards|studio\.example/i)
  t.diagnostic(heading + ' · ' + proof.outcome + ' · ' + proof.status)
  return {...release, html}
}

async function checkEditor({call, request, origin, cookie}, b, draft) {
  const edit = await request(origin+'/app?edit='+b.revision, {headers:{cookie}})
  assert.ok((await edit.text()).includes(draft.copy.heading))
  const saved = await request(origin+'/app/draft', {method:'POST',headers:{origin,cookie},body:new URLSearchParams({
    previous:b.revision,...draft.copy,heading:'Explore the calendar',offer:draft.brief.offer,cta:draft.brief.cta,rationale:'Private edit',
  })})
  assert.equal(saved.status,303)
  const edited = await call('page.preview',{revisionId:new URL(saved.headers.get('Location'),origin).searchParams.get('revision')})
  assert.deepEqual(edited.revision.support.citations,draft.support.citations)
  assert.equal(edited.revision.copy.heading,'Explore the calendar')
}

async function compare({call, request, origin}, a, b, draft) {
  const go = await request(origin+'/go/'+b.revision)
  assert.equal(go.headers.get('Location'), draft.brief.href)
  const result = await call('search.compare', {previousReleaseId:a.id,releaseId:b.id})
  assert.deepEqual([result.previous.revisionId,result.current.revisionId], [a.revision,b.revision])
  assert.equal(result.delta.clicks, 1)
  assert.equal(result.delta.goals, 0)
  const plan = await call('experiment.prepare', {...step('experiment.prepare'), id:'boards', url:a.url, minimumSamplePerArm:1000001, treatmentPercent:20,
    controlReleaseId:a.id,treatmentReleaseId:b.id})
  assert.equal(plan.config.measurement.minimumSamplePerArm,1000001)
  assert.equal((await call('experiment.list',{})).items[0].id,plan.id)
  const split = {id:plan.id, expected:plan.expected}
  const {id:start} = await call('experiment.start', split)
  const control = await request(a.url)
  assert.equal(control.headers.get('X-Trowel-Release'), a.id)
  assert.match(await control.text(), /Allow measurement and view version/)
  const post = fields => request(a.url, {method:'POST',headers:{origin},body:new URLSearchParams(fields)})
  const visit = {start,consent:'granted',assignmentId:randomUUID(),visitId:randomUUID()}
  const shown = await post(visit)
  const arm = shown.headers.get('X-Trowel-Release') === a.id ? 'control' : 'treatment'
  const html = await shown.text()
  assert.ok(html.includes(step(arm+'.propose').copy.heading))
  assert.doesNotMatch(html,/Private/)
  assert.equal((await post({...visit,consent:'denied'})).status,303)
  assert.equal((await post(visit)).status,409)
  const {report} = await call('experiment.results', {id:plan.id})
  assert.equal(report[arm].exposures,1)
  assert.deepEqual(report.split,{control:0.8,treatment:0.2})
  assert.equal(report.decision, 'inconclusive')
  const end = await call('experiment.finish', {...split,releaseId:b.id})
  assert.equal((await call('release.verify',{releaseId:end.publishedReleaseId})).outcome,'verified')
  return end.publishedReleaseId
}

test('built Worker publishes two authored answers, compares them and restores a verified artifact', async t => {
  const installation = await worker(t)
  const {call, request} = installation
  const {release:old} = await quotation(call)
  const original = await (await request(old.url)).text()
  const captured = step('workspace.read-site')
  const {id:observationId} = await call('search.snapshot_import', step('workspace.search'))
  const {id:siteReadId} = await call('change.observe_site', captured)
  await call('change.save_draft', {previous:null,draft:{title:'Private title',body:'Private body',notes:'Private notes'}})
  const source = (arm, previous=null) => {
    const args = step(arm+'.propose')
    return {...args, observationId, previous, support:{...args.support,siteReadId}}
  }
  const a = await publish(t, installation, source('control',old.revision), old.id)
  const draft = source('treatment', a.revision)
  const before = await call('workspace.version', {})
  for (const change of [
    {copy:{...draft.copy, heading:'Guaranteed free trial'}},
    {copy:{...draft.copy, answer:draft.copy.answer.replace('up to ', '')}},
    {brief:{...draft.brief, cta:'Book a demo'}},
    {brief:{...draft.brief, fact:{...draft.brief.fact, capturedAt:'2026-01-04T00:00:00Z'}}},
    {support:{...draft.support, siteReadId:observationId}},
  ]) await call('change.propose', {...draft,...change}, 'invalid_arguments')
  assert.deepEqual(await call('workspace.version', {}), before)
  const b = await publish(t, installation, draft, a.id)
  assert.equal(a.url, b.url)
  await checkEditor(installation, b, draft)
  const current = await compare(installation, a, b, draft)
  await call('change.observe_site', {...captured, fact:{...captured.fact,
    assertion:captured.fact.assertion.replace('14 days','7 days'), capturedAt:'2026-01-05T00:00:00Z'}})
  await call('change.propose', draft, 'revision_conflict')
  assert.equal((await call('page.preview', {revisionId:a.revision})).staleEvidence, true)
  await call('release.publish', {revisionId:a.revision,expected:current,operation:'stale'}, 'revision_conflict')
  const undo = await call('release.rollback', {releaseId:a.id,expected:current,operation:'restore'})
  assert.equal((await call('release.verify', {releaseId:undo.id})).outcome, 'verified')
  assert.equal(await (await request(undo.url)).text(), a.html)
  const legacy = await call('release.rollback', {releaseId:old.id,expected:undo.id,operation:'legacy'})
  assert.equal((await call('release.verify',{releaseId:legacy.id})).outcome,'verified')
  assert.equal(await (await request(old.url)).text(),original)
})

test('built Worker binds handoff to the submitted disclosure and live authority across restart', async t => {
  const deliveries = []
  const {call,request,origin,cookie,post,adopt,rebind} = await worker(t, deliveries)
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  async function publishForm(previous, requestReceiver) {
    const {revision} = await call('change.propose',{...step('change.propose'),observationId,
      previous:previous?.revision ?? null,requestReceiver})
    const result = await call('release.publish',{revisionId:revision.id,expected:previous?.id ?? null,operation:revision.id})
    assert.equal((await call('release.verify',{releaseId:result.id})).outcome,'verified')
    return result
  }
  async function submit(page, share) {
    const html = await (await request(page.url)).text()
    assert.equal(html.includes(receiver),page !== old)
    const fields = {release:page.id,request:html.match(/name="request" value="([^"]+)"/)[1],
      email:'buyer@example.invalid',consent:'on'}
    const send = handoff => request(origin+'/lead/'+page.revision,{method:'POST',headers:{origin},
      body:new URLSearchParams({...fields,...(handoff && {handoff:'on'})})})
    assert.equal((await send(share)).status,200)
    assert.equal((await send(true)).status,200)
    const list = await call('lead.requests',{releaseId:page.id,limit:1})
    assert.doesNotMatch(JSON.stringify(list),/buyer|marketing|deliveryId/)
    assert.equal(list.items[0].receiver,share && page !== old ? receiver : null)
    return {id:list.items[0].id,releaseId:page.id,receiver,idempotency_key:randomUUID()}
  }
  assert.deepEqual(await call('lead.requests',{}),{requestReceiver:receiver})
  const old = await publishForm()
  const legacy = await submit(old,true)
  await call('change.propose',{...step('change.propose'),observationId,requestReceiver:receiver+'/elsewhere'},'revision_conflict')
  const page = await publishForm(old, receiver)
  const declined = await submit(page,false)
  const accepted = await submit(page,true)
  const list = await call('lead.requests',{releaseId:page.id,limit:1})
  assert.equal(list.counts.captured,2)
  assert.equal((await call('lead.requests',{releaseId:page.id,after:list.next})).items[0].id,declined.id)
  for (const args of [legacy,declined]) assert.equal((await call('lead.handoff',args)).status,'not_authorized')
  await call('lead.handoff',accepted,403,{scope:'trowel:lead:read'})
  await call('lead.handoff',accepted,401,{iat:seconds()-400,exp:seconds()-1})
  const held = autonomousPolicy()
  held.rules.push({id:'review',class:'external',do:'approval',approver:['sponsor'],wait:'PT1H'})
  await adopt(held)
  async function approve(args) {
    const id = await call('lead.handoff',args,'approval_required')
    const path = '/agents/api/approvals/'+id
    const {approval:{revision,summary_sha256,summary}} = await (await request(origin+path,{headers:{cookie}})).json()
    assert.ok(JSON.stringify(summary).includes(receiver))
    return async () => assert.equal((await post(path+'/approve',{revision,summary_sha256},{cookie})).status,200)
  }
  const removed = await submit(page,true)
  const erased = await approve(removed)
  const deletion = await request(origin+'/app/leads/erase',{method:'POST',headers:{origin,cookie},
    body:new URLSearchParams({releaseId:page.id,id:removed.id})})
  assert.equal(deletion.status,303)
  await erased()
  assert.equal((await call('lead.handoff',removed)).status,'erased')
  const pending = await approve(accepted)
  const restore = await rebind(['TROWEL_REQUEST_RECEIVER'])
  await pending()
  assert.equal((await call('lead.handoff',accepted)).status,'receiver_unavailable')
  assert.equal(deliveries.length,0)
  await restore()
  const reviewed = {...accepted,idempotency_key:randomUUID()}
  await (await approve(reviewed))()
  assert.equal((await call('lead.handoff',reviewed)).status,'delivered')
  assert.deepEqual(deliveries[0].body,{email:'buyer@example.invalid',marketing:false,synthetic:false})
  assert.ok(deliveries[0].id)
  await adopt(autonomousPolicy())
  await rebind([])
  assert.equal((await call('lead.handoff',{...accepted,idempotency_key:randomUUID()})).status,'delivered')
  assert.equal(deliveries.length,1)
  const next = await submit(page,true)
  const unset = autonomousPolicy()
  unset.rules = [{id:'status',class:'sensitive',do:'autonomous'}]
  await adopt(unset)
  await call('lead.handoff',next,'policy_unset')
  const blocked = autonomousPolicy()
  blocked.rules.push({id:'no-sharing',class:'external',do:'blocked'})
  await adopt(blocked)
  await call('lead.handoff',next,'policy_blocked')
  await adopt(autonomousPolicy(),{paused:true})
  await call('lead.handoff',next,'agents_paused')
  await adopt(autonomousPolicy())
  assert.equal((await call('lead.handoff',next)).status,'delivered')
  assert.equal((await call('lead.handoff',next)).status,'delivered')
  const counts = (await call('campaign.results',{releaseId:page.id})).current.counts
  assert.equal(counts.goals,0)
  assert.equal(counts.leads,4)
  const releases = await call('workspace.read',{view:'releases',limit:1})
  assert.equal((await call('workspace.read',{view:'releases',after:releases.next})).items[0].id,old.id)
  const undo = await call('release.rollback',{releaseId:old.id,expected:page.id,operation:'restore-old'})
  assert.equal((await call('release.verify',{releaseId:undo.id})).outcome,'verified')
  assert.doesNotMatch(await (await request(old.url)).text(),/name="handoff"/)
  const restored = await call('release.rollback',{releaseId:page.id,expected:undo.id,operation:'restore-form'})
  assert.equal((await call('release.verify',{releaseId:restored.id})).outcome,'verified')
  const review = autonomousPolicy()
  review.reviewers = ['sponsor']
  review.rules.push({id:'audit',class:'external',do:'review'})
  await adopt(review)
  const followup = await submit(restored,true)
  assert.equal((await call('lead.handoff',followup)).status,'delivered')
  const {reviews} = await (await request(origin+'/agents/api/reviews',{headers:{cookie}})).json()
  assert.ok(reviews.some(row=>row.tool==='trowel.lead.handoff' && row.state==='open'))
  const waiting = await submit(restored,true)
  await adopt(autonomousPolicy(),{revoked:{agents:['writer'],consents:[]}})
  await call('lead.handoff',waiting,401)
  assert.equal(deliveries.length,3)
})

test('MCP can resume beyond the recent revision and release summaries', async t => {
  const {call} = await worker(t)
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  let previous = null, expected = null
  const revisions = [], releases = []
  for (let i = 0; i < 51; i++) {
    const {revision} = await call('change.propose',{...step('change.propose'),observationId,previous})
    previous = revision.id
    revisions.unshift(previous)
    if (i % 2 === 0) {
      const live = await call('release.publish',{revisionId:previous,expected,operation:previous})
      expected = live.id
      releases.unshift(expected)
    }
  }
  const recent = await call('workspace.read',{})
  assert.deepEqual([recent.revisions.length,recent.history.length],[50,25])
  for (const [view,ids] of Object.entries({revisions,releases})) {
    const first = await call('workspace.read',{view,limit:ids.length-1})
    const rest = await call('workspace.read',{view,after:first.next})
    assert.deepEqual([...first.items,...rest.items].map(item=>item.id),ids)
    assert.equal(rest.next,null)
  }
})
