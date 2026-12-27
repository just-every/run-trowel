import { readCompanyStops, recordStops, stops, takeCompanyStops } from './stops/index.ts'
import { suppressInquiry } from './reply/suppression.ts'
import { otherAnswer, type OtherAnswer } from './reply/asked.ts'
import { replyHistory } from './reply/history.ts'
import { proposeReply, reply } from './reply/send.ts'
import { replyStatus } from './reply/status.ts'
import { assessment, carriedAssessment, qualifyByAgent, qualification, refreshAssessments } from './qualification.ts'
import { field, Invalid } from '../model.ts'
import type { Command, Context, Input, Release } from '../model.ts'
import { activeOwner } from './window.ts'
import { confirmation, currentAttempt, status } from './state.ts'
import { checkDeadline, confirm, usableCheck } from './checks.ts'
import { deliver, receiver } from './delivery.ts'
import { inquiriesBySearch, inquiryOrigin } from './searches.ts'
import { eraseLead, withinRetention } from './retention.ts'
import { withoutContacts } from './asks.ts'
import type { Amendment } from './choices.ts'
import { noticeReport } from './notices/report.ts'
import { latestMark, markColumns, markFor, markState, recordElsewhereByAgent, type Mark } from './elsewhere.ts'
import { monthReport } from './months.ts'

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

async function receiptStatus(ctx: Context, releaseId: string, id: string) {
  const now = Date.now()
  const receipt = await ctx.db.prepare(`
    SELECT r.id, r.delivery_id AS deliveryId, r.captured_at AS capturedAt, r.erased_at AS erasedAt,
      r.synthetic, (${withinRetention}) AS retained, ${status} AS status, ${confirmation} AS confirmation, a.http_status AS httpStatus,
      CASE WHEN a.outcome = 'sending' AND a.expires_at <= ? THEN 'lease_expired' ELSE a.failure END AS failure,
      EXISTS (
        SELECT 1 FROM lead_destinations d
        WHERE d.release_id = r.release_id AND d.id = r.destination_id AND d.enabled = 1
      ) AS destinationEnabled
    FROM lead_receipts r ${currentAttempt}
    WHERE r.release_id = ? AND r.id = ?
  `).bind(ctx.now, now, now, releaseId, id).first()
  if (!receipt) throw new Invalid('Lead receipt unavailable', 404)
  return receipt
}

async function deliveryStatus(ctx: Context, input: Input) {
  const releaseId = field(input, 'releaseId', 128)
  if (input.id !== undefined) return receiptStatus(ctx, releaseId, field(input, 'id', 128))
  const counts = { captured: 0, sending: 0, delivered: 0, rejected: 0, uncertain: 0, erased: 0 }
  const { results } = await ctx.db.prepare(`
    SELECT ${status} AS status, COUNT(*) AS count
    FROM lead_receipts r ${currentAttempt}
    WHERE r.release_id = ? AND r.synthetic = 0 GROUP BY status
  `).bind(Date.now(), releaseId).all<{ status: keyof typeof counts; count: number }>()
  for (const row of results) counts[row.status] = row.count
  return { releaseId, counts }
}

async function eventKey(input: Input, releaseId: string): Promise<string> {
  const key = field(input, 'key', 200)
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
  await eraseLead(ctx, releaseId, id)
  return receiptStatus(ctx, releaseId, id)
}

function recovery(status: unknown, releaseId: string, id: string) {
  return status === 'uncertain'
    ? { next: 'owner_reconciliation', ownerPath: '/app/leads?release=' + encodeURIComponent(releaseId) + '&receipt=' + encodeURIComponent(id) }
    : {}
}

