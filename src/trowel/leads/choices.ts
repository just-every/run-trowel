import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { digest } from '../revisions.ts'
import { dealtWith } from './elsewhere.ts'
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

/** The question and the number of the last send stand for the whole request, also when it leaves one out.
 * An answer that waits for a yes ends when they change or when the form came back with another address (`resent`).
 * A send that brings nothing new does not reopen a request that was dealt with elsewhere.
 * An older backup must not bring back what the visitor changed. */
export async function newestAnswers(db: D1Database, { id, question, telephone, ...sent }: Sent & { id: string; question: string | null; telephone: string | null }) {
  const fresh = 'EXISTS (SELECT 1 FROM lead_receipts n WHERE n.id=? AND n.delivery_id=?)'
  const changed = `${earlier} AND (r.id<>? AND (${fresh} OR NOT ${dealtWith}) OR r.question IS NOT ? OR r.telephone IS NOT ?)`
  const values = [...await earlierSends(sent), id, id, sent.delivery, question, telephone]
  const replaced = await db.prepare(`SELECT MAX(r.question IS NOT NULL AND r.question IS NOT ? OR r.telephone IS NOT NULL AND r.telephone IS NOT ?)
    AS replaced FROM lead_receipts r WHERE ${changed}`).bind(question, telephone, ...values).first<number | null>('replaced')
  if (replaced === null) return
  await db.batch([
    db.prepare(`UPDATE lead_receipts AS r SET question=?,telephone=?,resent=resent+1 WHERE ${changed}`).bind(question, telephone, ...values),
    ...replaced ? await redactionStatements(db) : [],
  ])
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
