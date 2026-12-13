import { field, Invalid } from '../model.ts'
import type { Command, Context, Input, Release } from '../model.ts'
import { deliver, expire, receiver } from './delivery.ts'

function emailAddress(value: unknown): string {
  if (typeof value !== 'string' || value.length > 254 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Invalid('Check email')
  }
  const [local = '', domain, extra] = value.trim().split('@')
  if (!domain || extra !== undefined || local.length > 64 ||
      !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local) ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain)) {
    throw new Invalid('Check email')
  }
  return local + '@' + domain.toLowerCase()
}

async function capture(
  ctx: Context, releaseId: string, id: string, email: string, marketing: boolean, synthetic: boolean
): Promise<{ id: string }> {
  const receipt = await ctx.db.prepare(`
    INSERT INTO lead_receipts (id, release_id, destination_id, delivery_id, email, marketing, synthetic, captured_at)
    SELECT ?, release_id, destination_id, ?, ?, ?, ?, ? FROM lead_forms WHERE release_id = ?
    ON CONFLICT (id) DO NOTHING RETURNING id
  `).bind(id, crypto.randomUUID(), email, Number(marketing), Number(synthetic), ctx.now, releaseId)
    .first<{ id: string }>()
  if (receipt) return receipt
  if (synthetic) {
    const existing = await ctx.db.prepare(`
      SELECT id FROM lead_receipts WHERE release_id = ? AND id = ? AND synthetic = 1
    `).bind(releaseId, id).first<{ id: string }>()
    if (existing) return existing
  }
  throw new Invalid('Lead form unavailable', 409)
}

export async function formNotice(ctx: Context, release: Release): Promise<string> {
  const notice = await ctx.db.prepare('SELECT notice FROM lead_forms WHERE release_id = ?')
    .bind(release.id).first<string>('notice')
  if (notice === null) throw new Invalid('Lead form unavailable', 409)
  return notice
}

export async function accept(ctx: Context, release: Release, form: FormData): Promise<{ id: string }> {
  const emails = form.getAll('email')
  const consent = form.getAll('consent')
  const marketing = form.getAll('marketing')
  if (emails.length !== 1) throw new Invalid('Check email')
  if (consent.length !== 1 || consent[0] !== 'on') throw new Invalid('Processing consent required')
  if (marketing.length && (marketing.length !== 1 || marketing[0] !== 'on')) {
    throw new Invalid('Check marketing consent')
  }
  return capture(ctx, release.id, crypto.randomUUID(), emailAddress(emails[0]), !!marketing.length, false)
}

async function configure(ctx: Context, input: Input) {
  const releaseId = field(input, 'releaseId', 128)
  const destinationId = field(input, 'destinationId', 128)
  const notice = field(input, 'notice', 2000)
  const endpoint = await ctx.db.prepare(`
    SELECT endpoint FROM lead_destinations WHERE release_id = ? AND id = ? AND enabled = 1
  `).bind(releaseId, destinationId).first<string>('endpoint')
  if (!endpoint || !receiver(endpoint)) throw new Invalid('Lead destination unavailable', 409)

  const saved = await ctx.db.prepare(`
    INSERT INTO lead_forms (release_id, notice, destination_id)
    SELECT release_id, ?, id FROM lead_destinations WHERE release_id = ? AND id = ? AND enabled = 1
    ON CONFLICT (release_id) DO UPDATE SET destination_id = excluded.destination_id
    WHERE lead_forms.notice = excluded.notice
    RETURNING release_id AS releaseId
  `).bind(notice, releaseId, destinationId).first<{ releaseId: string }>()
  if (!saved) throw new Invalid('Destination unavailable or notice requires a new release', 409)
  return saved
}

