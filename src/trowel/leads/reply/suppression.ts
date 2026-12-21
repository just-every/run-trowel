import { admitted } from './admission.ts'
import { notice } from '../form.ts'
import { Invalid, type Context, type Input } from '../../model.ts'
import { digest } from '../../revisions.ts'
import { retainedNow, withinRetention } from '../retention.ts'
import { activeOwner } from '../window.ts'
import { commitOnce } from './checkpoint.ts'
import { mailbox } from './mail.ts'

export const blockId = (salt:string,email:string) => digest(JSON.stringify(['reply',salt,email.toLowerCase()]))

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
  const row = await ctx.db.prepare('SELECT n.salt,r.email '+query).bind(...args).first<{salt:string,email:string}>()
  if (!row || !mailbox(row.email)) throw new Invalid('Address unavailable',409)
  const audit = agent ? [agent.agentId,sponsor,agent.operationId,'trowel.lead.suppress',agent.consent] : []
  const saved = ctx.db.prepare(`INSERT INTO lead_reply_suppressions(digest,recorded_at,actor)
    SELECT ?,?,? ${query} AND r.email=? AND n.salt=? ${agent ? 'AND '+admitted : ''}
    ON CONFLICT DO NOTHING`)
    .bind(await blockId(row.salt,row.email),Date.now(),ctx.actor,...args,row.email,row.salt,...audit)
  await commitOnce(ctx,saved,'Already suppressed or unavailable. Refresh Requests.')
}

export async function suppressed(ctx:Context, rows:{email:string}[]) {
  if (!rows.length) return []
  const {salt} = (await ctx.db.prepare('SELECT salt FROM lead_reply_namespace WHERE id=1').first<{salt:string}>())!
  const ids = await Promise.all(rows.map(row=>blockId(salt,row.email ?? '')))
  const blocks = await ctx.db.prepare('SELECT digest FROM lead_reply_suppressions WHERE digest IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(ids)).all<{digest:string}>()
  const held = new Set(blocks.results.map(row=>row.digest))
  return ids.map(id=>held.has(id))
}
