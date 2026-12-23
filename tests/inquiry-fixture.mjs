import assert from 'node:assert/strict'
import { apartFromReference, requestFixture } from './hosted-worker.mjs'

export const access = {scope:'trowel:campaign:read'}
const relayKey = 'test-only-relay-key'
// A fake Business relay at the network edge. It records each key once and
// answers a repeat as a duplicate. Set answer to refuse, pause or stay silent.
function businessRelay() {
  const relay = {calls:[],notices:[],recorded:new Set(),answer:null}
  relay.fetch = async request => {
    const {method,url,headers} = request
    const body = await request.json()
    if (url==='https://relay.example.invalid/api/managed-mail/send') {
      // The mail about a new request goes to the owner and leaves out the visitor.
      assert.equal(headers.get('authorization'),'Bearer '+relayKey)
      assert.deepEqual([body.to,body.kind],['owner@example.invalid','transactional'])
      assert.doesNotMatch(JSON.stringify(body),/buyer@/)
      relay.notices.push(body)
      return Response.json({accepted:true,queued:true,messageId:'<notice.'+relay.notices.length+'@relay.example.invalid>'},{status:202})
    }
    relay.calls.push({method,url,authorization:headers.get('authorization'),body})
    const reply = await relay.answer?.(body)
    if (reply) return reply
    const known = relay.recorded.has(body.idempotency_key)
    relay.recorded.add(body.idempotency_key)
    return known ? Response.json({status:'duplicate'}) : Response.json({status:'recorded'},{status:201})
  }
  // Whatever a journey does, only the configured relay hears of it, and only this.
  relay.check = () => {
    for (const {body,...call} of relay.calls) {
      assert.deepEqual(call,{method:'POST',url:'https://relay.example.invalid/api/managed-mail/events',
        authorization:'Bearer '+relayKey})
      assert.deepEqual(Object.keys(body),['type','idempotency_key'])
      assert.equal(body.type,'product.lead_received')
      assert.match(body.idempotency_key,/^[A-Za-z0-9_-]{1,96}$/)
      assert.doesNotMatch(body.idempotency_key,/\d{13}/)
    }
  }
  return relay
}

export async function inquiries(t,wrangler) {
  const relay = businessRelay()
  const site = await requestFixture(t,wrangler,{
    bindings:{MAIL_PROVIDER:'rer',MAIL_FROM:'owner@example.invalid',MAIL_API_KEY:relayKey,
      MAIL_RELAY_URL:'https://relay.example.invalid/api/managed-mail/send'},
    fetch:relay.fetch,
  })
  const {request,origin,page,call,database,posts} = site
  t.after(()=>{
    relay.check()
    assert.deepEqual(posts,[])
  })
  const selection = {releaseId:page.id}
  const report = async () => (await call('campaign.results',selection,undefined,access)).current.counts.leads
  const receipts = async () => (await (await database()).prepare(
    "SELECT receipt_hash FROM tw_outcome_receipts WHERE kind='lead' ORDER BY receipt_hash"
  ).all()).results.map(row=>row.receipt_hash)
  async function form(headers={}) {
    const response = await request(page.url,{headers})
    assert.equal(response.status,200)
    assert.match(response.headers.get('cache-control'),/no-store/)
    const html = await response.text()
    const key = html.match(/name="request" value="([^"]+)"/)[1]
    return {release:page.id,request:key,email:'buyer@example.invalid',consent:'on'}
  }
  async function submit(fields,headers={},status=200) {
    const response = await request(origin+'/lead/'+page.revision,{
      method:'POST',headers:{origin,...headers},body:new URLSearchParams(fields),
    })
    assert.equal(response.status,status)
    const html = await response.text()
    assert.ok(!html.includes(fields.email) && !html.includes(fields.request))
    assert.doesNotMatch(html,/assessmentRef|replyRef|deliveryId|receipt_hash|inquiryRelay/)
  }
  const business = async () => (await call('campaign.results',selection,undefined,access)).inquiryRelay
  // Let the five-minute wait pass, then run the hourly schedule to completion.
  async function resend() {
    await (await database()).prepare("UPDATE tw_inquiry_reports SET next_at=0 WHERE state='waiting'").run()
    await site.scheduled()
  }
  // The report follows the visitor's answer. Wait for the state it leaves.
  async function until(expected) {
    let current
    for (let i=0;i<100;i++) {
      current = await business()
      if (Object.entries(expected).every(([key,value])=>current[key]===value)) return current
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    assert.deepEqual(current,{...current,...expected})
  }
  return {...site,relay,business,resend,until,report,receipts,form,submit,selection}
}

export function withheld(answer,code) {
  const {result,error} = answer
  assert.equal(result?._meta?.['com.runeditrun/error']?.code ?? error?.data?.code,code)
  assert.equal(result?.structuredContent,undefined)
  for (const item of result?._meta?.['com.runeditrun/decision']?.classes ?? []) assert.deepEqual(item.facts,{})
  assert.doesNotMatch(JSON.stringify(answer),/buyer@|assessmentRef|replyRef|deliveryId|inquiryCoverage|inquiryRelay|counts|com.runeditrun\/receipt/)
  const {rest,classes} = apartFromReference(answer)
  assert.doesNotMatch(JSON.stringify(rest),/aggregate outcome report/)
  for (const item of classes) assert.deepEqual(item,{class:'sensitive',facts:{measure:1,kind:'aggregate outcome report'}})
}

export async function holdReport(site,auth=access) {
  const {rpc,selection,request,origin,cookie,post} = site
  const query = {name:'trowel.campaign.results',arguments:selection}
  const attempt = async (params,who) => (await rpc('tools/call',params,who)).json()
  const answer = await attempt(query,auth)
  withheld(answer,'approval_required')
  const {result:{_meta,requestState}} = answer
  assert.ok(requestState)
  const {id} = _meta['com.runeditrun/error'].approval
  const path = '/agents/api/approvals/'+id
  const {approval} = await (await request(origin+path,{headers:{cookie}})).json()
  const {revision,summary_sha256} = approval
  const decide = async () => {
    const response = await post(path+'/approve',{revision,summary_sha256},{cookie})
    assert.equal(response.status,200)
    return (await response.json()).approval
  }
  const collect = (who=auth) => attempt({...query,requestState},who)
  return {approval,decide,collect}
}
