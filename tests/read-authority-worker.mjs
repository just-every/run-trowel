// Run against the built Worker and disposable migrated D1.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy, seconds } from './agent-signing.mjs'
import { fixture } from './reply-fixture.mjs'
import { worker } from './hosted-worker.mjs'

const receipt = 'com.runeditrun/receipt'
const draft = {title:'Private itinerary',body:'Enter via the blue gate 79143'}
const read = {scope:'trowel:page:read'}
const credential = () => ({...read,jti:randomUUID(),exp:seconds()+240})
const setup = t => worker(t,undefined,undefined,{fixturePreparation:true})
// The built-in meter waits for its service after D1 has executed the
// statement. Change authority through a second public call at that point.
async function measured(t,options={}) {
  let pending, failure, reads = 0
  const meter = {async service(request) {
    const {sql,batch,rows_written} = await request.json()
    const native = sql?.includes('FROM tw_editorial_drafts d LEFT JOIN')
    const audit = !batch && rows_written && sql?.startsWith('INSERT INTO agent_door_audit') && sql.includes('ON CONFLICT')
    if (native) reads++
    if (pending && (pending.audit ? audit : native)) {
      const {change} = pending
      pending = undefined
      try { await change() } catch (error) { failure = error }
    }
    return new Response(null,{status:204})
  }}
  const site = await worker(t,undefined,undefined,{fixturePreparation:true,meter,...options})
  async function interrupt(call,change,code,audit=false) {
    const before = reads
    pending = {change,audit}
    const answer = await call()
    if (failure) throw failure
    assert.equal(pending,undefined)
    assert.equal(reads,before+1)
    withheld(answer,code)
  }
  return {...site,interrupt}
}

async function populate(site) {
  const {id} = await site.call('change.save_draft',{draft,previous:null})
  const query = {name:'trowel.page.read_draft',arguments:{draftId:id}}
  return async (auth=read,requestState) =>
    (await site.rpc('tools/call',{...query,requestState},auth)).json()
}
function visible({result}) {
  assert.deepEqual(result?.structuredContent?.draft,draft)
  return result._meta[receipt]
}
function withheld(answer,code) {
  const {result,error} = answer
  assert.equal(result?._meta?.['com.runeditrun/error']?.code ?? error?.data?.code,code)
  assert.equal(result?.structuredContent,undefined)
  assert.equal(result?._meta?.[receipt],undefined)
  for (const item of result?._meta?.['com.runeditrun/decision']?.classes ?? []) assert.deepEqual(item.facts,{})
  assert.doesNotMatch(JSON.stringify(answer),/Private itinerary|79143|resource_link/)
}

test('only paired settings admit the first policy and retained installation',async t=>{
  const site = await measured(t,{checkPairing:true})
  const open = await populate(site)
  visible(await open())
  const db = await site.database()
  const switchSettings = await mismatch(t,db)
  await site.interrupt(open,switchSettings,'sponsor_unavailable')
  await site.decisions(404)
  const listing = await site.rpc('tools/list',{},read)
  assert.equal(listing.status,401)
  assert.equal((await listing.json()).result,undefined)
  withheld(await open(),'unauthenticated')
  await site.call('change.save_draft',{draft:{...draft,title:'Blocked'},previous:null},401)
  assert.equal(await db.prepare('SELECT count(*) AS n FROM tw_editorial_drafts').first('n'),1)
  await site.settingsRevision(2)
  visible(await open())
  assert.ok((await site.decisions()).some(row=>row.tool==='trowel.page.read_draft'))
})

test('withdrawal at successful audit withholds the native answer through return',async t=>{
  const site = await measured(t)
  const open = await populate(site)
  visible(await open())
  const db = await site.database()
  const pause = async paused => {
    const response = await site.post('/agents/api/pause',{paused},{cookie:site.cookie})
    assert.equal(response.status,200)
    await response.body.cancel()
  }
  await site.interrupt(open,()=>pause(true),'agents_paused',true)
  const last = await db.prepare("SELECT row FROM agent_door_audit ORDER BY rowid DESC LIMIT 1").first('row')
  assert.equal(JSON.parse(last).outcome,'refused')
  assert.equal(JSON.parse(last).code,'agents_paused')
  await pause(false)
  withheld(await open({scope:'trowel:change:write'}),'insufficient_scope')
  const revoked = {agents:[],consents:['trial']}
  await site.interrupt(open,()=>site.adopt(autonomousPolicy(),{revoked}),'consent_revoked')
  withheld(await open(),'unauthenticated')
  const fresh = {...read,consent:randomUUID()}
  visible(await open(fresh))
  await site.interrupt(()=>open(fresh),site.stop,'sponsor_unavailable')
  withheld(await open(fresh),'unauthenticated')
  await site.adopt(autonomousPolicy(),{revoked})
  withheld(await open(fresh),'unauthenticated')
})

test('an approved read needs both credentials and all original scopes on every poll',async t=>{
  const site = await measured(t)
  const open = await populate(site)
  const policy = heldPolicy()
  await site.adopt({...policy,rules:[policy.rules[0]]})
  const original = {...credential(),scope:read.scope+' trowel:workspace:read'}
  const pending = await open(original)
  withheld(pending,'approval_required')
  const {requestState,_meta} = pending.result
  assert.ok(requestState)
  const path = '/agents/api/approvals/'+_meta['com.runeditrun/error'].approval.id
  const {cookie} = site
  const {approval:{revision,summary_sha256}} = await (await site.request(site.origin+path,{headers:{cookie}})).json()
  const response = await site.post(path+'/approve',{revision,summary_sha256},{cookie})
  assert.equal((await response.json()).approval.state,'executed')
  const poll = auth => open(auth,requestState)
  const current = () => ({...credential(),scope:original.scope})
  const reader = current()
  const first = visible(await poll(reader))
  assert.ok(first)
  withheld(await poll(credential()),'insufficient_scope')
  // A later bearer of the same agent carries a consent of its own and collects the same approved read.
  assert.deepEqual(visible(await poll({...current(),consent:randomUUID()})),first)
  await site.interrupt(()=>poll(reader),()=>site.retire(reader),'unauthenticated',true)
  withheld(await poll(reader),'unauthenticated')
  assert.deepEqual(visible(await poll(current())),first)
  await site.interrupt(()=>poll(current()),()=>site.retire(original),'approval_authority_lost')
  withheld(await poll(current()),'approval_authority_lost')
})

async function mismatch(t,db) {
  // Simulate retained settings from a different installation with its
  // intact applied document. Neither policy head is reset.
  const other = await setup(t)
  const foreign = await (await other.database()).prepare('SELECT document FROM bs_settings').first('document')
  return () => db.prepare('UPDATE bs_settings SET document=? WHERE singleton=1').bind(foreign).run()
}

test('a mismatched installation during sender verification cannot claim a reply',async t=>{
  const site = await fixture(t)
  const {args} = await site.qualified()
  const db = await site.database()
  const switchSettings = await mismatch(t,db)
  site.edge.verify = async () => {
    await switchSettings()
    return Response.json(site.edge.domain)
  }
  await site.send(args,'revision_conflict')
  assert.equal(site.messages.length,0)
  assert.equal(await db.prepare('SELECT count(*) AS n FROM lead_replies').first('n'),0)
})
