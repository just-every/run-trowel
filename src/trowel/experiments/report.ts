import type { Context } from '../model.ts'
import type { Arm } from './store.ts'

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

function splitStatistic(control: number, treatment: number): number | null {
  const total = control + treatment
  return total >= 20 ? (control - treatment) ** 2 / total : null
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

function summarize(controlCounts: ArmCounts, treatmentCounts: ArmCounts, minimumSamplePerArm: number) {
  const control = armReport(controlCounts)
  const treatment = armReport(treatmentCounts)
  const interval = control.interval && treatment.interval ? {
    lower: treatment.interval.lower - control.interval.upper,
    upper: treatment.interval.upper - control.interval.lower,
  } : null
  const diagnostics = {
    assignments: splitStatistic(control.assignments, treatment.assignments),
    exposedAssignments: splitStatistic(control.exposedAssignments, treatment.exposedAssignments),
    matureAssignments: splitStatistic(control.matureAssignments, treatment.matureAssignments),
    matureExposed: splitStatistic(control.matureExposed, treatment.matureExposed),
    matureExposureRates: coverageStatistic(control, treatment),
  }
  const flagged = Object.values(diagnostics).some(value => value !== null && value >= imbalanceThreshold)
  const reasons: string[] = []
  if (Math.min(control.matureExposed, treatment.matureExposed) < minimumSamplePerArm) reasons.push('minimum_sample')
  if (flagged) reasons.push('imbalance')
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
  ctx: Context, experimentId: string, assignmentWindowSeconds: number, minimumSamplePerArm: number, metric: 'confirmed' | 'clicks' = 'confirmed',
) {
  // Use assignment windows as units. Visit-level rates would treat repeat visits as independent.
  const converted = metric === 'clicks' ? 'clicks' : 'completions'
  const { results } = await ctx.db.prepare(`
    WITH units AS (
      SELECT a.arm, a.expires_at, COUNT(v.exposed_at) AS exposures, COUNT(v.clicked_at) AS clicks, COUNT(v.goal_receipt) AS completions
      FROM tw_experiment_assignments a
      LEFT JOIN tw_experiment_visits v ON v.experiment_id = a.experiment_id AND v.assignment_id = a.id
      WHERE a.experiment_id = ?1
      GROUP BY a.id
    )
    SELECT arm, COUNT(*) AS assignments,
      SUM(exposures > 0) AS exposedAssignments, SUM(${converted} > 0) AS convertedAssignments,
      SUM(exposures) AS exposures, SUM(clicks) AS clicks, SUM(completions) AS completions,
      SUM(expires_at <= ?2) AS matureAssignments,
      SUM(expires_at <= ?2 AND exposures > 0) AS matureExposed,
      SUM(expires_at <= ?2 AND ${converted} > 0) AS matureConverted
    FROM units GROUP BY arm
  `).bind(experimentId, Date.parse(ctx.now)).all<CountRow>()

  const counts = (arm: Arm): ArmCounts => {
    const row = results.find(row => row.arm === arm)
    if (!row) return zero
    const { arm: _, ...values } = row
    return values
  }
  const summary = summarize(counts('control'), counts('treatment'), minimumSamplePerArm)
  const measured = (arm: typeof summary.control) => metric === 'clicks' ? {
    ...arm, completions: null, matureCompletionRate: null, matureClickRate: arm.matureCompletionRate,
  } : arm
  return {
    metric, assignmentWindowSeconds,
    split: { control: 0.5, treatment: 0.5 },
    unit: 'assignment_window',
    confidenceLevel: 1 - alpha,
    method: `Simultaneous anytime Hoeffding bounds on mature assignment ${metric === 'clicks' ? 'click' : 'confirmed goal'} rates. The difference is treatment minus control.`,
    coverage: 'Eligible first-party assignments only. An assignment matures at expiry. The rate includes all mature assignments, including those with no recorded exposure. Repeat visitors across windows may limit independence.',
    ...summary, control: measured(summary.control), treatment: measured(summary.treatment),
  }
}
