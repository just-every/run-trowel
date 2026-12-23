import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { digest } from '../revisions.ts'
import { blockingAttempt } from './state.ts'

/** What every correction sent from one form starts with. The form's own key is never stored, so only a later
 * send of that form finds them, and an ID confirms nobody's address after an erasure. */
const corrections = async (releaseId: string, form: string) =>
  (await digest(JSON.stringify([releaseId, 'corrected', form]))).slice(0, 32)

export const correctedId = async (releaseId: string, form: string, email: string) => await corrections(releaseId, form) +
  (await digest(JSON.stringify([releaseId, 'corrected', form, email.toLowerCase()]))).slice(0, 32)

interface Sent { releaseId: string; form: string; first: string; delivery: string; marketing: boolean; sharing: boolean }

/** The same form again without a choice takes that choice back for every address it brought, and never adds one.
 * What was shared already stays on record. An older backup must not bring the choice back. */
export async function takeBack(db: D1Database, { releaseId, form, first, delivery, marketing, sharing }: Sent) {
  if (marketing && sharing) return
  const gone = `?=0 AND r.destination_id='request-v1' AND (${blockingAttempt}) IS NULL`
  const from = await corrections(releaseId, form)
  const changed = `(r.id=? OR r.id BETWEEN ? AND ?) AND r.delivery_id<>? AND (?=0 AND r.marketing=1 OR ${gone})`
  const values = [first, from, from + 'g', delivery, Number(marketing), Number(sharing)]
  if (!await db.prepare(`SELECT 1 FROM lead_receipts r WHERE ${changed} LIMIT 1`).bind(...values).first()) return
  await db.batch([
    db.prepare(`UPDATE lead_receipts AS r SET marketing=MIN(marketing,?),
        destination_id=CASE WHEN ${gone} THEN NULL ELSE destination_id END WHERE ${changed}`)
      .bind(Number(marketing), Number(sharing), ...values),
    ...await redactionStatements(db),
  ])
}