const latestAttempt = `
  LEFT JOIN lead_attempts a ON a.id = (
    SELECT MAX(id) FROM lead_attempts WHERE lead_id = r.id
  )
`
const status = `
  CASE
    WHEN r.erased_at IS NOT NULL THEN 'erased'
    WHEN a.outcome = 'sending' AND a.expires_at <= ? THEN 'uncertain'
    ELSE COALESCE(a.outcome, 'captured')
  END
`

async function receiptStatus(ctx: Context, releaseId: string, id: string) {
  const now = Date.now()
  const receipt = await ctx.db.prepare(`
    SELECT r.id, r.delivery_id AS deliveryId, r.captured_at AS capturedAt, r.erased_at AS erasedAt,
      r.synthetic, ${status} AS status, a.http_status AS httpStatus,
      CASE WHEN a.outcome = 'sending' AND a.expires_at <= ? THEN 'lease_expired' ELSE a.failure END AS failure,
      EXISTS (
        SELECT 1 FROM lead_destinations d
        WHERE d.release_id = r.release_id AND d.id = r.destination_id AND d.enabled = 1
      ) AS destinationEnabled
    FROM lead_receipts r ${latestAttempt}
    WHERE r.release_id = ? AND r.id = ?
  `).bind(now, now, releaseId, id).first()
  if (!receipt) throw new Invalid('Lead receipt unavailable', 404)
  return receipt
}

async function deliveryStatus(ctx: Context, input: Input) {
  const releaseId = field(input, 'releaseId', 128)
  if (input.id !== undefined) return receiptStatus(ctx, releaseId, field(input, 'id', 128))
  const counts = { captured: 0, sending: 0, delivered: 0, rejected: 0, uncertain: 0, erased: 0 }
  const { results } = await ctx.db.prepare(`
    SELECT ${status} AS status, COUNT(*) AS count
    FROM lead_receipts r ${latestAttempt}
    WHERE r.release_id = ? AND r.synthetic = 0 GROUP BY status
  `).bind(Date.now(), releaseId).all<{ status: keyof typeof counts; count: number }>()
  for (const row of results) counts[row.status] = row.count
  return { releaseId, counts }
}

async function eventKey(input: Input, releaseId: string): Promise<string> {
  const key = field(input, 'key', 128)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([releaseId, key])))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function testLead(ctx: Context, input: Input) {
  const releaseId = field(input, 'releaseId', 128)
  const key = await eventKey(input, releaseId)
  const { id } = await capture(ctx, releaseId, 'test-' + key, 'lead-test@example.invalid', false, true)
  await deliver(ctx, releaseId, id, 'test-' + key)
  return receiptStatus(ctx, releaseId, id)
}

async function redeliver(ctx: Context, input: Input) {
  const releaseId = field(input, 'releaseId', 128)
  const id = field(input, 'id', 128)
  await deliver(ctx, releaseId, id, await eventKey(input, releaseId))
  return receiptStatus(ctx, releaseId, id)
}

async function erase(ctx: Context, input: Input) {
  const releaseId = field(input, 'releaseId', 128)
  const id = field(input, 'id', 128)
  await ctx.db.batch([
    expire(ctx, releaseId, id, Date.now()),
    ctx.db.prepare(`
      UPDATE lead_receipts
      SET email = NULL, marketing = NULL, destination_id = NULL, delivery_id = NULL, captured_at = NULL,
          erased_at = ?, erased_by = ?
      WHERE release_id = ? AND id = ? AND erased_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM lead_attempts WHERE lead_id = ? AND outcome = 'sending')
    `).bind(ctx.now, ctx.actor, releaseId, id, id)
  ])
  const receipt = await receiptStatus(ctx, releaseId, id)
  if (receipt.status !== 'erased') throw new Invalid('Delivery in progress. Retry erasure shortly.', 409)
  return receipt
}

export const commands: Record<string, Command> = {
  'lead.configure': configure,
  'lead.test': testLead,
  'lead.delivery_status': deliveryStatus,
  'lead.redeliver': redeliver,
  'lead.erase': erase
}
