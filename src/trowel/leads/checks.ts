import { field, type Context, type Input } from '../model.ts'
import { confirmationPrefix, currentAttempt, latestEvent, optedIn } from './state.ts'
import { withinRetention } from './retention.ts'

// Only an independently staged check can supply the outcome. Resolve the
// opaque reference and compare both history positions in the write itself.
export const usableCheck = `c.latest=${latestEvent} AND c.expires_at>?
  AND EXISTS (SELECT 1 FROM oa_operators WHERE id=c.verifier AND role='owner' AND status='active')
  AND EXISTS (SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')
  AND c.outcome IN ('received','not_received') AND a.outcome='uncertain'
  AND a.release_id=r.release_id AND r.delivery_id IS NOT NULL`

export async function confirm(ctx: Context, input: Input) {
  const reference = field(input,'attemptRef',64)
  const saved = await ctx.db.prepare(`INSERT INTO lead_attempts
      (release_id,lead_id,event_key,actor,started_at,expires_at,outcome)
    SELECT r.release_id,r.id,? || a.id,?,?,0,
      CASE c.outcome WHEN 'received' THEN 'delivered' ELSE 'rejected' END
    FROM lead_checks c
    JOIN lead_attempts original ON original.id=c.attempt
    JOIN lead_receipts r ON r.id=original.lead_id
    ${currentAttempt}
    JOIN lead_destinations d ON d.release_id=r.release_id AND d.id=r.destination_id
    WHERE c.reference=? AND c.attempt=a.id AND ${usableCheck}
      AND r.erased_at IS NULL AND ${withinRetention} AND ${optedIn}
    RETURNING outcome`).bind(confirmationPrefix,ctx.actor,ctx.now,reference,Date.parse(ctx.now),
      ctx.confirmationSponsor ?? null,ctx.now,ctx.requestReceiver ?? null).first<{outcome:string}>()
  if (!saved) return { status:'held', next:'read_requests' }
  return { status:saved.outcome, confirmation:saved.outcome==='delivered' ? 'received' : 'not_received' }
}
