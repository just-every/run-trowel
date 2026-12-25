import { outsideTool, type OutsideEvent, type OutsideRead } from '../../modules/agent-door/index.ts'
import { digest } from '../revisions.ts'
import { dealtWith } from './elsewhere.ts'
import { latestQualification } from './qualification.ts'
import { withinRetention } from './retention.ts'
import { proposedFor } from './reply/asked.ts'
import { currentAttempt } from './state.ts'
import { fromRelay, own, stopsFor, wroteAgain } from './stops/store.ts'

/** Requests that still stand. One that was answered here or elsewhere, handed over or ruled out is dealt with. An owner
 * who tries their own form is no outsider. Imported leads live in tw_move_leads and never come here. */
async function requests(db: D1Database, since: string, now: string, limit: number): Promise<OutsideEvent[]> {
  const { results } = await db.prepare(`SELECT r.id,r.email,r.captured_at AS at,r.release_id AS releaseId,t.reference
    FROM lead_receipts r ${latestQualification} ${currentAttempt} LEFT JOIN lead_reply_routes t ON t.lead_id=r.id
    WHERE r.captured_at>=? AND r.synthetic=0 AND r.erased_at IS NULL AND r.email IS NOT NULL AND ${withinRetention}
      AND q.decision IS NOT 'ruled_out' AND a.outcome IS NOT 'delivered' AND NOT ${dealtWith}
      AND NOT EXISTS (SELECT 1 FROM lead_replies answer WHERE answer.lead_id=r.id AND answer.disposition='accepted')
      AND lower(r.email) NOT IN (SELECT lower(email) FROM oa_operators UNION SELECT lower(email) FROM bs_team)
    ORDER BY r.captured_at,r.id LIMIT ?`).bind(since, now, limit)
    .all<{ id: string; email: string; at: string; releaseId: string; reference: string | null }>()
  const [stops, proposed] = await Promise.all([stopsFor(db, results.map(row => row.email)),
    proposedFor(db, results.flatMap(row => row.reference ?? []), Date.parse(now))])
  return results.map(({ id, at, releaseId, reference }, i) => {
    // Nobody writes to a person who asked to stop, unless they came back afterwards.
    const stop = stops[i], waits = !stop || wroteAgain(stop, at) === true
    // Still the same event: the company has to act, and what is left to do is the owner's yes or no.
    return { id, kind: waits && proposed.has(reference ?? '') ? 'answer_proposed' : 'wrote', at, waits,
      open: { tool: 'trowel.lead.requests', args: { releaseId } } }
  })
}

/** Stops a person told this company: the relay heard them, they reported an answer as spam, or somebody signed in here
 * recorded them. What an agent carried over from another tool is that tool's event, and what an agent recorded here it knows.
 * A stop the relay turned down leaves the other tools untold, whoever recorded it. That is an event of its own,
 * at the time of the refusal, unless lead.record_stop named another tool, which then knows of it itself.
 * One refused before 0.1.40 has no such time and stands at the time of the stop. */
async function stops(db: D1Database, since: string, limit: number): Promise<OutsideEvent[]> {
  const from = Date.parse(since)
  const { results } = await db.prepare(`SELECT b.digest,b.recorded_at AS recorded,b.recorded_at AS at,0 AS refused
      FROM lead_reply_suppressions b LEFT JOIN lead_stops s ON s.digest=b.digest
      WHERE b.recorded_at>=? AND (b.actor IN (?,'mail-provider') OR b.actor IN (SELECT id FROM oa_operators)) AND s.state IS NOT 'refused'
    UNION ALL SELECT b.digest,b.recorded_at,MAX(b.recorded_at,s.next_at),1
      FROM lead_stops s JOIN lead_reply_suppressions b ON b.digest=s.digest
      WHERE s.state='refused' AND (s.source=? OR s.source GLOB '*[^a-z0-9-]*') AND MAX(b.recorded_at,s.next_at)>=?
    ORDER BY 3,1 LIMIT ?`).bind(from, fromRelay, own, from, limit)
    .all<{ digest: string; recorded: number; at: number; refused: number }>()
  return Promise.all(results.map(async ({ digest: address, recorded, at, refused }) => ({
    // The stored digest stands for an address and stays private. A later stop of the same person is a new event.
    id: 'stop-' + await digest(JSON.stringify(['outside', address, recorded, ...(refused ? ['refused'] : [])])),
    // Trowel never answers this person again, so an ordinary stop waits for nobody.
    kind: 'asked_to_stop', at: new Date(at).toISOString(), waits: !!refused,
    open: { tool: 'trowel.lead.stops', args: { since: new Date(recorded).toISOString() } },
  })))
}

const read: OutsideRead = async ({ since, limit }, ctx) => {
  const now = new Date(ctx.now()).toISOString()
  const found = await Promise.all([requests(ctx.db, since, now, limit), stops(ctx.db, since, limit)])
  return found.flat().sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0).slice(0, limit)
}

const shared = outsideTool('trowel', ['PAGE-AGENT-001', 'PAGE-006'], read)
export const outsideList = { ...shared, description: shared.description +
  ' The kind answer_proposed is a request that already has an answer waiting for the owner, so propose no other. trowel.lead.reply_status shows that answer: with outdated true a yes would send nothing, so ask the owner to say no to it. It turns back into wrote when the owner says no or nobody decides in time.' }
