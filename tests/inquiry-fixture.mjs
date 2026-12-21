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
    const html = await (await request(page.url,{headers})).text()
    const key = html.match(/name="request" value="([^"]+)"/)[1]
    return {release:page.id,request:key,email:'buyer@example.invalid',consent:'on'}
  }
  async function submit(fields,headers={},status=200) {
    const response = await request(origin+'/lead/'+page.revision,{
      method:'POST',headers:{origin,...headers},body:new URLSearchParams(fields),
    })
    assert.equal(response.status,status)
    await response.body?.cancel()
  }
  return {...site,report,receipts,form,submit,selection}
}
