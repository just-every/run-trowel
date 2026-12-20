// Run after build. Use the same disposable workerd and migrated D1 as agent conformance.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { serveHosted } from '../node_modules/@runeditrun/rer/cli/hosted-output.mjs'
import { bootstrapOwner, hostedRequest, ownerBindings, ownerKeys, ownerSession } from '../node_modules/@runeditrun/rer/cli/hosted-owner.mjs'
import { accessToken, autonomousPolicy, policyEnvelope, seconds, signJws } from './agent-signing.mjs'
import surface from '../agent-surface.json' with {type:'json'}

async function worker(t) {
  const person = {email:'owner@example.invalid', sub:'owner'}
  const keys = await ownerKeys(process.cwd(), {}, person)
  const hosted = await serveHosted(process.cwd(), {
    bindings: {...ownerBindings(keys, {native:{}, email:person.email}), MAIL_PROVIDER:'none'},
    outboundService(request) {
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
  const {policy} = await policyEnvelope(context, autonomousPolicy())
  assert.equal((await post('/api/rer/agent-policy', {policy})).status, 200)
  async function call(name, args, refusal) {
    const tool = surface.tools.find(tool => tool.name === 'trowel.' + name)
    const input = tool.readOnly ? args : {idempotency_key:randomUUID(), ...args}
    const response = await post('/mcp', {jsonrpc:'2.0', id:1, method:'tools/call', params:{name:tool.name, arguments:input}},
      {authorization:'Bearer ' + await accessToken(context)})
    const {result, error} = await response.json()
    const problem = result?.isError ? JSON.parse(result.content[0].text) : error?.data
    assert.equal(problem?.code, refusal, name + ' ' + (problem?.message ?? response.status))
    return refusal ? problem.message : result.structuredContent
  }
  return {call, request, origin, cookie}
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
  const plan = await call('experiment.prepare', {...step('experiment.prepare'), id:'boards', url:a.url,
    controlReleaseId:a.id,treatmentReleaseId:b.id})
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
