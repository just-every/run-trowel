import { ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { prepared } from '../leads/reply/status.ts'
import { footer, requestTime, subject, type ReplyMail } from '../leads/reply/mail.ts'
import type { Input } from '../model.ts'

export const replyScope = 'trowel:lead:reply'
export const recoveryScope = 'trowel:lead:recover'
export const suppressionScope = 'trowel:lead:suppress'
export function replyPermission(name:string) {
  if (name==='lead.reply' || name==='lead.reply_status') return replyScope
  if (name==='lead.suppress') return suppressionScope
  if (name==='lead.reply_history') return recoveryScope
}

// Every answer goes to somebody who wrote to the company first, so there is one
// kind. Give it a new name when what a lasting yes allows grows. Without a
// sender nothing can leave and there is nothing to ask the owner.
const inquiryReply = 'trowel.inquiry-reply'
export const replyStanding = (mail?:ReplyMail) => ({
  words:{[inquiryReply]:'Agents may answer people who sent a request through one of our pages, once the request is marked as qualified. One answer for each request, and never to somebody who told us to stop.'},
  kind:() => mail ? inquiryReply : null,
})

export function replyContext(name:string,ctx:ToolContext,mail?:ReplyMail,missing:string[]=[]) {
  const suppress = ctx.scopes.includes(suppressionScope)
  const permission = replyPermission(name)
  if (name==='lead.requests' ? !suppress && !ctx.scopes.includes(replyScope) :
      !permission || !ctx.scopes.includes(permission)) return {}
  return {replyAgent:{
    sponsor:ctx.person.id,agentId:ctx.agent.id,operationId:ctx.operationId,
    key:ctx.idempotencyKey,consent:ctx.consent,suppress,reads:ctx.scopes.includes(replyScope),recover:ctx.scopes.includes(recoveryScope),
    ...(permission===replyScope && {mail,missing,standing:ctx.standing}),
  }}
}

export async function replyTarget(input:Input,ctx:ToolContext) {
  const row = await ctx.db.prepare('SELECT reference FROM lead_reply_routes WHERE release_id=? AND reference=?')
    .bind(input.releaseId,input.replyRef).first<{reference:string}>()
  if (!row) throw new ToolRefusal('record_unavailable','Check the original release and reply reference.')
  return {kind:'inquiry',id:row.reference}
}

export async function replySummary(input:Input,ctx:ToolContext,mail?:ReplyMail) {
  const {result,row} = await prepared(ctx.db,input,ctx.person.id,mail,ctx.scopes.includes(recoveryScope))
  // The answer goes in `text`, apart from the labels, so that it is shown word for word.
  return {target:{id:String(input.replyRef)}, text:String(input.text), items:[
    // Several people can wait for the same words. Requests lists the address beside this time. The approval keeps no address.
    'Answers the request of '+requestTime(row.capturedAt!)+' · Requests shows who sent it',
    ...(result.attempt ? ['New attempt after '+result.disposition+' on attempt '+result.attempt] : []),
    'One email to the original submitter · '+(mail?.via ?? 'Resend')+' · Cannot be recalled',
    'Original release '+input.releaseId, 'fit-v1 version '+input.version,
    'Selection '+input.precondition, subject, footer,
  ]}
}
