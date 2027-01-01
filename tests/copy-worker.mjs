// Run after build. Use the same disposable workerd and migrated D1 as agent conformance.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewPages } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/review-pages.mjs'
import { randomUUID } from 'node:crypto'
import { autonomousPolicy, seconds } from './agent-signing.mjs'
import { worker, receiver, step } from './hosted-worker.mjs'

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

test('the built Worker accepts individual copy edits to a quotation page and keeps the action rules', async t => {
  const {call} = await worker(t)
  const {draft,brief,copy} = await quotation(call)
  for (const key of ['heading','offer','answer','description','title','cta']) {
    const update = key in copy ? {copy:{...draft.copy,[key]:copy[key]}} : {brief:{...draft.brief,[key]:brief[key]}}
    if (key === 'cta') t.diagnostic(key + ' ' + await call('change.propose', {...draft, ...update}, 'invalid_arguments'))
    else {
      const {revision} = await call('change.propose', {...draft, ...update})
      assert.equal(key in copy ? revision.copy[key] : revision.brief[key], key in copy ? copy[key] : brief[key])
    }
  }
})

async function publish(t, {call, request, origin, cookie}, args, expected) {
  const {revision, digest, claimReview} = await call('change.propose', args)
  const revisionId = revision.id
  const preview = await call('page.preview', {revisionId})
  assert.equal(preview.staleEvidence, false)
  assert.deepEqual(preview.revision.brief.fact, args.brief.fact)
  assert.deepEqual(preview.revision.support.citations, args.support.citations)
  assert.deepEqual(preview.claimReview, claimReview)
  for (const name of ['answer','title','description']) {
    const field = claimReview.find(item => item.name === name)
    assert.equal(field.value, args.copy[name])
    assert.equal(field.quote, args.support.citations[name])
  }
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
  assert.deepEqual([proof.scope,proof.claimAccuracy,proof.reach], ['served-artifact','unverified',undefined])
  const live = await request(release.url)
  assert.equal(live.headers.get('X-Trowel-Release'), release.id)
  const html = await live.text()
  const href = `/go/${revisionId}?release=${release.id}`
  assert.equal(html, (await page.text()).replace(`href="/go/${revisionId}"`, `href="${href}"`))
  const {heading, title, description, answer} = args.copy
  for (const fragment of [`<h1>${heading}</h1>`, `<title>${title}</title>`, `name="description" content="${description}"`,
    `<strong>${args.brief.offer}</strong>`, `class="answer">${answer}</p>`, `href="${href}">${args.brief.cta}`]) {
    assert.ok(html.includes(fragment), fragment)
  }
  assert.doesNotMatch(html, /Private|project planning workspace|How do teams plan projects|brings project boards|studio\.example|Copy and citations|Check the service/i)
  t.diagnostic(heading + ' · ' + proof.outcome + ' · ' + proof.status)
  return {...release, html}
}

async function checkEditor({call, request, origin, cookie}, b, draft) {
  const edit = await request(origin+'/app?edit='+b.revision, {headers:{cookie}})
  assert.ok((await edit.text()).includes(draft.copy.heading))
  const answer = draft.copy.answer.replace('up to ', '')
  const saved = await request(origin+'/app/draft', {method:'POST',headers:{origin,cookie},body:new URLSearchParams({
    previous:b.revision,...draft.copy,answer,heading:'Explore the calendar',offer:draft.brief.offer,cta:draft.brief.cta,rationale:'Private edit',
  })})
  assert.equal(saved.status,303)
  const edited = await call('page.preview',{revisionId:new URL(saved.headers.get('Location'),origin).searchParams.get('revision')})
  assert.deepEqual(edited.revision.support.citations,draft.support.citations)
  assert.equal(edited.revision.copy.heading,'Explore the calendar')
  assert.deepEqual(edited.revision.brief.fact,draft.brief.fact)
  const field = edited.claimReview.find(item=>item.name==='answer')
  assert.equal(field.value,answer)
  assert.match(field.figures[0].passages[0], /up to 14 days/)
  assert.match(edited.conditionNotes.join(' '), /up to 14 days/)
  const evidence = await (await request(origin+edited.review,{headers:{cookie}})).text()
  assert.match(evidence, /Source condition that may be missing.*up to 14 days/)
  assert.match(evidence, /Source · “New teams may request a trial for up to 14 days/)
  const visitor = await (await request(origin+edited.preview,{headers:{cookie}})).text()
  assert.doesNotMatch(visitor, /up to 14 days|Source condition|Copy and citations/)
}

