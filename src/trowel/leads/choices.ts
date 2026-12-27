import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { digest } from '../revisions.ts'
import { Invalid } from '../model.ts'
import { withinRetention } from './retention.ts'
import { blockingAttempt } from './state.ts'

/** What every correction sent from one form starts with. The form's own key is never stored, so only a later
 * send of that form finds them, and an ID confirms nobody's address after an erasure. */
const corrections = async (releaseId: string, form: string) =>
  (await digest(JSON.stringify([releaseId, 'corrected', form]))).slice(0, 32)

export const correctedId = async (releaseId: string, form: string, email: string) => await corrections(releaseId, form) +
  (await digest(JSON.stringify([releaseId, 'corrected', form, email.toLowerCase()]))).slice(0, 32)

/** One send of a form: the ID of the first request it made and the delivery ID of this send. */
interface Sent { releaseId: string; form: string; first: string; delivery: string }

/** What earlier sends of the same form left here, under every address it brought. An erased request has no delivery ID. */
const earlier = '(r.id=? OR r.id BETWEEN ? AND ?) AND r.delivery_id<>?'
async function earlierSends({ releaseId, form, first, delivery }: Sent) {
  const from = await corrections(releaseId, form)
  return [first, from, from + 'g', delivery]
}

export interface Amendment {
  version: number; at: string; previous: string | null; hadTelephone: number; confirmed: number
  repeatedAfter?: number; repeatedAt?: string
}

const stale = () => new Invalid('This request changed or is no longer available. Check the latest receipt before trying to correct it.', 409)
const limit = () => new Invalid('This form has reached its limit of eight changes. Open the page again to send a separate request.', 409)
const retained = `FROM lead_receipts r WHERE ${earlier} AND r.synthetic=0 AND r.erased_at IS NULL AND ${withinRetention}`

interface Answers { id: string; question: string | null; telephone: string | null }
interface Earlier extends Answers { resent: number; history: string; confirmed: number | null; delivery: string }
const amendments = (row: Earlier): Amendment[] => JSON.parse(row.history)

/** A comparison with one receipt and version, never a way to read a contact. */
export async function correctionAt(form: string, id: string, delivery: string, version: number, repeat = false) {
  return { correctAfter: await digest(JSON.stringify(['correct', form, id, delivery, version])), repeat }
}

/** Refuse a change that would discard evidence before taking a new address on the same form. */
export async function checkNewAddress(db: D1Database, sent: Sent, now: string, question: string | null, telephone: string | null) {
  const full = await db.prepare(`SELECT 1 ${retained} AND (r.question IS NOT ? OR r.telephone IS NOT ?)
    AND json_array_length(r.answer_history)>=8 LIMIT 1`).bind(...await earlierSends(sent), now, question, telephone).first()
  if (full) throw limit()
}

/** Only a new address or changed answers reopen a request. Earlier wording sent again might be a retry.
 * Leave it on record and offer a blank correction form bound to this receipt and this version. */
