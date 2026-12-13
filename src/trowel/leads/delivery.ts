import { withinRetention } from './retention.ts'
import type { Context } from '../model.ts'

const sendTimeout = 10_000
const leaseTime = 60_000

export function receiver(endpoint: string): URL | null {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      url.href.includes('?') || url.href.includes('#')) return null
  const host = url.hostname
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ||
      /\.(?:localhost|local|internal|home\.arpa|onion)$/.test(host)) return null
  return url
}

export function expire(ctx: Context, releaseId: string, id: string, now: number): D1PreparedStatement {
  return ctx.db.prepare(`
    UPDATE lead_attempts SET outcome = 'uncertain', failure = 'lease_expired'
    WHERE release_id = ? AND lead_id = ? AND outcome = 'sending' AND expires_at <= ?
  `).bind(releaseId, id, now)
}

interface Payload {
  deliveryId: string
  email: string
  marketing: number
  synthetic: number
  endpoint: string
}

interface Result {
  outcome: 'delivered' | 'rejected' | 'uncertain'
  failure: string | null
  httpStatus: number | null
}

async function send(payload: Payload, expiresAt: number): Promise<Result> {
  const url = receiver(payload.endpoint)
  if (!url) return { outcome: 'rejected', failure: 'destination_invalid', httpStatus: null }
  if (expiresAt - Date.now() <= sendTimeout) {
    return { outcome: 'uncertain', failure: 'lease_expired', httpStatus: null }
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(sendTimeout),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': payload.deliveryId },
      body: JSON.stringify({
        email: payload.email, marketing: !!payload.marketing, synthetic: !!payload.synthetic
      })
    })
    void response.body?.cancel().catch(() => {})
    if (response.ok) return { outcome: 'delivered', failure: null, httpStatus: response.status }
    const outcome = response.status === 408 || response.status >= 500 ? 'uncertain' : 'rejected'
    return { outcome, failure: 'http', httpStatus: response.status }
  } catch {
    return { outcome: 'uncertain', failure: 'network', httpStatus: null }
  }
}

export async function deliver(ctx: Context, releaseId: string, id: string, eventKey: string): Promise<void> {
  const now = Date.now()
  const expiresAt = now + leaseTime
  const [ , claim, data ] = await ctx.db.batch<{ id: number } | Payload>([
    expire(ctx, releaseId, id, now),
    ctx.db.prepare(`
      INSERT INTO lead_attempts (release_id, lead_id, event_key, actor, started_at, expires_at, outcome)
      SELECT r.release_id, r.id, ?, ?, ?, ?, 'sending'
      FROM lead_receipts r JOIN lead_destinations d
        ON d.release_id = r.release_id AND d.id = r.destination_id
      WHERE r.release_id = ? AND r.id = ? AND r.erased_at IS NULL AND d.enabled = 1 AND ${withinRetention}
        AND NOT EXISTS (
          SELECT 1 FROM lead_attempts WHERE lead_id = r.id AND outcome IN ('sending', 'delivered')
        )
      ON CONFLICT (lead_id, event_key) DO NOTHING
      RETURNING id
    `).bind(eventKey, ctx.actor, ctx.now, expiresAt, releaseId, id, ctx.now),
    ctx.db.prepare(`
      SELECT r.delivery_id AS deliveryId, r.email, r.marketing, r.synthetic, d.endpoint
      FROM lead_receipts r JOIN lead_destinations d
        ON d.release_id = r.release_id AND d.id = r.destination_id
      WHERE r.release_id = ? AND r.id = ? AND r.erased_at IS NULL AND d.enabled = 1 AND ${withinRetention}
    `).bind(releaseId, id, ctx.now)
  ])
  const attempt = claim?.results[0]
  const payload = data?.results[0]
  if (!attempt || !('id' in attempt) || !payload || !('endpoint' in payload)) return

  const result = await send(payload, expiresAt)
  await ctx.db.prepare(`
    UPDATE lead_attempts SET outcome = ?, failure = ?, http_status = ?
    WHERE id = ? AND outcome = 'sending'
  `).bind(result.outcome, result.failure, result.httpStatus, attempt.id).run()
}