async function compare({call, request, origin}, a, b, draft) {
  const go = await request(origin+'/go/'+b.revision)
  assert.equal(go.headers.get('Location'), draft.brief.href)
  const result = await call('search.compare', {previousReleaseId:a.id,releaseId:b.id})
  assert.deepEqual([result.previous.revisionId,result.current.revisionId], [a.revision,b.revision])
  assert.equal(result.delta.clicks, 1)
  assert.equal(result.delta.goals, null)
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
    {brief:{...draft.brief, cta:'Book a demo'}},
    {brief:{...draft.brief, fact:{...draft.brief.fact, capturedAt:'2026-01-04T00:00:00Z'}}},
    {support:{...draft.support, siteReadId:observationId}},
  ]) await call('change.propose', {...draft,...change}, 'invalid_arguments')
  assert.deepEqual(await call('workspace.version', {}), before)
  const edited = await call('change.propose', {...draft, copy:{...draft.copy, answer:draft.copy.answer.replace('up to ', '')}})
  assert.match(edited.conditionNotes.join(' '), /up to 14 days/)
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
  assert.equal(await (await request(undo.url)).text(), a.html.replace('?release='+a.id, '?release='+undo.id))
  const legacy = await call('release.rollback', {releaseId:old.id,expected:undo.id,operation:'legacy'})
  assert.equal((await call('release.verify',{releaseId:legacy.id})).outcome,'verified')
  assert.equal(await (await request(old.url)).text(), original.replace('?release='+old.id, '?release='+legacy.id))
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
  const changed = await (await request(origin+'/app?revision='+page.revision+'&tab=changes',{headers:{cookie}})).text()
  assert.ok(changed.includes('<b>Optional request sharing with</b><del></del><ins>'+receiver+'</ins>'))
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
    return () => post(path+'/approve',{revision,summary_sha256},{cookie})
  }
  const removed = await submit(page,true)
  const erased = await approve(removed)
  const deletion = await request(origin+'/app/leads/erase',{method:'POST',headers:{origin,cookie},
    body:new URLSearchParams({releaseId:page.id,id:removed.id})})
  assert.equal(deletion.status,303)
  // Erasing a person closes the held call that names them and empties what the owner read.
  // A yes to the earlier text is refused, nothing runs and the agent learns why.
  const late = await erased()
  assert.deepEqual([late.status,(await late.json()).code],[409,'approval_summary_mismatch'])
  await call('lead.handoff',removed,'subject_erased')
  const pending = await approve(accepted)
  const restore = await rebind(['TROWEL_REQUEST_RECEIVER'])
  assert.equal((await pending()).status,200)
  assert.equal((await call('lead.handoff',accepted)).status,'receiver_unavailable')
  assert.equal(deliveries.length,0)
  await restore()
  const reviewed = {...accepted,idempotency_key:randomUUID()}
  assert.equal((await (await approve(reviewed))()).status,200)
  assert.equal((await call('lead.handoff',reviewed)).status,'delivered')
  assert.deepEqual(deliveries[0].body,{email:'buyer@example.invalid',marketing:false,synthetic:false})
  assert.ok(deliveries[0].id)
  await adopt(autonomousPolicy())
  await rebind([])
  assert.equal((await call('lead.handoff',{...accepted,idempotency_key:randomUUID()})).status,'delivered')
  assert.equal((await call('lead.handoff',{...removed,idempotency_key:randomUUID()})).status,'erased')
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
  assert.equal(counts.goals,null)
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
  const reviews = await reviewPages({personRequest:path => request(origin+path,{headers:{cookie}})})
  assert.ok(reviews.some(row=>row.tool==='trowel.lead.handoff' && row.state==='open'))
  const waiting = await submit(restored,true)
  await adopt(autonomousPolicy(),{revoked:{agents:['writer'],consents:[]}})
  await call('lead.handoff',waiting,401)
  assert.equal(deliveries.length,3)
})

test('whoever approves a publication sees where the new button leads', async t => {
  const {call,adopt,request,origin,cookie} = await worker(t)
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const draft = {...step('change.propose'),observationId}
  const {revision:form} = await call('change.propose',draft)
  const live = await call('release.publish',{revisionId:form.id,expected:null,operation:'form'})
  const {revision} = await call('change.propose',{...draft,previous:form.id,
    brief:{...draft.brief,href:'https://shоp.example.org/order(12345678-abc)',cta:'Learn more'}})
  const held = autonomousPolicy()
  held.rules.push({id:'live',class:'live',do:'approval',approver:['sponsor'],wait:'PT1H'})
  await adopt(held)
  const id = await call('release.publish',{revisionId:revision.id,expected:live.id,operation:'link'},'approval_required')
  const page = await (await request(origin+'/agents/approvals/'+id,{headers:{cookie}})).text()
  // The Cyrillic letter in the address reads as the host a browser opens.
  for (const text of ['Heading “'+revision.copy.heading+'”','Button leads to https://xn--shp-ted.example.org/order%2812345678-abc%29',
    'Now the button leads to the inquiry form on the page','/app?revision='+revision.id]) assert.ok(page.includes(text),text)
  // So does the page it points to, beside the address as somebody wrote it.
  for (const tab of ['changes','evidence']) {
    const record = await (await request(origin+'/app?revision='+revision.id+'&tab='+tab,{headers:{cookie}})).text()
    assert.ok(record.includes('https://xn--shp-ted.example.org/order(12345678-abc) · written as shоp.example.org'),tab)
    assert.ok(!record.includes('https://shоp.example.org/order'),tab)
  }
})

test('whoever leaves a shared computer signs out from any screen', async t => {
  const {request,origin,cookie} = await worker(t)
  const open = path => request(origin+path,{headers:{cookie},redirect:'manual'})
  for (const path of ['/app','/app/requests','/app/drafts','/app/move']) {
    assert.match(await (await open(path)).text(),/<form action="\/app\/signout" method="post"><button[^>]*>Sign out</)
  }
  const leave = from => request(origin+'/app/signout',{method:'POST',headers:{origin:from,cookie},redirect:'manual'})
  assert.equal((await leave('https://elsewhere.example')).status,403)
  assert.equal((await open('/app/contacts.csv')).status,200)
  const left = await leave(origin)
  assert.deepEqual([left.status,left.headers.get('location')],[303,'/signin'])
  assert.match(left.headers.get('set-cookie'),/Max-Age=0/)
  assert.equal((await open('/app/contacts.csv')).status,303)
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