export async function newestAnswers(db: D1Database, { id, question, telephone, correctAfter, now, fresh, ...sent }:
    Sent & Answers & { correctAfter?: string | null; now: string; fresh?: boolean }) {
  const { results } = await db.prepare(`SELECT r.id,r.question,r.telephone,r.resent,r.answer_history AS history,
      r.confirmed_change AS confirmed,r.delivery_id AS delivery ${retained}`)
    .bind(...await earlierSends(sent), now).all<Earlier>()
  const current = results.find(row => row.id === id)
  const different = (row: Earlier) => row.question !== question || row.telephone !== telephone
  const changed = results.filter(row => fresh || different(row))
  const after = (row: Earlier, version = row.resent, repeat = false) => correctionAt(sent.form, id, row.delivery, version, repeat)
  if (correctAfter && (!current || correctAfter !== (await after(current)).correctAfter)) {
    // A double click on the just-accepted correction can still collect the receipt.
    if (current && !changed.length && current.confirmed === current.resent &&
      correctAfter === (await after(current, current.resent - 1)).correctAfter) return after(current)
    throw stale()
  }
  if (!changed.length || current && !different(current)) return current && after(current)
  if (!current && !fresh) {
    // An erased or expired address cannot supply new details to a retained address, or replay an earlier answer there.
    for (const row of changed) {
      const held = amendments(row).filter(change => change.previous === question)
      if (telephone && telephone !== row.telephone || row.question !== question && !held.length ||
          held.some(change => !!change.hadTelephone === !!telephone)) return
    }
  }
  if (changed.some(row => different(row) && amendments(row).length >= 8)) throw limit()
  if (current && !correctAfter) {
    const previous = amendments(current)
    const index = previous.map(item => item.previous).lastIndexOf(question)
    if (index >= 0) {
      // One indication per earlier answer, not a new request or a decision about the sender's intent.
      if (previous[index]!.repeatedAfter === current.resent) return after(current, current.resent, true)
      const entry = '$[' + index + ']'
      const saved = await db.prepare(`UPDATE lead_receipts SET answer_history=CASE
          WHEN json_extract(answer_history,?)=resent THEN answer_history ELSE json_set(answer_history,?,resent,?,?) END
        WHERE id=? AND resent=? AND erased_at IS NULL RETURNING id`)
        .bind(entry + '.repeatedAfter', entry + '.repeatedAfter', entry + '.repeatedAt', now, id, current.resent).first()
      if (!saved) throw stale()
      return after(current, current.resent, true)
    }
    // A disputed send can arrive before the first review of a pre-0056 resend.
    // Whichever comes first retires its reference once. Zero means no confirmed edit.
    if (current.resent > previous.length) {
      if (!previous.length && current.confirmed === null) {
        await db.prepare(`UPDATE lead_receipts SET assessment_ref='fit-' || lower(hex(randomblob(16))),confirmed_change=0
          WHERE id=? AND resent=? AND confirmed_change IS NULL AND erased_at IS NULL`).bind(id, current.resent).run()
      }
      return after(current, current.resent, true)
    }
  }
  // The answers still apply to all retained addresses of this form. Compare every version at the write.
  const versions = JSON.stringify(changed.map(row => [row.id, row.resent]))
  const replaced = changed.some(row => row.question !== null && row.question !== question || row.telephone !== null && row.telephone !== telephone)
  try {
    await db.batch([
      // An address-only change does not fire lead_answers_changed. Keep an outstanding pre-0056
      // reference blocked until review, even when the current answers travel to a new address.
      db.prepare(`UPDATE lead_receipts SET question=?,telephone=?,resent=resent+1,
          confirmed_change=CASE WHEN ? THEN resent+1
            WHEN resent>0 AND confirmed_change IS NULL AND question IS ? AND telephone IS ? THEN NULL ELSE 0 END
        WHERE (id,resent) IN (SELECT value->>0,value->>1 FROM json_each(?)) AND erased_at IS NULL`)
        .bind(question, telephone, Number(!!correctAfter), question, telephone, versions),
      db.prepare('INSERT INTO rer_erasure_guard(value) VALUES(changes()=?)').bind(changed.length),
      ...replaced ? await redactionStatements(db) : [],
      db.prepare('DELETE FROM rer_erasure_guard'),
    ])
  } catch (error) {
    if (!(error instanceof Error && /CHECK constraint failed: value=1/.test(error.message))) throw error
    // Another copy can win while this one is being checked. Acknowledge only that same next version.
    if (!current || !await db.prepare(`SELECT 1 FROM lead_receipts r WHERE id=? AND resent=? AND confirmed_change=?
        AND question IS ? AND telephone IS ? AND erased_at IS NULL AND ${withinRetention}`)
      .bind(id, current.resent+1, correctAfter ? current.resent+1 : 0, question, telephone, now).first()) throw stale()
  }
  return current && after(current, current.resent + 1)
}

/** The same form again without a choice takes that choice back for every address it brought, and never adds one.
 * What was shared already stays on record. An older backup must not bring the choice back. */
export async function takeBack(db: D1Database, { marketing, sharing, ...sent }: Sent & { marketing: boolean; sharing: boolean }) {
  if (marketing && sharing) return
  const gone = `?=0 AND r.destination_id='request-v1' AND (${blockingAttempt}) IS NULL`
  const changed = `${earlier} AND (?=0 AND r.marketing=1 OR ${gone})`
  const values = [...await earlierSends(sent), Number(marketing), Number(sharing)]
  if (!await db.prepare(`SELECT 1 FROM lead_receipts r WHERE ${changed} LIMIT 1`).bind(...values).first()) return
  await db.batch([
    db.prepare(`UPDATE lead_receipts AS r SET marketing=MIN(marketing,?),
        destination_id=CASE WHEN ${gone} THEN NULL ELSE destination_id END WHERE ${changed}`)
      .bind(Number(marketing), Number(sharing), ...values),
    ...await redactionStatements(db),
  ])
}
