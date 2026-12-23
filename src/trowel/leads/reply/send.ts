import { Invalid, type Context, type Input } from '../../model.ts'
import { digest } from '../../revisions.ts'
import { notice } from '../form.ts'
import { retainedNow } from '../retention.ts'
import { activeOwner } from '../window.ts'
import { approvedFit } from '../qualification.ts'
import { claimed, commitOnce } from './checkpoint.ts'
import { learnStop } from '../stops/store.ts'
import { lease, type ReplyMail, type Sent } from './mail.ts'
import { prepared, source } from './status.ts'
import { admitted } from './admission.ts'
import { held } from './hold.ts'

const kept = `lead_id,version,operation_id,sponsor,agent_id,call_hash,started_at,delivery_id,sender_ref,
  disposition,answer_hash,refused_status,retry_at,attempt`

// The relay said nothing left, for a reason only the company can settle. The
// inquiry keeps its one answer, so put back the attempt that stood before.
const release = (db:D1Database, id:string) => db.batch([
  db.prepare(`INSERT OR REPLACE INTO lead_replies(${kept}) SELECT ${kept} FROM lead_reply_history
    WHERE (lead_id,attempt) IN (SELECT lead_id,attempt-1 FROM lead_replies WHERE delivery_id=? AND disposition='sending')`).bind(id),
  db.prepare("DELETE FROM lead_replies WHERE delivery_id=? AND disposition='sending'").bind(id),
  db.prepare('DELETE FROM lead_reply_history WHERE delivery_id IN (SELECT delivery_id FROM lead_replies)'),
])

/** The approver who is an owner here. Only their yes can also say that a request fits. */
async function decidingOwner(db:D1Database, approvers:string[]=[]) {
  for (const id of approvers) if (await db.prepare(`SELECT 1 WHERE ${activeOwner}`).bind(id).first()) return id
  throw new Invalid('Only the owner can decide this, on the approval page of this exact call, and company policy lets it run without asking them. Record their decision with trowel.lead.qualify, then use trowel.lead.reply.',409)
}

export const reply = (ctx:Context, input:Input) => answerOnce(ctx,input,false)

/** For a request nobody has assessed. The owner's yes to the words records that it fits and sends them, or does neither. */
export const proposeReply = (ctx:Context, input:Input) => answerOnce(ctx,input,true)

async function answerOnce(ctx:Context, input:Input, proposed:boolean) {
  const agent = ctx.replyAgent
  if (!agent?.key || !agent.consent) throw new Invalid('Delegated reply authority required',403)
  const {sponsor,agentId,operationId,mail,key} = agent
  // A lasting yes that was taken back while the sender was checked stops the claim.
  const lasting = agent.standing ?? {sql:'1',values:[]}
  return sendOnce(ctx,input,{sponsor,agentId,operationId,mail,key,recover:agent.recover,proposed,
    decides:()=>decidingOwner(ctx.db,agent.approvers),
    gate:{sql:`${admitted} AND ${lasting.sql}`,values:[agentId,sponsor,operationId,
      'trowel.lead.'+(proposed ? 'propose_reply' : 'reply'),agent.consent,...lasting.values]}})
}

export interface Sending {
  sponsor:string, agentId:string, operationId:string, key:string, mail?:ReplyMail, recover?:boolean, proposed:boolean
  /** Whose yes also says that the request fits, when nobody has decided that. */
  decides():Promise<string>|string
  /** What must still hold in the moment of the claim, beside everything that is true of the request. */
  gate:Readonly<{sql:string, values:readonly unknown[]}>
  closing?:string
}

/** The one way an answer leaves, whoever wrote it. */
export async function sendOnce(ctx:Context, input:Input, sending:Sending) {
  const {sponsor,agentId,operationId,mail,proposed,gate} = sending
  const {row,email,sender,block,answer} = await prepared(ctx.db,input,sponsor,mail,sending.recover,proposed)
  if (!email || !block) throw new Invalid('Address unavailable',409)
  const owner = proposed && mail ? await sending.decides() : null
  const ready = mail && sender ? await mail.ready(email) : null
  if (!mail || !sender || !ready) return {disposition:'sender_unavailable',delivery:'unconfirmed'}
  if (ready.standing!=='allowed') {
    if (ready.standing==='opted_out') await learnStop(ctx,email,ready.optedOutAt)
    throw held(ready,row.capturedAt!)
  }

  const hash = await digest(sending.key)
  const now = Date.now(), id = crypto.randomUUID()
  // One durable claim per original receipt across keys, assessment edits,
  // restarts, sponsor changes and timeouts. A lease expiry never unlocks it.
  const claim = ctx.db.prepare(`INSERT INTO lead_replies
      (lead_id,version,operation_id,sponsor,agent_id,call_hash,started_at,delivery_id,sender_ref,answer_hash,disposition)
    SELECT r.id,q.version,?,?,?,?,?,?,?,?,'sending' ${source}
    WHERE t.release_id=? AND t.reference=? AND t.invalid=0 AND r.email=? AND r.resent=? AND r.erased_at IS NULL
      AND f.notice=? AND original.action<>'unpublish' AND live.action<>'unpublish' AND route.current_id=?
      AND q.criterion='fit-v1' AND q.version=? AND q.decision='qualified' AND ${retainedNow}
      AND n.salt=? AND NOT EXISTS (SELECT 1 FROM lead_reply_suppressions WHERE digest=?)
      AND ${activeOwner} AND ${gate.sql}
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
    .bind(operationId,sponsor,agentId,hash,now,id,sender,answer,input.releaseId,input.replyRef,email,row.resent,notice,row.currentId,
      row.version+(owner ? 1 : 0),row.salt,block,sponsor,...gate.values,hash,row.deliveryId,row.deliveryId,row.deliveryId,row.disposition,row.refusedStatus,row.retryAt,row.answerHash)
  const conflict = 'Reply authority or request changed. Check lead.reply_status.'
  // The decision and the claim it opens stand or fall together.
  if (owner) await commitOnce(ctx,approvedFit(ctx.db,String(input.releaseId),String(input.replyRef),row.version,owner,now),conflict,[claim,claimed(ctx.db)])
  else await commitOnce(ctx,claim,conflict)

  const outcome: Sent = Date.now()-now < lease/2 ? await mail.send(id,email,input.text as string,sending.closing)
    : {disposition:'uncertain',providerId:null}
  if (outcome.disposition==='not_sent') {
    await release(ctx.db,id)
    return {disposition:'not_sent',delivery:'unconfirmed',reason:outcome.reason}
  }
  const saved = await ctx.db.prepare(`UPDATE lead_replies SET disposition=?, provider_id=?, refused_status=?, retry_at=?
    WHERE delivery_id=? AND disposition='sending' AND started_at>? RETURNING disposition`)
    .bind(outcome.disposition,outcome.providerId,outcome.refusedStatus ?? null,outcome.retryAt ?? null,
      id,Date.now()-lease).first<string>('disposition')
  if (outcome.reason==='opted_out') await learnStop(ctx,email,null)
  return {disposition:saved ?? 'uncertain',delivery:'unconfirmed',...(outcome.reason && {reason:outcome.reason}),
    ...(outcome.limit && {limit:outcome.limit,...(outcome.retryAt && {retryAfter:new Date(outcome.retryAt).toISOString()})})}
}
