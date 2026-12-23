// TROWEL_V039_DIST is the untouched build from 894ed19ae54a4d58b791fad94a9821d00d7819e1.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from './agent-signing.mjs'
import { assessment, checks, step } from './hosted-worker.mjs'
import { access, contactPolicy, fixture, intake } from './reply-fixture.mjs'
import { form, words } from './one-decision-fixture.mjs'

test('answers that wait on v0.1.39 or on this version end without mail in the other one, and all else goes on',async t=>{
  const old = process.env.TROWEL_V039_DIST
  assert.ok(old)
  const dir = await mkdtemp('.one-decision-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old,dir,{recursive:true})
  const site = await fixture(t,dir+'/server/wrangler.json')
  let {cookie} = site
  const {adopt,call,database,messages,origin,page,plan,post,qualified,rebind,request,send} = site
  const swap = async build => {
    await cp(build,dir,{recursive:true})
    await rebind([])
    assert.equal((await request(origin+'/health')).status,200)
  }
  const decide = async id => {
    const path = '/agents/api/approvals/'+id
    const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
    const data = await (await post(path+'/approve',{revision,summary_sha256},{cookie})).json()
    return data.approval ?? data
  }
  const again = args => ({...args,idempotency_key:randomUUID()})
  const results = async releaseId => {
    const {current,campaigns} = await call('campaign.results',{releaseId})
    return {counts:current.counts,campaigns:{...campaigns,note:null}}
  }
  const visit = async (url,labels='') => (await request(url+labels)).text()
  const rows = async (sql,...args) => (await (await database()).prepare(sql).bind(...args).all()).results
  const sent = () => messages.map(mail=>mail.body.to[0].split('@')[0])

  // On v0.1.39: visits under two campaigns, an answer that waits, another request that waits, one nobody assessed.
  for (const label of ['?utm_campaign=spring','?utm_campaign=spring','?utm_campaign=autumn','']) await visit(page.url,label)
  const before = await visit(page.url)
  await adopt(autonomousPolicy())
  const asked = await qualified('asked@example.invalid'), decided = await qualified('decided@example.invalid')
  const waiting = await send(asked.args,'approval_required')
  assert.equal((await decide(await send(decided.args,'approval_required'))).state,'executed')
  const unread = await site.capture('unread@example.invalid',false)
  await adopt(heldPolicy())
  const draft = await call('change.save_draft',{previous:null,draft:{title:'Later',body:'Synthetic'}},'approval_required')
  await adopt(autonomousPolicy())
  const counted = await results(page.id)
  assert.equal(counted.campaigns.named.find(row=>row.utm_campaign==='spring').visits,2)

  await swap('dist')
  assert.deepEqual(await results(page.id),counted)
  // A page published before stays as it is. Only the request number of each reader differs.
  const plain = html => html.replace(/name="request" value="[^"]+"/g,'').replace(/nonce="[^"]+"/g,'')
  assert.equal(plain(await visit(page.url)),plain(before))
  // The earlier session still reads. To decide, the owner opens Trowel from the Business.
  assert.equal((await decide(draft)).code,'person_proof_required')
  cookie = await site.open()
  // That answer was asked in other words, so a yes sends nothing. Asked again, it goes out once.
  assert.equal((await decide(waiting)).code,'approval_evidence_changed')
  assert.equal((await decide(draft)).state,'executed')
  assert.deepEqual(sent(),['decided'])
  assert.equal((await decide(await send(again((await plan(asked.item)).args),'approval_required'))).state,'executed')
  assert.deepEqual(sent(),['decided','asked'])

  // The form gets its two new fields, and one yes answers a request that nobody assessed.
  await adopt(contactPolicy())
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const {revision} = await call('change.propose',{...step('change.propose'),observationId,previous:page.revision,form})
  const live = await call('release.publish',{revisionId:revision.id,expected:page.id,operation:revision.id})
  await adopt(autonomousPolicy())
  const write = async (email,fields) => {
    const html = await visit(live.url)
    assert.match(html,/name="question"/)
    const body = new URLSearchParams({release:live.id,request:html.match(/name="request" value="([^"]+)"/)[1],email,consent:'on',...fields})
    assert.equal((await request(origin+'/lead/'+live.revision,{method:'POST',headers:{origin},body})).status,200)
    const [{id}] = await rows('SELECT id FROM lead_receipts WHERE email=?',email)
    return {id,releaseId:live.id}
  }
  const propose = async item => {
    const {items} = await call('lead.requests',{releaseId:item.releaseId},undefined,intake)
    const target = {releaseId:item.releaseId,replyRef:items.find(({id})=>id===item.id).replyRef}
    const {version,precondition} = await call('lead.reply_status',target,undefined,access)
    return call('lead.propose_reply',again({...target,version,precondition,text:words}),'approval_required',access)
  }
  const told = {question:'Do you have a trial?',telephone:'+49 30 901820'}
  const first = await write('first@example.invalid',told), kept = await write('kept@example.invalid',told)
  const gone = await write('gone@example.invalid',told), later = await write('later@example.invalid')
  assert.equal((await decide(await propose(first))).state,'executed')
  const proposal = await propose(kept)
  const {fields,save} = assessment(site)
  assert.equal(await save(await fields(later),'qualified'),303)
  const reply = await send((await plan(later)).args,'approval_required')
  const forward = [await results(page.id),await results(live.id)]
  const decisions = () => rows('SELECT lead_id,version,decision FROM lead_qualifications ORDER BY rowid')
  const fits = await decisions()

  // Back on v0.1.39. A yes to either of the two closes it. Nothing goes out and no fit is recorded.
  await swap(old)
  assert.deepEqual([(await decide(proposal)).code,(await decide(reply)).code],['sponsor_unavailable','revision_conflict'])
  assert.deepEqual(sent(),['decided','asked','first'])
  assert.deepEqual(await decisions(),fits)
  assert.deepEqual([await results(page.id),await results(live.id)],forward)
  // The page keeps its fields and v0.1.39 takes the request, but not what was written into them.
  const dropped = await write('dropped@example.invalid',told)
  assert.deepEqual(await rows('SELECT question,telephone FROM lead_receipts WHERE id=?',dropped.id),[{question:null,telephone:null}])
  // Erasing there takes the question and the number too.
  assert.equal(await checks(site).change('erase',gone),303)
  assert.deepEqual(await rows('SELECT email,question,telephone FROM lead_receipts WHERE id=?',gone.id),[{email:null,question:null,telephone:null}])

  await swap('dist')
  const list = await (await request(origin+'/app/requests',{headers:{cookie}})).text()
  assert.ok(list.includes(told.question) && list.includes(told.telephone))
  assert.equal((await decide(await propose(kept))).state,'executed')
  assert.equal((await decide(await send(again((await plan(later)).args),'approval_required'))).state,'executed')
  assert.equal((await decide(await propose(unread))).state,'executed')
  assert.deepEqual(sent(),['decided','asked','first','kept','later','unread'])
  // What v0.1.39 counted in between is there.
  assert.equal((await results(live.id)).counts.leads,forward[1].counts.leads+1)
})
