import { field, Invalid, type Context } from '../model.ts'
import { release } from '../publishing.ts'
import { expire } from './delivery.ts'
import { confirmation, confirmationPrefix, currentAttempt, latestEvent, optedIn, status } from './state.ts'
import { eraseLead, expireLeads, withinRetention } from './retention.ts'

export async function inbox(ctx: Context, releaseId: string, page: number, receipt: string | null = null) {
  const publication = await release(ctx, releaseId)
  await expireLeads(ctx)
  const { results } = await ctx.db.prepare(`SELECT r.id,r.email,r.captured_at AS capturedAt,r.marketing,
      ${status} AS delivery, ${confirmation} AS confirmation, CASE WHEN a.event_key GLOB '${confirmationPrefix}*'
        THEN substr(a.event_key, length('${confirmationPrefix}')+1) ELSE a.id END AS attempt,
      a.started_at AS started,
      ${latestEvent} AS latest, a.actor, d.endpoint, r.delivery_id AS deliveryId, (${optedIn}) AS available
    FROM lead_receipts r ${currentAttempt}
    LEFT JOIN lead_destinations d ON d.release_id=r.release_id AND d.id=r.destination_id
    WHERE r.release_id=? AND r.erased_at IS NULL AND r.synthetic=0 AND ${withinRetention}
      AND (? IS NULL OR r.id=?)
    ORDER BY r.captured_at DESC,r.id LIMIT 51 OFFSET ?`)
    .bind(Date.now(), ctx.requestReceiver ?? null, releaseId, ctx.now, receipt, receipt, (page-1)*50)
    .all<{id:string,email:string,capturedAt:string,marketing:number,delivery:string,
      confirmation:string|null,attempt:number|string|null,latest:number|null,started:string|null,actor:string|null,
      endpoint:string|null,deliveryId:string|null,available:number|null}>()
  return { publication: publication.body, results:results.slice(0,50), more: results.length > 50 }
}

export async function reconcile(ctx: Context, form: URLSearchParams) {
  const fields = ['releaseId','id','attempt','latest','outcome']
  if (form.size !== fields.length || fields.some(name => !form.get(name))) throw new Invalid('Check confirmation')
  const input = Object.fromEntries(form)
  const releaseId = field(input, 'releaseId', 128)
  const id = field(input, 'id', 128)
  const valid = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
  if (!valid(input.attempt) || !valid(input.latest) ||
      !['received','not_received'].includes(input.outcome)) throw new Invalid('Check processor outcome')

  // Compare both the uncertain attempt and the head of the history. An old
  // form must never decide a new retry, even on the same delivery ID.
  const save = ctx.db.prepare(`INSERT INTO lead_attempts
      (release_id,lead_id,event_key,actor,started_at,expires_at,outcome)
    SELECT r.release_id,r.id,? || a.id,?,?,0,?
    FROM lead_receipts r ${currentAttempt}
    JOIN lead_destinations d ON d.release_id=r.release_id AND d.id=r.destination_id
    WHERE r.release_id=? AND r.id=? AND r.erased_at IS NULL AND r.delivery_id IS NOT NULL
      AND ${withinRetention} AND ${optedIn}
      AND a.release_id=r.release_id AND a.id=? AND a.outcome='uncertain' AND ${latestEvent}=?
    RETURNING id`).bind(confirmationPrefix, ctx.actor, ctx.now, input.outcome === 'received' ? 'delivered' : 'rejected',
      releaseId, id, ctx.now, ctx.requestReceiver ?? null, Number(input.attempt), Number(input.latest))
  const [, saved] = await ctx.db.batch([expire(ctx, releaseId, id, Date.now()), save])
  if (!saved.results.length) throw new Invalid('Confirmation unavailable. Reopen Requests and check the latest attempt and receiver.', 409)
  return releaseId
}

export async function eraseFromInbox(ctx: Context, input: Record<string,string>) {
  const releaseId = field(input, 'releaseId', 128)
  await eraseLead(ctx, releaseId, field(input, 'id', 128))
  return releaseId
}
