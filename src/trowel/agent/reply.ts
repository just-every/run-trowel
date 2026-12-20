import { ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { prepared } from '../leads/reply/status.ts'
import { footer, subject, type ReplyMail } from '../leads/reply/mail.ts'
import type { Input } from '../model.ts'

export const replyScope = 'trowel:lead:reply'
export const isReply = (name:string) => name==='lead.reply' || name==='lead.reply_status'

export async function replyTarget(input:Input,ctx:ToolContext) {
  const row = await ctx.db.prepare('SELECT reference FROM lead_reply_routes WHERE release_id=? AND reference=?')
    .bind(input.releaseId,input.replyRef).first<{reference:string}>()
  if (!row) throw new ToolRefusal('record_unavailable','Check the original release and reply reference.')
  return {kind:'inquiry',id:row.reference}
}

export async function replySummary(input:Input,ctx:ToolContext,mail?:ReplyMail) {
  await prepared(ctx.db,input,ctx.person.id,mail)
  return {target:{id:String(input.replyRef)}, items:[
    'One email to the original submitter · Resend · Cannot be recalled',
    'Original release '+input.releaseId, 'fit-v1 version '+input.version,
    'Selection '+input.precondition, subject, String(input.text), footer,
  ]}
}
