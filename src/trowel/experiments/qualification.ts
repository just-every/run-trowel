import { Invalid, type Context, type Input } from '../model.ts'
import { criterion, definition, latestQualification } from '../leads/qualification.ts'
import { withinRetention } from '../leads/retention.ts'
import { identifier, type Arm } from './store.ts'

export const splitCoverage = 'Each arm counts attributed native submissions, including repeat visits and incomplete windows. Unattributed inquiries stay outside both arms. Unknown includes unavailable evidence (older captures without links, withdrawal, erasure or expiry), unassessed and explicitly uncertain cases.'
export const interpretation = 'Latest retained fit-v1 decisions at read time, including corrections after close. If all unknowns were resolved, the qualified count could range from qualified to qualified plus unknown. This range describes missing evidence and has no confidence level. Small samples, different offers and uneven review can mislead. No winner, causal lift or sales inference.'

interface Header {
  sameOfferText: number | null
  accepted: number
  native: number | null
  startedAt: string | null
  finishedAt: string | null
  control: string
  treatment: string
}
interface Counts {
  arm: Arm
  total: number
  available: number
  qualified: number
  ruledOut: number
}

export async function experimentQualification(ctx: Context, input: Input) {
  const id = identifier(input, 'id')
  // Match experiment.results' completion denominator, even when evidence
  // disappears. Read both arms and the intake counter in one D1 snapshot.
  const [header, counts] = await ctx.db.batch<Header | Counts>([
    ctx.db.prepare(`SELECT accepted_inquiries AS accepted,
        json_extract(cp.body,'$.brief.offer')=json_extract(tp.body,'$.brief.offer') AS sameOfferText,
        json_extract(config,'$.metric')='leads' AND json_extract(config,'$.measurement.source')='local'
          AND json_extract(config,'$.consentMode')='explicit' AS native,
        json_extract(started,'$.at') AS startedAt, json_extract(finished,'$.at') AS finishedAt,
        json_extract(config,'$.controlReleaseId') AS control,
        json_extract(config,'$.treatmentReleaseId') AS treatment
      FROM tw_experiments e
      LEFT JOIN tw_releases c ON c.id=json_extract(e.config,'$.controlReleaseId')
      LEFT JOIN tw_releases t ON t.id=json_extract(e.config,'$.treatmentReleaseId')
      LEFT JOIN tw_revisions cp ON cp.id=json_extract(c.body,'$.revision')
      LEFT JOIN tw_revisions tp ON tp.id=json_extract(t.body,'$.revision')
      WHERE e.id=?`).bind(id),
    ctx.db.prepare(`WITH submissions AS (
        SELECT a.arm, r.id, CASE WHEN q.criterion=? THEN q.decision END AS decision
        FROM tw_experiment_visits v
        JOIN tw_experiments e ON e.id=v.experiment_id
        JOIN tw_experiment_assignments a ON a.experiment_id=v.experiment_id AND a.id=v.assignment_id
        LEFT JOIN tw_experiment_inquiries i ON i.experiment_id=v.experiment_id AND i.visit_id=v.id
          AND a.withdrawn=0 AND v.exposed_at IS NOT NULL AND v.form_hash=v.goal_receipt
        LEFT JOIN lead_receipts r ON r.id=i.lead_id AND r.synthetic=0 AND r.erased_at IS NULL
          AND r.release_id=json_extract(e.config,'$.' || a.arm || 'ReleaseId') AND ${withinRetention}
        ${latestQualification}
        WHERE v.experiment_id=? AND v.goal_receipt IS NOT NULL
      )
      SELECT arm, COUNT(*) AS total, COUNT(id) AS available,
        COUNT(CASE WHEN decision='qualified' THEN 1 END) AS qualified,
        COUNT(CASE WHEN decision='ruled_out' THEN 1 END) AS ruledOut
      FROM submissions GROUP BY arm`).bind(criterion, ctx.now, id),
  ])
  const row = header?.results[0]
  if (!row || !('accepted' in row) || !counts) throw new Invalid('Experiment unavailable',404)
  const basis = { criterion, definition, asOf: ctx.now }
  if (!row.native || !row.startedAt) {
    return { ...basis, status: row.native ? 'not_started' : 'unsupported', report: null }
  }
  const arm = (name: Arm) => {
    const {total, available, qualified, ruledOut} = counts.results.find(
      (item): item is Counts => 'arm' in item && item.arm===name
    ) ?? {total:0, available:0, qualified:0, ruledOut:0}
    return { releaseId: row[name], total, qualified, ruledOut, unknown: total - qualified - ruledOut,
      unavailable: total - available }
  }
  const control = arm('control'), treatment = arm('treatment')
  const unattributedInquiries = row.accepted - control.total - treatment.total
  if (unattributedInquiries < 0) throw new Invalid('Inconsistent inquiry totals',409)
  return { ...basis, status: row.finishedAt ? 'finished' : 'running', report: {
    offerText: row.sameOfferText === null ? 'unavailable' : row.sameOfferText ? 'same' : 'different',
    startedAt: row.startedAt, finishedAt: row.finishedAt, acceptedInquiries: row.accepted,
    unattributedInquiries, control, treatment, coverage: splitCoverage, interpretation,
  } }
}
