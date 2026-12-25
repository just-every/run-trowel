import { Invalid, type Context, type Input } from '../../model.ts'
import { dealtWith } from '../elsewhere.ts'
import { latestQualification } from '../qualification.ts'
import { otherAnswer, type OtherAnswer } from '../reply/asked.ts'
import { withinRetention } from '../retention.ts'
import { stopsFor, wroteAgain } from '../stops/store.ts'
import { currentAttempt } from '../state.ts'
import { noticeState, wantsNotices } from './index.ts'

const words: Record<string, string> = {
  mail: 'Every owner who wants it gets a mail about each request.',
  held: 'No mail goes now. What waits is told in one mail afterwards.',
  nobody: 'Nobody is told by mail when a request arrives. Tell the owner about these requests yourself.',
}

/** For an agent: the requests nobody has answered yet, on every page, and whether a person was told of each.
 * Who asked and what they wrote is left out. */
export async function noticeReport(ctx: Context, input: Input) {
  if (input.releaseId !== undefined || input.after !== undefined || input.deals !== undefined) {
    throw new Invalid('Use view notices with limit only')
  }
  const limit = Number(input.limit ?? 50)
  const [{ state, reason, people, waiting, uncertain, missing }, { results }] = await Promise.all([noticeState(ctx),
    ctx.db.prepare(`SELECT r.id,r.release_id AS releaseId,l.slug,r.captured_at AS capturedAt,r.resent,r.email,${otherAnswer} AS other,
        CASE WHEN n.told THEN 'told' WHEN n.uncertain THEN 'uncertain' WHEN n.waiting THEN 'waiting' ELSE 'nobody' END AS told,
        EXISTS (SELECT 1 FROM lead_replies answer WHERE answer.lead_id=r.id AND answer.disposition IN ('uncertain','sending')) AS begun
      FROM lead_receipts r JOIN tw_releases l ON l.id=r.release_id ${latestQualification} ${currentAttempt}
      LEFT JOIN (SELECT lead_id,MAX(state='told') AS told,MAX(state='uncertain') AS uncertain,MAX(state='sending' OR state='waiting' AND ${wantsNotices}) AS waiting
        FROM lead_notices GROUP BY lead_id) n ON n.lead_id=r.id
      WHERE r.synthetic=0 AND r.erased_at IS NULL AND r.email IS NOT NULL AND ${withinRetention}
        AND q.decision IS NOT 'ruled_out' AND a.outcome IS NOT 'delivered' AND NOT ${dealtWith}
        AND NOT EXISTS (SELECT 1 FROM lead_replies answer WHERE answer.lead_id=r.id AND answer.disposition='accepted')
      ORDER BY r.captured_at DESC,r.id LIMIT ?`).bind(ctx.now, limit + 1)
      .all<{ id: string; releaseId: string; slug: string; capturedAt: string; resent: number; email: string; other: OtherAnswer | null
        told: 'told' | 'uncertain' | 'waiting' | 'nobody'; begun: number }>(),
  ])
  const stops = await stopsFor(ctx.db, results.map(row => row.email))
  return {
    mail: { state, reason, meaning: words[state], people: state === 'nobody' ? 0 : people, waiting, uncertain, missing },
    ownerPath: '/app/requests',
    items: results.slice(0, limit).map(({ slug, begun, resent, email: _email, other, ...item }, i) => ({ ...item, page: '/p/' + slug,
      // Nobody knows whether that answer went out, so the owner checks with the mail service and no second one is sent.
      ...begun && { answer: 'uncertain' as const },
      ...other && { otherAnswer: other },
      ...stops[i] && { stopped: true as const, wroteAgain: wroteAgain(stops[i], item.capturedAt, resent) } })),
    more: results.length > limit,
  }
}
