// A live page whose form asks a question and a number, visitors who write, and an agent that asks the owner once.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { autonomousPolicy } from './agent-signing.mjs'
import { access, contactPolicy, fixture, intake } from './reply-fixture.mjs'
import { step } from './hosted-worker.mjs'

export const words = 'Yes, trials are available.\nWhich week suits you?'
export const form = {question:'What would you like to know?',telephone:'We call only about this request.'}

export async function asked(t, policy=autonomousPolicy(), wrangler) {
  const site = await fixture(t,wrangler,undefined,policy)
  const {call,request,origin,cookie,post,page,database,adopt} = site
  /** A new version of the page, with what its form asks. */
  const publish = async (previous,asks) => {
    await adopt(contactPolicy())
    const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
    const {revision} = await call('change.propose',{...step('change.propose'),observationId,previous:previous.revision,form:asks})
    const next = await call('release.publish',{revisionId:revision.id,expected:previous.id,operation:revision.id})
    await adopt(policy)
    return next
  }
  const live = await publish(page,form)
  /** Sends the form. With `request` the same open form is sent again. */
  const write = async (email,{request:key,...fields}={}) => {
    const html = await (await request(live.url)).text()
    const sent = key ?? html.match(/name="request" value="([^"]+)"/)[1]
    const body = new URLSearchParams({release:live.id,request:sent,email,consent:'on',...fields})
    assert.equal((await request(origin+'/lead/'+live.revision,{method:'POST',headers:{origin},body})).status,200)
    const {items} = await call('lead.requests',{releaseId:live.id},undefined,intake)
    const {id} = await (await database()).prepare('SELECT id FROM lead_receipts WHERE email=? ORDER BY captured_at DESC').bind(email).first()
    const {replyRef} = items.find(item=>item.id===id)
    return {id,request:sent,releaseId:live.id,selection:{releaseId:live.id,replyRef}}
  }
  const status = (item,code) => call('lead.reply_status',item.selection,code,access)
  const args = async (item,text=words) => {
    const {version,precondition} = await status(item)
    return {...item.selection,version,precondition,text,idempotency_key:randomUUID()}
  }
  const propose = (input,code) => call('lead.propose_reply',input,code,access)
  const open = (id,as=cookie) => request(origin+'/agents/approvals/'+id,{headers:{cookie:as}})
  const decide = async (id,action='approve',extra={}) => {
    const path = '/agents/api/approvals/'+id
    const {approval} = await (await request(origin+path,{headers:{cookie}})).json()
    const response = await post(path+'/'+action,{revision:approval.revision,summary_sha256:approval.summary_sha256,...extra},{cookie})
    return {status:response.status,...await response.json()}
  }
  const stored = async id => (await (await database()).prepare('SELECT saved FROM agent_door_approvals WHERE id=?').bind(id).first()).saved
  const decisions = async item => (await (await database()).prepare('SELECT version,decision,sponsor,agent_id AS agent FROM lead_qualifications WHERE lead_id=?').bind(item.id).all()).results
  return {...site,live,publish,write,status,args,propose,open,decide,stored,decisions}
}
