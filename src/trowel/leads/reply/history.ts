import { Invalid, type Context, type Input } from '../../model.ts'
import { activeOwner } from '../window.ts'
import { retainedNow } from '../retention.ts'
import { disposition } from './status.ts'

// Read exactly one saved result, including after another manager recovered it.
export async function replyHistory(ctx:Context,input:Input) {
  if (!ctx.replyAgent?.recover) throw new Invalid('Recovery authority required',403)
  const row = await ctx.db.prepare(`SELECT a.attempt,a.version,a.call_hash AS callHash,
      a.started_at AS started,a.disposition
    FROM lead_reply_routes t JOIN lead_receipts r ON r.id=t.lead_id AND r.release_id=t.release_id
    JOIN (
      SELECT lead_id,attempt,version,call_hash,started_at,disposition FROM lead_replies
      UNION ALL SELECT lead_id,attempt,version,call_hash,started_at,disposition FROM lead_reply_history
    ) a ON a.lead_id=r.id
    WHERE t.release_id=? AND t.reference=? AND t.invalid=0 AND r.synthetic=0
      AND r.erased_at IS NULL AND ${retainedNow} AND ${activeOwner} AND a.attempt=?`)
    .bind(input.releaseId,input.replyRef,ctx.replyAgent.sponsor,input.attempt)
    .first<{attempt:number,version:number,callHash:string,started:number,disposition:string}>()
  if (!row) return {record:null}
  const {started,...receipt} = row
  return {record:{...receipt,startedAt:new Date(started).toISOString(),
    disposition:disposition(row.disposition,started,Date.now())}}
}
