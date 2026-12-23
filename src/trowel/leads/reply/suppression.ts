import { admitted } from './admission.ts'
import { notice } from '../form.ts'
import { Invalid, type Context, type Input } from '../../model.ts'
import { retainedNow, withinRetention } from '../retention.ts'
import { blockId, originRows, own, place, renewable } from '../stops/store.ts'
import { activeOwner } from '../window.ts'
import { commitOnce } from './checkpoint.ts'
import { mailbox } from './mail.ts'

// Match only the signed-in owner's selection. No endpoint accepts an address
// or allows an agent to clear suppression, even with qualification authority.
export async function suppress(ctx:Context, form:URLSearchParams) {
  const {releaseId,id,replyRef} = Object.fromEntries(form)
  if (form.size!==3 || !releaseId || !id || !replyRef) throw new Invalid('Check the request')
  await recordBlock(ctx,releaseId,replyRef,id)
  return releaseId
}

export async function suppressInquiry(ctx:Context,input:Input) {
  if (!ctx.replyAgent?.suppress || !ctx.replyAgent.key || !ctx.replyAgent.consent) {
    throw new Invalid('Delegated suppression authority required',403)
  }
  await recordBlock(ctx,String(input.releaseId),String(input.replyRef))
  return {status:'suppressed'}
}

// A complaint can arrive after retirement or disqualification. No send
// permission, sender configuration or positive fit decision is needed.
async function recordBlock(ctx:Context, releaseId:string, replyRef:string, id?:string) {
  const agent = id ? undefined : ctx.replyAgent
  const sponsor = agent?.sponsor ?? ctx.actor
  const query = `FROM lead_receipts r JOIN lead_reply_routes t ON t.lead_id=r.id AND t.release_id=r.release_id
    JOIN lead_reply_namespace n ON n.id=1
    WHERE r.release_id=? AND t.reference=? AND t.invalid=0
      AND r.erased_at IS NULL AND r.synthetic=0 AND ${agent ? retainedNow : withinRetention} AND ${activeOwner}
      AND ${agent ? `EXISTS (SELECT 1 FROM lead_forms f JOIN tw_releases l ON l.id=f.release_id
        WHERE f.release_id=r.release_id AND f.notice=? AND l.action<>'unpublish')` : 'r.id=?'}`
  const args = agent ? [releaseId,replyRef,sponsor,notice] : [releaseId,replyRef,ctx.now,sponsor,id]
  const row = await ctx.db.prepare('SELECT n.salt,r.email,r.captured_at AS capturedAt '+query).bind(...args)
    .first<{salt:string,email:string,capturedAt:string}>()
  if (!row || !mailbox(row.email)) throw new Invalid('Address unavailable',409)
  const audit = agent ? [agent.agentId,sponsor,agent.operationId,'trowel.lead.suppress',agent.consent] : []
  const block = await blockId(row.salt,row.email), stoppedAt = Date.now()
  const saved = ctx.db.prepare(`INSERT INTO lead_reply_suppressions(digest,recorded_at,actor)
    SELECT ?,${place},? ${query} AND r.email=? AND n.salt=? ${agent ? 'AND '+admitted : ''}
    ON CONFLICT(digest) DO UPDATE SET recorded_at=excluded.recorded_at,actor=excluded.actor WHERE ${renewable}`)
    .bind(block,stoppedAt,ctx.actor,...args,row.email,row.salt,...audit,Date.parse(row.capturedAt))
  await commitOnce(ctx,saved,'Already suppressed or unavailable. Refresh Requests.',
    [originRows(ctx,[{block,email:row.email,stoppedAt,source:own}])])
}
