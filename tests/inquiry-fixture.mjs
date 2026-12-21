import assert from 'node:assert/strict'
import { requestFixture } from './hosted-worker.mjs'

export const access = {scope:'trowel:campaign:read'}
export async function inquiries(t,wrangler) {
  const calls = []
  const site = await requestFixture(t,wrangler,{
    bindings:{MAIL_PROVIDER:'rer',MAIL_FROM:'owner@example.invalid',
      MAIL_RELAY_URL:'https://relay.example.invalid/api/managed-mail/send'},
    fetch(request) {
      calls.push(request.method)
      return new Response(null,{status:503})
    },
  })
  const {request,origin,page,call,database,posts} = site
  t.after(()=>{
    assert.deepEqual(calls,[])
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
  return {...site,report,receipts,form,submit,selection}
}

export function withheld(answer,code) {
  const {result,error} = answer
  assert.equal(result?._meta?.['com.runeditrun/error']?.code ?? error?.data?.code,code)
  assert.equal(result?.structuredContent,undefined)
  for (const item of result?._meta?.['com.runeditrun/decision']?.classes ?? []) assert.deepEqual(item.facts,{})
  assert.doesNotMatch(JSON.stringify(answer),/buyer@|assessmentRef|replyRef|deliveryId|inquiryCoverage|inquiryRelay|counts|com.runeditrun\/receipt|aggregate outcome report/)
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
