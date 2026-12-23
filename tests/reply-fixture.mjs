// Only the network beyond the built Worker is simulated. serveHosted supplies
// disposable installation bindings, D1, and the normal mail verification stand-in.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { autonomousPolicy } from './agent-signing.mjs'
import { requestFixture, checks, assessment } from './hosted-worker.mjs'
import { manager, yes } from './delegated-qualification.mjs'

export const access = {scope:'trowel:lead:reply'}
export const intake = {scope:access.scope+' trowel:lead:read'}
export const answer = 'Thanks for asking. Trials are available.\nWhat start date would work for your team?'
export const sender = 'team@studio.example.invalid'

function resend() {
  const domain = randomUUID()
  const messages = [], notices = [], calls = []
  const edge = {
    messages, notices, calls,
    bindings:{MAIL_PROVIDER:'resend',MAIL_FROM:sender,TROWEL_REPLY_DOMAIN_ID:domain},
    domain:{id:domain,name:'studio.example.invalid',status:'verified',capabilities:{sending:'enabled'}},
    event:'sent',
    async fetch(request) {
      const {method,url} = request
      if (method==='POST' && url==='https://api.resend.com/emails') {
        const body = await request.clone().json()
        // The mail about a new request goes to the owner and leaves out the visitor.
        if (body.to[0]==='owner@example.invalid') {
          assert.doesNotMatch(body.text,/\S+@\S+/)
          notices.push(body)
          return Response.json({id:randomUUID()})
        }
      }
      calls.push([method,url])
      if (method==='GET' && url==='https://api.resend.com/domains/'+domain) {
        if (edge.verify) return edge.verify()
        return Response.json(edge.domain)
      }
      if (method==='POST' && url==='https://api.resend.com/emails') {
        const message = {delivery:request.headers.get('idempotency-key'),body:await request.json(),id:randomUUID()}
        messages.push(message)
        return edge.post ? edge.post(message) : Response.json({id:message.id})
      }
      const sent = messages.find(m=>url==='https://api.resend.com/emails/'+m.id)
      if (method==='GET' && sent) {
        return Response.json({...sent.body,id:sent.id,last_event:edge.event,...edge.override})
      }
      return new Response(null,{status:403})
    },
  }
  return edge
}

/** The company names external work, so answers go under policy alone. Without such a rule the owner is asked first. */
export const contactPolicy = () => {
  const policy = autonomousPolicy()
  policy.rules.push({id:'external',class:'external',do:'autonomous'})
  return policy
}

export async function fixture(t,wrangler,edge=resend(),policy=contactPolicy()) {
  const {messages,calls} = edge
  const site = await requestFixture(t,wrangler,edge)
  await site.adopt(policy)
  const {call,capture,cookie,request,origin,post,view} = site
  const {change} = checks(site)
  const {path} = assessment(site)
  const {prepare,submit} = manager(site)
  const target = async ({id,releaseId}) => {
    const {items} = await call('lead.requests',{releaseId},undefined,intake)
    const item = items.find(row=>row.id===id)
    assert.match(item.replyRef,/^reply-[a-f0-9]{32}$/)
    return {releaseId,replyRef:item.replyRef}
  }
  const status = (selection,code) => call('lead.reply_status',selection,code,access)
  const send = (args,code,auth=access) => call('lead.reply',args,code,auth)
  const plan = async item => {
    const selection = await target(item)
    const {version,precondition} = await status(selection)
    const args = {...selection,version,precondition,text:answer,idempotency_key:randomUUID()}
    return {selection,args,item}
  }
  const qualified = async email => {
    const item = await capture(email,false) // no marketing, measurement or handoff required
    assert.equal(item.receiver,null)
    await submit(await prepare(item,yes))
    return plan(item)
  }
  const suppress = async item => {
    const form = (await view(path(item))).match(/<form action="\/app\/leads\/suppress"[^>]*>([\s\S]*?)<\/form>/)?.[1]
    assert.ok(form)
    const fields = Object.fromEntries([...form.matchAll(/name="(\w+)" value="([^"]+)"/g)].map(m=>[m[1],m[2]]))
    assert.equal(fields.id,item.id)
    assert.equal(await change('suppress',fields),303)
  }
  const hold = async (args,auth=access) => {
    const id = await send(args,'approval_required',auth)
    const path = '/agents/api/approvals/'+id
    const {approval} = await (await request(origin+path,{headers:{cookie}})).json()
    const {revision,summary_sha256,summary} = approval
    assert.equal(approval.state,'pending')
    assert.equal(summary.target.id,args.replyRef)
    assert.deepEqual(summary.nativeTarget,{kind:'inquiry',id:args.replyRef})
    assert.equal(summary.text,args.text)
    assert.ok(summary.items.includes('Original release '+args.releaseId))
    assert.ok(!JSON.stringify(summary).includes('@'))
    return async (action='approve',expected=200) => {
      const response = await post(path+'/'+action,{revision,summary_sha256},{cookie})
      assert.equal(response.status,expected)
      const data = await response.json()
      return data.approval ?? data
    }
  }
  return {...site,edge,calls,messages,send,status,plan,target,qualified,suppress,hold}
}
