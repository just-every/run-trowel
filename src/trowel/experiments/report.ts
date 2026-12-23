import type { Context } from '../model.ts'
import type { Arm, Config } from './store.ts'
import { receiverState } from '../outcomes/reported-goals.ts'

// ?1 is the experiment id and ?2 the read time in milliseconds. Publication
// closes native forms, so windows cut short at finish can never mature.
export const leadCutoff = `COALESCE((
  SELECT unixepoch(json_extract(finished,'$.at'),'subsec')*1000 FROM tw_experiments WHERE id=?1
),?2)`

interface ArmCounts {
  assignments: number
  exposedAssignments: number
  convertedAssignments: number
  clicks: number
  exposures: number
  completions: number
  matureAssignments: number
  matureExposed: number
  matureConverted: number
}

interface CountRow extends ArmCounts {
  arm: Arm
}

interface LeadTotals {
  acceptedInquiries: number
  controlRevision: string
  treatmentRevision: string
  controlRelease: string
  treatmentRelease: string
}

const zero: ArmCounts = {
  assignments: 0, exposedAssignments: 0, convertedAssignments: 0,
  clicks: 0, exposures: 0, completions: 0, matureAssignments: 0, matureExposed: 0, matureConverted: 0,
}
const alpha = 0.05
const imbalanceThreshold = 6.635

function armReport(counts: ArmCounts) {
  const n = counts.matureAssignments
  if (!n) return { ...counts, matureCompletionRate: null, interval: null }
  const rate = counts.matureConverted / n
  // Two-sided Hoeffding with alpha/(2*n*(n+1)) spent per arm at look n.
  const margin = Math.sqrt(Math.log(4 * n * (n + 1) / alpha) / (2 * n))
  const interval = {
    lower: Math.max(0, rate - margin),
    upper: Math.min(1, rate + margin),
  }
  return { ...counts, matureCompletionRate: rate, interval }
}

function splitStatistic(control: number, treatment: number, share: number): number | null {
  const total = control + treatment
  if (total < 20 || total * Math.min(share, 1 - share) < 5) return null
  return (treatment - total * share) ** 2 / (total * share * (1 - share))
}

function coverageStatistic(control: ArmCounts, treatment: ArmCounts): number | null {
  const a = control.matureAssignments
  const b = treatment.matureAssignments
  if (!a || !b) return null
  const pooled = (control.matureExposed + treatment.matureExposed) / (a + b)
  if (Math.min(a, b) * Math.min(pooled, 1 - pooled) < 5) return null
  const gap = control.matureExposed / a - treatment.matureExposed / b
  return gap ** 2 / (pooled * (1 - pooled) * (1 / a + 1 / b))
}

function summarize(controlCounts: ArmCounts, treatmentCounts: ArmCounts, minimumSamplePerArm: number, share: number) {
  const control = armReport(controlCounts)
  const treatment = armReport(treatmentCounts)
  const interval = control.interval && treatment.interval ? {
    lower: treatment.interval.lower - control.interval.upper,
    upper: treatment.interval.upper - control.interval.lower,
  } : null
  const diagnostics = {
    assignments: splitStatistic(control.assignments, treatment.assignments, share),
    exposedAssignments: splitStatistic(control.exposedAssignments, treatment.exposedAssignments, share),
    matureAssignments: splitStatistic(control.matureAssignments, treatment.matureAssignments, share),
    matureExposed: splitStatistic(control.matureExposed, treatment.matureExposed, share),
    matureExposureRates: coverageStatistic(control, treatment),
  }
  const flagged = Object.values(diagnostics).some(value => value !== null && value >= imbalanceThreshold)
  const reasons: string[] = []
  if (Math.min(control.matureExposed, treatment.matureExposed) < minimumSamplePerArm) reasons.push('minimum_sample')
  if (flagged) reasons.push('imbalance')
  if (share !== 0.5 && diagnostics.matureExposed === null) reasons.push('allocation_unchecked')
  if (!interval) reasons.push('interval_unavailable')
  else if (interval.lower <= 0 && interval.upper >= 0) reasons.push('interval_includes_parity')
  const decision = reasons.length || !interval ? 'inconclusive' :
    interval.lower > 0 ? 'treatment_higher' : 'control_higher'

  return {
    control, treatment, interval, minimumSamplePerArm, decision, reasons,
    imbalance: { flagged, nominalAlpha: 0.01, chiSquareThreshold: imbalanceThreshold, diagnostics },
  }
}

