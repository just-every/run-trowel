import { Invalid, type Context, type Input } from '../model.ts'
import { criterion, definition, latestQualification } from '../leads/qualification.ts'
import { withinRetention } from '../leads/retention.ts'
import { leadCutoff } from './report.ts'
import { identifier, type Arm } from './store.ts'

export const splitCoverage = 'Each arm counts attributed native submissions, including repeat visits and incomplete windows. Unattributed inquiries stay outside both arms. Unknown includes unavailable evidence (older captures without links, withdrawal, erasure or expiry), unassessed and explicitly uncertain cases.'
export const interpretation = 'Latest retained fit-v1 decisions at read time, including corrections after close. If all unknowns were resolved, the qualified count could range from qualified to qualified plus unknown. This range describes missing evidence and has no confidence level. Small samples, different offers and uneven review can mislead. No winner, causal lift or sales inference.'

export const cohortCoverage = 'All assignment windows expiring by cutoff, even without exposure. One qualified submission suffices. Otherwise any unknown makes the assignment unresolved, including unavailable links. Ruled out requires every attributed submission ruled out. No submission means no attributed inquiry. Unattributed intake stays separate. Decisions are current at asOf. Windows can repeat for one person.'

interface Header {
  controlRevision: string
  treatmentRevision: string
  assignmentWindowSeconds: number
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
  assignments: number
  matureAssignments: number
  matureExposed: number
  matureConverted: number
  matureQualified: number
  matureRuledOut: number
  unresolvedUnavailable: number
  total: number
  available: number
  qualified: number
  ruledOut: number
}

export async function experimentQualification(ctx: Context, input: Input) {
  const id = identifier(input, 'id')
  // Start with every assignment, including those without visits. Only the
  // private link may supply a decision. Losing it cannot remove a completion.
  // Read the cutoff, both arms and the intake counter in one D1 snapshot.
  const [header, counts] = await ctx.db.batch<Header | Counts>([
    ctx.db.prepare(`SELECT accepted_inquiries AS accepted,
        json_extract(c.body,'$.revision') AS controlRevision,
        json_extract(t.body,'$.revision') AS treatmentRevision,
        json_extract(config,'$.measurement.assignmentWindowSeconds') AS assignmentWindowSeconds,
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
    ctx.db.prepare(`WITH units AS (
        SELECT a.arm, a.expires_at <= ${leadCutoff} AS mature,
          COUNT(v.exposed_at) AS exposures, COUNT(v.goal_receipt) AS total, COUNT(r.id) AS available,
          COUNT(CASE WHEN q.criterion=?3 AND q.decision='qualified' THEN 1 END) AS qualified,
          COUNT(CASE WHEN q.criterion=?3 AND q.decision='ruled_out' THEN 1 END) AS ruledOut
        FROM tw_experiment_assignments a
        JOIN tw_experiments e ON e.id=a.experiment_id
        LEFT JOIN tw_experiment_visits v ON v.experiment_id=a.experiment_id AND v.assignment_id=a.id
        LEFT JOIN tw_experiment_inquiries i ON i.experiment_id=v.experiment_id AND i.visit_id=v.id
          AND a.withdrawn=0 AND v.exposed_at IS NOT NULL AND v.form_hash=v.goal_receipt
        LEFT JOIN lead_receipts r ON r.id=i.lead_id AND r.synthetic=0 AND r.erased_at IS NULL
          AND r.release_id=json_extract(e.config,'$.' || a.arm || 'ReleaseId') AND ${withinRetention.replace('?', '?4')}
        ${latestQualification}
        WHERE a.experiment_id=?1
        GROUP BY a.id
      )
      SELECT arm, SUM(total) AS total, SUM(available) AS available,
        SUM(qualified) AS qualified, SUM(ruledOut) AS ruledOut,
        COUNT(*) AS assignments, SUM(mature) AS matureAssignments,
        SUM(mature AND exposures>0) AS matureExposed,
        SUM(mature AND total>0) AS matureConverted,
        SUM(mature AND qualified>0) AS matureQualified,
        SUM(mature AND total>0 AND ruledOut=total) AS matureRuledOut,
        SUM(mature AND qualified=0 AND available<total) AS unresolvedUnavailable
      FROM units GROUP BY arm`).bind(id, Date.parse(ctx.now), criterion, ctx.now),
  ])
  const row = header?.results[0]
  if (!row || !('accepted' in row) || !counts) throw new Invalid('Experiment unavailable',404)
  const basis = { criterion, definition, asOf: ctx.now }
  if (!row.native || !row.startedAt) {
    return { ...basis, status: row.native ? 'not_started' : 'unsupported', report: null }
  }
  const countsFor = (name: Arm) => counts.results.find(
    (item): item is Counts => 'arm' in item && item.arm===name
  )
  const submissions = (name: Arm) => {
    const {total=0, available=0, qualified=0, ruledOut=0} = countsFor(name) ?? {}
    return { releaseId: row[name], total, qualified, ruledOut, unknown: total - qualified - ruledOut,
      unavailable: total - available }
  }
  const cohortArm = (name: Arm) => {
    const {assignments=0, matureAssignments=0, matureExposed=0, matureConverted=0,
      matureQualified:qualified=0, matureRuledOut:ruledOut=0, unresolvedUnavailable=0} = countsFor(name) ?? {}
    return {
      releaseId: row[name], revisionId: row[`${name}Revision`],
      matureAssignments, matureExposed, matureConverted, immatureAssignments: assignments - matureAssignments,
      qualified, ruledOut, unresolved: matureConverted - qualified - ruledOut, unresolvedUnavailable,
      noSubmission: matureAssignments - matureConverted,
      qualifiedRate: matureAssignments ? qualified / matureAssignments : null,
    }
  }
  const control = submissions('control'), treatment = submissions('treatment')
  const unattributedInquiries = row.accepted - control.total - treatment.total
  if (unattributedInquiries < 0) throw new Invalid('Inconsistent inquiry totals',409)
  return { ...basis, status: row.finishedAt ? 'finished' : 'running', report: {
    cohort: {
      unit:'assignment_window', assignmentWindowSeconds: row.assignmentWindowSeconds,
      cutoff: row.finishedAt ?? ctx.now, coverage: cohortCoverage,
      control: cohortArm('control'), treatment: cohortArm('treatment'),
    },
    offerText: row.sameOfferText === null ? 'unavailable' : row.sameOfferText ? 'same' : 'different',
    startedAt: row.startedAt, finishedAt: row.finishedAt, acceptedInquiries: row.accepted,
    unattributedInquiries, control, treatment, coverage: splitCoverage, interpretation,
  } }
}
