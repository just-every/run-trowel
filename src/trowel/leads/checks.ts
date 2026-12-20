import { field, type Context, type Input } from '../model.ts'
import { confirmationPrefix, currentAttempt, latestEvent, optedIn } from './state.ts'
import { retentionDeadline, withinRetention } from './retention.ts'
import { activeOwner } from './window.ts'

// A v0.1.17 check can have an expiry later than retention. Never derive
// availability from today's company setting or return that later timestamp.
export const checkDeadline = `MIN(c.expires_at,${retentionDeadline})`
export const currentCheck = `c.latest=${latestEvent} AND ${checkDeadline}>?
  AND EXISTS (SELECT 1 FROM oa_operators WHERE id=c.verifier AND role='owner' AND status='active')
  AND c.outcome IN ('received','not_received') AND a.outcome='uncertain'
  AND a.release_id=r.release_id AND r.delivery_id IS NOT NULL`

// Only an independently staged check can supply the outcome. Resolve the
// opaque reference and compare both history positions in the write itself.
export const usableCheck = `${currentCheck} AND ${activeOwner}`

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