// Only the same readers who may see the current words may compare earlier ones.
function amendments(history: string, resent: number, reads: boolean) {
  if (!reads) return history === '[]' ? {} : { hasAmendments: true }
  const changes: Amendment[] = JSON.parse(history)
  const gaps = resent > changes.length ? { resendsWithoutHistory: true } : {}
  if (!changes.length) return gaps
  return { ...gaps, amendments: changes.map(({ version, at, previous, hadTelephone, confirmed, repeatedAfter, repeatedAt }) => ({
    version, at, confirmed: !!confirmed, ...(repeatedAfter && { repeatedAfter, repeatedAt }),
    previous: { visitorWrote: previous && withoutContacts(previous), leftTelephone: !!hadTelephone },
  })) }
}

// Keep the contact, telephone number, marketing choice and delivery identifier out of agent results.
async function requests(ctx: Context, input: Input) {
  if (input.view === 'searches') return inquiriesBySearch(ctx, input)
  if (input.view === 'notices') return noticeReport(ctx, input)
  if (input.view === 'months') return monthReport(ctx, input)
  if (input.deals !== undefined) throw new Invalid('Supply deals with view searches')
  if (input.releaseId === undefined) {
    if (input.limit !== undefined || input.after !== undefined) throw new Invalid('Select a release to page through requests')
    return { requestReceiver: ctx.requestReceiver ?? null }
  }
  const releaseId = field(input, 'releaseId', 128)
  const after = input.after === undefined ? null : field(input, 'after', 128)
  const limit = Number(input.limit ?? 50)
  const form = await ctx.db.prepare(`SELECT json_extract(p.body,'$.requestReceiver') AS receiver
    FROM lead_forms f JOIN tw_releases l ON l.id=f.release_id
    JOIN tw_revisions p ON p.id=json_extract(l.body,'$.revision') WHERE f.release_id=?`)
    .bind(releaseId).first<{receiver:string|null}>()
  if (!form) throw new Invalid('Request form unavailable', 404)
  const now = Date.parse(ctx.now)
  const page = ctx.db.prepare(`SELECT r.id, r.captured_at AS capturedAt, ${status} AS status, ${confirmation} AS confirmation,
      CASE WHEN ${activeOwner} THEN t.reference END AS replyRef,
      CASE WHEN ${activeOwner} AND NOT ${carriedAssessment} THEN r.assessment_ref END AS assessmentRef,
      CASE WHEN ${usableCheck} THEN c.reference END AS attemptRef,
      r.question, r.telephone IS NOT NULL AS telephone, r.answer_history AS history, r.resent, ${markColumns}, ${otherAnswer} AS other, ${checkDeadline} AS deadline, FIRST_VALUE(r.id) OVER (PARTITION BY lower(r.email) ORDER BY r.captured_at,r.rowid) AS first,
      CASE WHEN d.enabled=1 AND d.id='request-v1' AND d.endpoint=? AND d.endpoint=? THEN 1 ELSE 0 END AS consented
    FROM lead_receipts r ${latestMark} ${currentAttempt}
    LEFT JOIN lead_reply_routes t ON t.lead_id=r.id AND t.release_id=r.release_id
    LEFT JOIN lead_checks c ON c.attempt=a.id
    LEFT JOIN lead_destinations d ON d.release_id=r.release_id AND d.id=r.destination_id
    WHERE r.release_id=? AND r.synthetic=0 AND r.erased_at IS NULL AND ${withinRetention}
      -- An erased receipt has no time any more. As a cursor it falls back to its row.
      AND (? IS NULL OR EXISTS (SELECT 1 FROM lead_receipts c WHERE c.release_id=? AND c.id=?
        AND coalesce((r.captured_at,r.rowid)<(c.captured_at,c.rowid),r.rowid<c.rowid)))
    ORDER BY r.captured_at DESC,r.rowid DESC LIMIT ?`)
    .bind(now, ctx.replyAgent?.sponsor ?? null, ctx.qualificationAgent?.sponsor ?? null, now, ctx.confirmationSponsor ?? null, form.receiver, ctx.requestReceiver ?? null, releaseId, ctx.now, after, releaseId, after, limit+1)
  type Row = Mark & {id:string,capturedAt:string,resent:number,status:string,confirmation:string|null,consented:number,replyRef:string|null,assessmentRef:string|null,attemptRef:string|null,question:string|null,telephone:number,history:string,other:OtherAnswer|null,deadline:number|null,first:string}
  let { results } = await page.all<Row>()
  if (ctx.qualificationAgent && await refreshAssessments(ctx, results.slice(0,limit))) results = (await page.all<Row>()).results
  // Only an agent that may answer or assess people reads what they wrote.
  const reads = !!ctx.replyAgent?.reads || !!ctx.qualificationAgent
  const items = results.slice(0,limit).map(({id,question,telephone,history,other,capturedAt,status,confirmation,consented,replyRef,assessmentRef,attemptRef,deadline,first,...mark}) => ({
    id, capturedAt, ...(first !== id && { sameSenderAs: first }), ...(other && { otherAnswer: other }),
    ...(mark.how && { [mark.dealt ? 'dealtElsewhere' : 'dealtBefore']: markFor(mark) }), status, confirmation, ...recovery(status, releaseId, id),
    ...(question && (reads ? { visitorWrote: withoutContacts(question) } : { hasQuestion: true })),
    ...(telephone && { leftTelephone: true }),
    ...amendments(history, mark.resent, reads),
    ...(replyRef ? { replyRef } : {}),
    ...(assessmentRef ? { assessmentRef, elsewhereState: markState(mark) } : {}),
    ...(consented && attemptRef && deadline
      ? {attemptRef,confirmBefore:new Date(deadline).toISOString(),next:'record_confirmation'} : {}),
    receiver: consented && !mark.dealt ? form.receiver : null,
  }))
  // Tell people from requests without naming anyone. An erased or expired address can no longer be told apart.
  const senders = await ctx.db.prepare(`SELECT COUNT(DISTINCT lower(r.email)) AS addresses, COUNT(*) AS requests FROM lead_receipts r
    WHERE r.release_id=? AND r.synthetic=0 AND r.erased_at IS NULL AND ${withinRetention}`)
    .bind(releaseId, ctx.now).first<{addresses:number,requests:number}>()
  return { ...await deliveryStatus(ctx, {releaseId}), senders, origin: await inquiryOrigin(ctx, releaseId), items, next: results.length > limit ? items.at(-1)!.id : null }
}

