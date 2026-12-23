import { outsideTool, type OutsideEvent, type OutsideRead } from '../../modules/agent-door/index.ts'
import { digest } from '../revisions.ts'
import { latestQualification } from './qualification.ts'
import { withinRetention } from './retention.ts'
import { currentAttempt } from './state.ts'
import { fromRelay, stopsFor, wroteAgain } from './stops/store.ts'

/** Requests that still stand. One that was answered, handed over or ruled out is dealt with. An owner
 * who tries their own form is no outsider. Imported leads live in tw_move_leads and never come here. */
async function requests(db: D1Database, since: string, now: string, limit: number): Promise<OutsideEvent[]> {
  const { results } = await db.prepare(`SELECT r.id,r.email,r.captured_at AS at,r.release_id AS releaseId
    FROM lead_receipts r ${latestQualification} ${currentAttempt}
    WHERE r.captured_at>=? AND r.synthetic=0 AND r.erased_at IS NULL AND r.email IS NOT NULL AND ${withinRetention}
      AND q.decision IS NOT 'ruled_out' AND a.outcome IS NOT 'delivered'
      AND NOT EXISTS (SELECT 1 FROM lead_replies answer WHERE answer.lead_id=r.id AND answer.disposition='accepted')
      AND lower(r.email) NOT IN (SELECT lower(email) FROM oa_operators UNION SELECT lower(email) FROM bs_team)
    ORDER BY r.captured_at,r.id LIMIT ?`).bind(since, now, limit)
    .all<{ id: string; email: string; at: string; releaseId: string }>()
  const stops = await stopsFor(db, results.map(row => row.email))
  return results.map(({ id, at, releaseId }, i) => {
    const stop = stops[i]
    // Nobody writes to a person who asked to stop, unless they came back afterwards.
    return { id, kind: 'wrote', at, waits: !stop || wroteAgain(stop, at) === true,
      open: { tool: 'trowel.lead.requests', args: { releaseId } } }
  })
}

/** Stops a person told this company, as the relay heard them or somebody signed in here recorded them.
 * What an agent carried over from another tool is that tool's event. */
async function stops(db: D1Database, since: string, limit: number): Promise<OutsideEvent[]> {
  const { results } = await db.prepare(`SELECT b.digest,b.recorded_at AS recorded,s.state
    FROM lead_reply_suppressions b LEFT JOIN lead_stops s ON s.digest=b.digest
    WHERE b.recorded_at>=? AND (b.actor=? OR b.actor IN (SELECT id FROM oa_operators))
    ORDER BY b.recorded_at,b.rowid LIMIT ?`).bind(Date.parse(since), fromRelay, limit)
    .all<{ digest: string; recorded: number; state: string | null }>()
  return Promise.all(results.map(async ({ digest: address, recorded, state }) => {
    const at = new Date(recorded).toISOString()
    // The stored digest stands for an address and stays private. A later stop of the same person is a new event.
    return { id: 'stop-' + await digest(JSON.stringify(['outside', address, recorded])), kind: 'asked_to_stop', at,
      // Trowel never answers this person again. Only a stop the relay turned down leaves the other tools untold.
      waits: state === 'refused', open: { tool: 'trowel.lead.stops', args: { since: at } } }
  }))
}

const read: OutsideRead = async ({ since, limit }, ctx) => {
  const now = new Date(ctx.now()).toISOString()
  const found = await Promise.all([requests(ctx.db, since, now, limit), stops(ctx.db, since, limit)])
  return found.flat().sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0).slice(0, limit)
}

export const outsideList = outsideTool('trowel', ['PAGE-AGENT-001', 'PAGE-006'], read)
