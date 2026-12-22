import { redactionStatements } from '@runeditrun/rer/modules/portability/journal'
import { learnStop, own } from './store.ts'
import { optedOutCode, type OptOutRelay } from './relay.ts'

const perRun = 5 // Up to five subrequests each. Workers Free allows 50 per invocation.
const lease = 60_000 // Longer than one attempt. A lost Worker releases its claim.
const backoff = 300_000
const longest = 86_400_000
const retention = 30 * 86_400_000
const settling = 2 * 86_400_000

interface Due { digest: string; email: string; source: string; state: 'waiting' | 'sending'; known: number | null; next: number }

// Pause stops agents. It does not keep a person's stop from the company's other
// tools. Business Stop ends the connection, so nothing goes to the relay then.
function claim(db: D1Database) {
  const now = Date.now()
  return db.prepare(`UPDATE lead_stops SET next_at=? WHERE digest=(
      SELECT digest FROM lead_stops WHERE state IN ('waiting','sending') AND next_at<=? ORDER BY next_at,rowid LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1)
    RETURNING digest,email,source,state,known,next_at AS next`).bind(now + lease, now).first<Due>()
}

const settle = (db: D1Database, stop: Due, state: 'given' | 'unconfirmed' | 'refused', answer: string) =>
  db.prepare('UPDATE lead_stops SET state=?,answer=?,email=NULL,next_at=0 WHERE digest=? AND next_at=?')
    .bind(state, answer, stop.digest, stop.next).run()

const wait = (db: D1Database, stop: Due, state: Due['state'], answer: string, delay = 0) =>
  db.prepare('UPDATE lead_stops SET state=?,answer=?,next_at=? WHERE digest=? AND next_at=?')
    .bind(state, answer, Date.now() + Math.min(longest, Math.max(backoff, delay)), stop.digest, stop.next).run()

/** Give one stop to the relay once. Returns false when the relay should be left alone for now. */
async function give(db: D1Database, relay: OptOutRelay, stop: Due) {
  const standing = await relay.standing(stop.email)
  if (standing === 'relay_unanswered' || standing === 'relay_refused_sender') {
    await wait(db, stop, stop.state, standing)
    return false
  }
  if (standing === 'recipient_invalid') {
    await settle(db, stop, 'refused', standing)
    return true
  }
  const listed = standing === 'opted_out'
  if (listed && stop.state === 'sending') {
    // The lost attempt arrived, unless the person was already on the list. Then
    // nobody can tell, and a repeat could end a subscription confirmed since.
    await settle(db, stop, stop.known ? 'unconfirmed' : 'given', standing)
    return true
  }
  // Another tool's stop is only passed on when the relay does not have it yet.
  if (listed && stop.source !== own) {
    await settle(db, stop, 'given', standing)
    return true
  }
  // Commit the attempt before it leaves. An older archive must not repeat it.
  const [marked] = await db.batch([
    db.prepare("UPDATE lead_stops SET state='sending',known=? WHERE digest=? AND next_at=?").bind(Number(listed), stop.digest, stop.next),
    ...await redactionStatements(db),
  ])
  if (!marked!.meta.changes) return true
  const { status, delay } = await relay.optOut(stop.email)
  const answer = status ? String(status) : 'no answer'
  if (status >= 200 && status < 300) {
    await settle(db, stop, 'given', answer)
    return true
  }
  if (status === 400) {
    await settle(db, stop, 'refused', answer)
    return true
  }
  // An ordinary refusal recorded nothing. Any other answer may hide a recorded stop.
  await wait(db, stop, status > 400 && status < 500 && status !== 408 ? 'waiting' : 'sending', answer, delay)
  return false
}

/** Run after a stop was recorded, and from the schedule. */
export async function shareStops(db: D1Database, relay: OptOutRelay) {
  for (let i = 0; i < perRun; i++) {
    const stop = await claim(db)
    if (!stop || !await give(db, relay, stop)) return
  }
}

/** An accepted reply can still end refused in the relay's queue because the person opted out meanwhile. */
export async function settleReplies(db: D1Database, relay: OptOutRelay) {
  const { results } = await db.prepare(`SELECT a.provider_id AS id,r.email FROM lead_replies a JOIN lead_receipts r ON r.id=a.lead_id
    WHERE a.disposition='accepted' AND a.provider_id GLOB '<*' AND a.started_at>? AND r.email IS NOT NULL
    ORDER BY a.started_at DESC LIMIT 100`).bind(Date.now() - settling).all<{ id: string; email: string }>()
  if (!results.length) return
  const outcomes = await relay.outcomes(results.map(row => row.id))
  for (const { id, email } of results) {
    const sent = outcomes.get(id)
    if (sent?.outcome === 'refused' && sent.reason === optedOutCode) await learnStop(db, email)
  }
}

/** Keep no address longer than an inquiry may be kept, whether or not a relay ever answered. */
export async function expireStops(db: D1Database) {
  await db.prepare(`UPDATE lead_stops SET state=CASE state WHEN 'waiting' THEN 'local' ELSE 'unconfirmed' END,email=NULL
    WHERE state IN ('waiting','sending') AND digest IN (SELECT digest FROM lead_reply_suppressions WHERE recorded_at<?)`)
    .bind(Date.now() - retention).run()
}