async function handoff(ctx: Context, input: Input) {
  const releaseId = field(input, 'releaseId', 128)
  const id = field(input, 'id', 128)
  const endpoint = field(input, 'receiver', 2048)
  if (!ctx.requestReceiver || ctx.requestReceiver !== endpoint) return { id, status:'receiver_unavailable' }
  await deliver(ctx, releaseId, id, await eventKey(input, releaseId), endpoint)
  const { status, confirmation, retained } = await receiptStatus(ctx, releaseId, id)
  if (!retained && status !== 'erased') return { id, status:'expired' }
  return { id, status: status === 'captured' ? 'not_authorized' : status, confirmation, ...recovery(status, releaseId, id) }
}

export const commands: Record<string, Command> = {
  'lead.stops': stops,
  'lead.record_stop': recordStops,
  'stops.read': readCompanyStops,
  'stops.take': takeCompanyStops,
  'lead.suppress': suppressInquiry,
  'lead.reply_history': replyHistory,
  'lead.reply': reply,
  'lead.propose_reply': proposeReply,
  'lead.reply_status': replyStatus,
  'lead.assessment': assessment,
  'lead.qualify': qualifyByAgent,
  'lead.record_elsewhere': recordElsewhereByAgent,
  'lead.qualification': qualification,
  'lead.requests': requests,
  'lead.confirm': confirm,
  'lead.handoff': handoff,
  'lead.configure': configure,
  'lead.test': testLead,
  'lead.delivery_status': deliveryStatus,
  'lead.redeliver': redeliver,
  'lead.erase': erase
}
