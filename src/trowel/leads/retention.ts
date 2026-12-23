import { invalidateTransfersStatements, redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { heldCallErasure } from '../../modules/agent-door/index.ts'
import { lease } from './reply/mail.ts'
import { Invalid, type Context } from '../model.ts'

// The shorter of the notice's 30-day maximum and the policy of the
// destination selected at capture. A missing destination still has a limit.
const retainedAt = (time:string) => `julianday(r.captured_at) >
  julianday(${time}) - MIN(30, COALESCE((SELECT d.retention_days FROM lead_destinations d
  WHERE d.release_id=r.release_id AND d.id=r.destination_id),30))`
export const withinRetention = retainedAt('?')
export const retainedNow = retainedAt("'now'")

// For checks joined to the captured destination. Round Julian date conversion
// to the nearest millisecond before imposing the same retention limit.
export const retentionDeadline = `(CAST(ROUND((julianday(r.captured_at)-2440587.5)*86400000) AS INTEGER)
  + MIN(30,d.retention_days)*86400000)`

const redact = `UPDATE lead_receipts AS r SET
  email=NULL, marketing=NULL, destination_id=NULL, delivery_id=NULL, captured_at=NULL,
  question=NULL, telephone=NULL,
  erased_at=?, erased_by=?`

async function journal(ctx: Context) {
  return [...await redactionStatements(ctx.db), ...await invalidateTransfersStatements(ctx.db)]
}

export async function eraseLead(ctx: Context, releaseId: string, id: string) {
  const existing = await ctx.db.prepare(`SELECT r.erased_at,r.email,r.telephone,t.reference FROM lead_receipts r
    LEFT JOIN lead_reply_routes t ON t.lead_id=r.id WHERE r.release_id=? AND r.id=?`)
    .bind(releaseId, id).first<{erased_at: string | null, email: string | null, telephone: string | null, reference: string | null}>()
  if (!existing) throw new Invalid('Lead receipt unavailable', 404)
  if (existing.erased_at) return
  // What names this person in calls that wait for approval and in saved answers. An answer names them by its reference alone.
  // Text shorter than a number would select other people's calls. The references find those that show the question.
  const number = (existing.telephone ?? '').replace(/\D/g, '').length >= 6 ? existing.telephone : null
  const named = [id, existing.email, number, existing.reference].filter(value => value !== null)
  const now = Date.parse(ctx.now)
  const expire = ctx.db.prepare(`UPDATE lead_attempts SET outcome='uncertain', failure='lease_expired'
    WHERE lead_id=? AND outcome='sending' AND expires_at<=?`).bind(id, now)
  const guard = ctx.db.prepare(`INSERT INTO rer_erasure_guard(value)
    SELECT CASE WHEN EXISTS (SELECT 1 FROM lead_attempts WHERE lead_id=? AND outcome='sending')
      OR EXISTS (SELECT 1 FROM lead_replies WHERE lead_id=? AND disposition='sending' AND started_at>?)
    THEN 0 ELSE 1 END`).bind(id,id,now-lease)
  const update = ctx.db.prepare(redact + ' WHERE release_id=? AND id=? AND erased_at IS NULL')
    .bind(ctx.now, ctx.actor, releaseId, id)
  try {
    await ctx.db.batch([expire, guard, ...await journal(ctx), update, ...heldCallErasure(ctx.db, named),
      ctx.db.prepare('DELETE FROM rer_erasure_guard')])
  } catch (error) {
    if (error instanceof Error && /CHECK constraint failed: value=1/.test(error.message)) {
      throw new Invalid('Delivery in progress. Retry erasure shortly.', 409)
    }
    throw error
  }
}

export async function expireLeads(ctx: Context) {
  const pending = `r.erased_at IS NULL AND NOT COALESCE((${withinRetention}),false)`
  const found = await ctx.db.prepare(`SELECT 1 FROM lead_receipts r WHERE ${pending} LIMIT 1`).bind(ctx.now).first()
  if (!found) return
  const expire = ctx.db.prepare(`UPDATE lead_attempts SET outcome='uncertain', failure='lease_expired'
    WHERE outcome='sending' AND expires_at<=?
    AND lead_id IN (SELECT r.id FROM lead_receipts r WHERE ${pending})`).bind(Date.parse(ctx.now), ctx.now)
  const update = ctx.db.prepare(`${redact} WHERE ${pending}
    AND NOT EXISTS (SELECT 1 FROM lead_attempts WHERE lead_id=r.id AND outcome='sending')
    AND NOT EXISTS (SELECT 1 FROM lead_replies WHERE lead_id=r.id AND disposition='sending' AND started_at>?)`)
    .bind(ctx.now, ctx.actor, ctx.now, Date.parse(ctx.now)-lease)
  // A saved answer can hold what a visitor wrote. It ends with their request.
  const { results: wrote } = await ctx.db.prepare(`SELECT r.id FROM lead_receipts r WHERE ${pending} AND r.question IS NOT NULL LIMIT 500`)
    .bind(ctx.now).all<{id: string}>()
  await ctx.db.batch([expire, ...await journal(ctx), update,
    ...(wrote.length ? heldCallErasure(ctx.db, wrote.map(row => row.id)) : [])])
}
