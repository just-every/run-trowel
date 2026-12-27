import { Invalid, type Context, type Release } from '../model.ts'
import { boundedText } from '../body.ts'
import type { Labels } from '../outcomes/labels.ts'
import { countedOn, kept, receiptHash } from '../outcomes/receipts.ts'
import { queueReport } from '../outcomes/business-relay.ts'
import { checkNewAddress, correctedId, correctionAt, newestAnswers, takeBack } from './choices.ts'
import { measuredRequest, ordinaryMeasurement, requestKey, ordinaryRequest } from './form.ts'
import { emailAddress } from './email.ts'
import { answered, type RequestForm } from './asks.ts'
import { countInquiry, full } from './intake-limit.ts'
import { queueNotices } from './notices/index.ts'

export async function submittedForm(request: Request) {
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    throw new Invalid('Check form format', 415)
  }
  // The longest question in a script that takes nine bytes for each character, beside the other fields.
  const text = await boundedText(request, 16384, new Invalid('Form too large', 413))
  if (text === null) throw new Invalid('Missing form')
  return new URLSearchParams(text)
}

/** What is still here of an earlier send. */
interface Kept { email: string | null; sentAs: string | null }

// The split can serve a historical release. Resolve its authority at capture
// time, in the same transaction as the lead and its optional attribution.
export async function accept(ctx: Context, release: Release, form: URLSearchParams, measure: boolean, labels?: Labels, asks?: RequestForm): Promise<{ id: string; correction?: { correctAfter: string; repeat: boolean } }> {
  // The public endpoint only accepts native inquiries. Never promote a labelled test.
  if (form.has('synthetic')) throw new Invalid('Use the public request form')
  const request = form.get('request')
  const answers = (name: string) => form.getAll(name)
  if (form.get('release') !== release.id || answers('release').length !== 1) {
    throw new Invalid('This form has changed. Open the current page.', 409)
  }
  const start = form.get('start')
  if (start !== null && (!requestKey.test(start) || answers('start').length !== 1)) {
    throw new Invalid('Check experiment form', 409)
  }
  // Unassigned control forms keep the ordinary UUID. A measured form must
  // resolve its full, release-bound reference to a presented visit below.
  const assigned = start !== null && !!request && measuredRequest.test(request)
  const ordinary = !!request && (requestKey.test(request) || (!start && ordinaryRequest.test(request)))
  if (!request || (!assigned && !ordinary) || answers('request').length !== 1) {
    throw new Invalid('Open the current page to send a request')
  }
  if (answers('email').length !== 1 || answers('consent').join(',') !== 'on' || answers('consent').length !== 1) {
    throw new Invalid('Email and processing consent are required')
  }
  const marketing = answers('marketing')
  if (marketing.length > 1 || (marketing.length === 1 && marketing[0] !== 'on')) {
    throw new Invalid('Check marketing consent')
  }
  const handoff = answers('handoff')
  if (handoff.length > 1 || (handoff.length && handoff[0] !== 'on')) throw new Invalid('Check receiver consent')
  const email = emailAddress(form.get('email'))
  const question = answered(form, asks, 'question'), telephone = answered(form, asks, 'telephone')
  const correctAfter = form.get('correctAfter')
  if (correctAfter !== null && (!/^[a-f0-9]{64}$/.test(correctAfter) || answers('correctAfter').length !== 1)) {
    throw new Invalid('Check the correction form')
  }
  const first = await receiptHash(release.id, 'lead', 'capture:' + request)
  const sentAs = await correctedId(release.id, request, email)
  // Once the address is erased or has expired, only this mark can tell whether another one came.
  const another = (kept: Kept) => kept.email ? kept.email.toLowerCase() !== email.toLowerCase() : !!kept.sentAs && kept.sentAs !== sentAs
  // The same form again with another address corrects a slip. Keep both, and count the visitor once.
  // An older Worker left no mark on an erased request. There a correction that is kept already still finds itself.
  const known = await ctx.db.prepare(`SELECT f.email,f.sent_as AS sentAs,EXISTS (SELECT 1 FROM lead_receipts c WHERE c.id=?) AS again
    FROM lead_receipts f WHERE f.id=?`).bind(sentAs, first).first<Kept & { again: number }>()
  const corrected = !!known && (another(known) || !known.email && !known.sentAs && !!known.again)
  if (corrected) measure = false
  const id = corrected ? sentAs : first
  const formHash = assigned ? await receiptHash(release.id, 'lead', request) : null
  const delivery = crypto.randomUUID()
  const sent = { releaseId: release.id, form: request, first, delivery }
  if (corrected && !known.again && !correctAfter) await checkNewAddress(ctx.db, sent, ctx.now, question, telephone)
  const now = Date.parse(ctx.now)
  let active = `FROM lead_forms f JOIN tw_releases r ON r.id=f.release_id
    JOIN tw_routes route ON route.slug=r.slug
    LEFT JOIN tw_experiments e ON e.url=json_extract(r.body,'$.url')
      AND e.started IS NOT NULL AND e.finished IS NULL AND json_extract(e.started,'$.expected')=route.current_id
    WHERE f.release_id=? AND r.action!='unpublish'`
  const args = [release.id]
  const from = ctx.sender ? [ctx.sender.key, ctx.sender.window] : []
  if (!start) {
    active += ' AND route.current_id=r.id AND e.id IS NULL'
  } else {
    active += ` AND json_extract(e.started,'$.id')=? AND json_extract(e.config,'$.metric')='leads'`
    args.push(start)
    if (formHash) {
      active += ` AND EXISTS (
        SELECT 1 FROM tw_experiment_visits v JOIN tw_experiment_assignments a
          ON a.experiment_id=v.experiment_id AND a.id=v.assignment_id
        WHERE v.experiment_id=e.id AND v.form_hash=? AND v.exposed_at IS NOT NULL
          AND json_extract(e.config,'$.' || a.arm || 'ReleaseId')=r.id
      )`
      args.push(formHash)
    } else {
      active += ` AND json_extract(e.config,'$.controlReleaseId')=r.id`
    }
  }
  const capture = ctx.db.prepare(`INSERT INTO lead_receipts
    (id,release_id,destination_id,delivery_id,email,marketing,synthetic,captured_at,question,telephone,sent_as)
    SELECT ?,f.release_id,
      CASE WHEN EXISTS (SELECT 1 FROM tw_revisions p WHERE p.id=json_extract(r.body,'$.revision')
          AND json_type(p.body,'$.requestReceiver')='text')
        THEN (SELECT d.id FROM lead_destinations d JOIN tw_revisions p ON p.id=json_extract(r.body,'$.revision')
          WHERE ?=1 AND d.release_id=f.release_id AND d.id='request-v1' AND d.enabled=1
            AND d.endpoint=? AND d.endpoint=json_extract(p.body,'$.requestReceiver'))
        ELSE f.destination_id END,
      ?,?,?,0,?,?,?,? ${active} ${ctx.sender ? 'AND NOT ' + full : ''}
    ON CONFLICT (id) DO NOTHING`)
    .bind(id, handoff.length, ctx.requestReceiver ?? null, delivery, email, Number(marketing.length > 0), ctx.now, question, telephone, sentAs, ...args, ...from)

  // Only the insert that won the request key has this delivery ID. A retry
  // cannot add measurement to a previously unmeasured or erased request.
  const fresh = 'EXISTS (SELECT 1 FROM lead_receipts WHERE id=? AND delivery_id=? AND synthetic=0 AND erased_at IS NULL)'
  const steps = [capture]
  if (start && !corrected) {
    steps.push(ctx.db.prepare(`UPDATE tw_experiments SET accepted_inquiries=accepted_inquiries+1
      WHERE url=? AND started IS NOT NULL AND finished IS NULL
        AND json_extract(started,'$.id')=? AND ${fresh}`).bind(release.url, start, id, delivery))
    if (measure && assigned) {
      steps.push(ctx.db.prepare(`UPDATE tw_experiment_visits SET goal_receipt=?
        WHERE form_hash=? AND goal_receipt IS NULL AND exposed_at<=? AND ${fresh}
          AND EXISTS (SELECT 1 FROM tw_experiment_assignments a
            WHERE a.experiment_id=tw_experiment_visits.experiment_id AND a.id=tw_experiment_visits.assignment_id
              AND a.withdrawn=0 AND a.expires_at>unixepoch('subsec')*1000)`)
        .bind(formHash, formHash, now, id, delivery))
      // The preceding update must have credited this exact fresh capture.
      // A retry (including after an upgrade) cannot supply a missing link.
      if (answers('qualityConsent').length === 1 && form.get('qualityConsent') === 'fit-v1') {
        steps.push(ctx.db.prepare(`INSERT INTO tw_experiment_inquiries(experiment_id,visit_id,lead_id)
          SELECT experiment_id,id,? FROM tw_experiment_visits
          WHERE form_hash=? AND goal_receipt=form_hash AND changes()=1 AND ${fresh}`)
          .bind(id, formHash, id, delivery))
      }
    }
  }
  if (measure && (start ? assigned : ordinaryMeasurement.test(request))) {
    // The winning insert already deduplicates the submission. Keep the local
    // count independent of the form hash, delivery and experiment identifiers.
    // Only the winner persists its random receipt in this transaction.
    const reportId = crypto.randomUUID()
    steps.push(ctx.db.prepare(`INSERT INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at,labels)
      SELECT ?,'lead',?,?,? WHERE ${fresh}
      ${assigned ? 'AND EXISTS (SELECT 1 FROM tw_experiment_visits WHERE form_hash=? AND goal_receipt=form_hash)' : ''}`)
      .bind(release.id, reportId, countedOn(now), kept(labels), id, delivery, ...(assigned ? [formHash] : [])))
    if (ctx.inquiryRelay) steps.push(queueReport(ctx, release.id, reportId))
  }
  if (ctx.sender) steps.push(ctx.db.prepare(countInquiry(fresh)).bind(...from, id, delivery))
  if (ctx.notices?.on) steps.push(queueNotices(ctx, fresh, id, delivery))
  const accepted = ctx.db.prepare(`SELECT (SELECT email FROM lead_receipts WHERE id=?) AS email,
      (SELECT sent_as FROM lead_receipts WHERE id=?) AS sentAs, ${fresh} AS inserted ${active}
    AND EXISTS (SELECT 1 FROM lead_receipts WHERE id=?)`).bind(id, id, id, delivery, ...args, id)
  // The explicit correction may only edit a retained receipt. Never insert, measure or queue a notice for it.
  const result = await ctx.db.batch<Kept & { inserted: number }>(correctAfter ? [accepted] : [...steps, accepted])
  const withdraw = () => takeBack(ctx.db, { ...sent, marketing: marketing.length > 0, sharing: handoff.length > 0 })
  if (!correctAfter) await withdraw()
  const held = result.at(-1)?.results[0]
  // Both came at once and the other address was first. It is there to be read now, so this one is kept as the correction.
  if (held && another(held)) return accept(ctx, release, form, measure, labels, asks)
  if (!held) {
    if (ctx.sender && await ctx.db.prepare(`SELECT 1 ${active} AND ${full}`).bind(...args, ...from).first()) {
      throw new Invalid('Your request was not sent. Too many came from your network. Try again in 15 minutes.', 429)
    }
    throw new Invalid('This form has changed. Open the current page.', 409)
  }
  // An older Worker took this request and its address is gone, so nobody can tell whether this is another one.
  // Nothing is stored, so never say that it was.
  if (id === first && !held.email && !held.sentAs) throw new Invalid('Your request was not sent. Open the page again and send it from there.', 409)
  const edit = held.inserted && !corrected ? undefined :
    await newestAnswers(ctx.db, { ...sent, id, question, telephone, correctAfter, now: ctx.now, fresh: !!held.inserted })
  if (correctAfter) await withdraw()
  if (!asks?.question && !asks?.telephone) return { id }
  return { id, correction: held.inserted ? await correctionAt(request, id, delivery, 0) : edit }
}
