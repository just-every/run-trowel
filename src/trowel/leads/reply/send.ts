import { Invalid, type Context, type Input } from '../../model.ts'
import { digest } from '../../revisions.ts'
import { notice } from '../form.ts'
import { retainedNow } from '../retention.ts'
import { activeOwner } from '../window.ts'
import { commitOnce } from './checkpoint.ts'
import { lease } from './mail.ts'
import { prepared, source } from './status.ts'
import { admitted } from './admission.ts'

export async function reply(ctx:Context, input:Input) {
  const agent = ctx.replyAgent
  if (!agent?.key || !agent.consent) throw new Invalid('Delegated reply authority required',403)
  const {sponsor,agentId,operationId,mail} = agent
  const {row,email,sender,block,answer} = await prepared(ctx.db,input,sponsor,mail,agent.recover)
  if (!mail || !sender || !await mail.verified()) return {disposition:'sender_unavailable',delivery:'unconfirmed'}
  if (!email || !block) throw new Invalid('Address unavailable',409)

  const hash = await digest(agent.key)
  const now = Date.now(), id = crypto.randomUUID()
  // One durable claim per original receipt across keys, assessment edits,
  // restarts, sponsor changes and timeouts. A lease expiry never unlocks it.
  const claim = ctx.db.prepare(`INSERT INTO lead_replies
      (lead_id,version,operation_id,sponsor,agent_id,call_hash,started_at,delivery_id,sender_ref,answer_hash,disposition)
    SELECT r.id,q.version,?,?,?,?,?,?,?,?,'sending' ${source}
    WHERE t.release_id=? AND t.reference=? AND t.invalid=0 AND r.email=? AND r.erased_at IS NULL
      AND f.notice=? AND original.action<>'unpublish' AND live.action<>'unpublish' AND route.current_id=?
      AND q.criterion='fit-v1' AND q.version=? AND q.decision='qualified' AND ${retainedNow}
      AND n.salt=? AND NOT EXISTS (SELECT 1 FROM lead_reply_suppressions WHERE digest=?)
      AND ${activeOwner} AND ${admitted}
      AND NOT EXISTS (SELECT 1 FROM lead_reply_history WHERE lead_id=r.id AND call_hash=?)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM lead_replies WHERE lead_id=r.id AND delivery_id=?))
    ON CONFLICT(lead_id) DO UPDATE SET
      version=excluded.version,operation_id=excluded.operation_id,sponsor=excluded.sponsor,
      agent_id=excluded.agent_id,call_hash=excluded.call_hash,started_at=excluded.started_at,
      delivery_id=excluded.delivery_id,sender_ref=excluded.sender_ref,answer_hash=excluded.answer_hash,
      disposition='sending',refused_status=NULL,retry_at=NULL,attempt=lead_replies.attempt+1
    WHERE lead_replies.delivery_id=? AND lead_replies.disposition=? AND lead_replies.provider_id IS NULL
      AND lead_replies.refused_status=? AND lead_replies.retry_at=? AND lead_replies.answer_hash=?
      AND lead_replies.retry_at<=unixepoch('subsec')*1000 AND lead_replies.call_hash<>excluded.call_hash`)
    .bind(operationId,sponsor,agentId,hash,now,id,sender,answer,input.releaseId,input.replyRef,email,notice,row.currentId,
      input.version,row.salt,block,sponsor,agentId,sponsor,operationId,'trowel.lead.reply',agent.consent,
      hash,row.deliveryId,row.deliveryId,row.deliveryId,row.disposition,row.refusedStatus,row.retryAt,row.answerHash)
  await commitOnce(ctx,claim,'Reply authority or request changed. Check lead.reply_status.')

  const outcome = Date.now()-now < lease/2 ? await mail.send(id,email,input.text as string)
    : {disposition:'uncertain',providerId:null}
  const saved = await ctx.db.prepare(`UPDATE lead_replies SET disposition=?, provider_id=?, refused_status=?, retry_at=?
    WHERE delivery_id=? AND disposition='sending' AND started_at>? RETURNING disposition`)
    .bind(outcome.disposition,outcome.providerId,outcome.refusedStatus ?? null,outcome.retryAt ?? null,
      id,Date.now()-lease).first<string>('disposition')
  return {disposition:saved ?? 'uncertain',delivery:'unconfirmed'}
}