export async function localReport(
  ctx: Context, experimentId: string, assignmentWindowSeconds: number, minimumSamplePerArm: number, metric: Config['metric'] = 'confirmed',
  treatmentPercent = 50, finished = false,
) {
  // Use assignment windows as units. Visit-level rates would treat repeat visits as independent.
  const converted = metric === 'clicks' ? 'clicks' : 'completions'
  const cutoff = metric === 'leads' ? leadCutoff : '?2'
  const query = ctx.db.prepare(`
    WITH units AS (
      SELECT a.arm, a.expires_at <= ${cutoff} AS mature, COUNT(v.exposed_at) AS exposures, COUNT(v.clicked_at) AS clicks, COUNT(v.goal_receipt) AS completions
      FROM tw_experiment_assignments a
      LEFT JOIN tw_experiment_visits v ON v.experiment_id = a.experiment_id AND v.assignment_id = a.id
      WHERE a.experiment_id = ?1
      GROUP BY a.id
    )
    SELECT arm, COUNT(*) AS assignments,
      SUM(exposures > 0) AS exposedAssignments, SUM(${converted} > 0) AS convertedAssignments,
      SUM(exposures) AS exposures, SUM(clicks) AS clicks, SUM(completions) AS completions,
      SUM(mature) AS matureAssignments,
      SUM(mature AND exposures > 0) AS matureExposed,
      SUM(mature AND ${converted} > 0) AS matureConverted
    FROM units GROUP BY arm
  `).bind(experimentId, Date.parse(ctx.now))
  // Read the intake total and the attributed subset from one snapshot.
  const [arms, intake] = metric === 'leads' ? await ctx.db.batch<CountRow | LeadTotals>([
    query,
    ctx.db.prepare(`SELECT e.accepted_inquiries AS acceptedInquiries,
      json_extract(c.body,'$.revision') AS controlRevision,
      json_extract(t.body,'$.revision') AS treatmentRevision,
      c.id AS controlRelease, t.id AS treatmentRelease
      FROM tw_experiments e
      JOIN tw_releases c ON c.id=json_extract(e.config,'$.controlReleaseId')
      JOIN tw_releases t ON t.id=json_extract(e.config,'$.treatmentReleaseId')
      WHERE e.id=?`).bind(experimentId),
  ]) : [await query.all<CountRow>()]
  if (!arms) throw new Error('Missing assignment counts')
  const totals = intake?.results[0]
  if (totals && 'arm' in totals || metric === 'leads' && !totals) throw new Error('Missing lead totals')

  const counts = (arm: Arm): ArmCounts => {
    const row = arms.results.find((row): row is CountRow => 'arm' in row && row.arm === arm)
    if (!row) return zero
    const { arm: _, ...values } = row
    return values
  }
  const summary = summarize(counts('control'), counts('treatment'), minimumSamplePerArm, treatmentPercent / 100)
  // Without a receiver a goal can happen and stay unknown, so its absence is no result.
  const silent = metric === 'confirmed' && !ctx.goalReceiver
  const unreported = silent && !summary.control.completions && !summary.treatment.completions
  const withheld = unreported || silent && !finished ? {
    decision: 'inconclusive' as const,
    reasons: ['goals_not_reported', ...summary.reasons.filter(reason => !unreported || reason !== 'interval_includes_parity')],
    ...(unreported && { interval: null }),
  } : {}
  const measured = (name: Arm, arm: typeof summary.control) => totals ? {
    ...arm, releaseId: totals[`${name}Release`], revisionId: totals[`${name}Revision`],
    acceptedInquiries: arm.completions,
  } : metric === 'clicks' ? {
    ...arm, completions: null, matureCompletionRate: null, matureClickRate: arm.matureCompletionRate,
  } : unreported ? {
    ...arm, completions: null, convertedAssignments: null, matureConverted: null, matureCompletionRate: null, interval: null,
  } : arm
  return {
    metric, assignmentWindowSeconds,
    ...(totals && {
      acceptedInquiries: totals.acceptedInquiries,
      unattributedInquiries: totals.acceptedInquiries - summary.control.completions - summary.treatment.completions,
    }),
    split: { control: (100 - treatmentPercent) / 100, treatment: treatmentPercent / 100 },
    unit: 'assignment_window',
    confidenceLevel: 1 - alpha,
    method: `Simultaneous anytime Hoeffding bounds on mature assignment ${metric === 'clicks' ? 'click' : totals ? 'accepted inquiry' : 'confirmed goal'} rates. The difference is treatment minus control.`,
    coverage: (totals ? 'Accepted inquiries include unmeasured requests. Only consented, unexpired exposures can receive credit. Windows cut short by publication never mature. ' : '') +
      'Eligible first-party assignments only. A request that shows it is a machine takes none, as counting.since in campaign.results dates it. An assignment matures at expiry. The rate includes all mature assignments, including those with no recorded exposure. Repeat visitors across windows may limit independence.',
    ...(metric === 'confirmed' && { goalReceiver: receiverState(ctx) }),
    ...summary, ...withheld, control: measured('control', summary.control), treatment: measured('treatment', summary.treatment),
  }
}
