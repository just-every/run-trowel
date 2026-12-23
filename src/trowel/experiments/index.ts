import { run } from '../write.ts'
import { Invalid } from '../model.ts'
import type { Command, Context, Input } from '../model.ts'
import { localReport } from './report.ts'
import { requireVane } from './routing.ts'
import { findExperiment, identifier, readConfig, receipt, requireExperiment, verifiedRelease, verifyPair } from './store.ts'
import type { FinishReceipt } from './store.ts'
import type { VaneExperiments, VaneReport } from './vane.ts'

export { routeExperiment, recordExperimentExposure, recordExperimentConversion } from './routing.ts'
export type { Consent } from './routing.ts'
export type { VaneExperiments, VaneMapping, VaneReport } from './vane.ts'

/**
 * experiment.prepare takes id (the stable operation key), url, hypothesis, goal,
 * controlReleaseId, treatmentReleaseId, consentMode and source. Local experiments
 * also take assignmentWindowSeconds and minimumSamplePerArm. Vane experiments
 * take vaneSiteId, vaneExperimentId, vaneGoalId, vaneControlVariantId and
 * vaneTreatmentVariantId.
 */
export async function prepare(ctx: Context, input: Input) {
  const id = identifier(input, 'id')
  const config = readConfig(input)
  const body = JSON.stringify(config)
  let saved = await findExperiment(ctx, id)
  if (!saved) {
    await verifyPair(ctx, config)
    await run(ctx, ctx.db.prepare(`
      INSERT INTO tw_experiments (id, url, config, prepared) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `).bind(id, config.url, body, JSON.stringify(receipt(ctx))))
    saved = await requireExperiment(ctx, id)
  }
  if (JSON.stringify(saved.config) !== body) throw new Invalid('Experiment id already has a different configuration', 409)
  return saved
}

async function start(ctx: Context, input: Input, vane?: VaneExperiments) {
  const id = identifier(input, 'id')
  const experiment = await requireExperiment(ctx, id)
  if (experiment.started) return experiment.started
  if (experiment.config.measurement.source === 'vane') requireVane(vane)
  await verifyPair(ctx, experiment.config)
  await ctx.db.prepare(`
    UPDATE tw_experiments SET started = ?2
    WHERE id = ?1 AND started IS NULL AND NOT EXISTS (
      SELECT 1 FROM tw_experiments WHERE url = ?3 AND started IS NOT NULL AND finished IS NULL
    )
  `).bind(id, JSON.stringify(receipt(ctx)), experiment.config.url).run()

  const started = (await requireExperiment(ctx, id)).started
  if (!started) throw new Invalid('An experiment already runs on this public URL', 409)
  return started
}

async function finish(ctx: Context, input: Input): Promise<FinishReceipt> {
  const id = identifier(input, 'id')
  const releaseId = identifier(input, 'releaseId')
  const experiment = await requireExperiment(ctx, id)
  const { controlReleaseId, treatmentReleaseId, url } = experiment.config
  if (releaseId !== controlReleaseId && releaseId !== treatmentReleaseId) {
    throw new Invalid('Choose the control or treatment release')
  }
  if (!experiment.started) throw new Invalid('Start the experiment before finishing it', 409)
  let finished = experiment.finished
  if (!finished) {
    const release = await verifiedRelease(ctx, releaseId, url)
    const next: FinishReceipt = {
      ...receipt(ctx), event: 'experiment.ended', experimentId: id, url, releaseId, revision: release.revision,
    }
    await ctx.db.prepare('UPDATE tw_experiments SET finished = ? WHERE id = ? AND finished IS NULL')
      .bind(JSON.stringify(next), id).run()
    finished = (await requireExperiment(ctx, id)).finished
  }
  if (finished?.releaseId !== releaseId) throw new Invalid('Experiment already finished with a different release', 409)
  return finished
}

function vaneAggregates(report: VaneReport): VaneReport {
  const { assignmentWindowSeconds, control, treatment, interval, minimumSample, imbalance, decision, coverage } = report
  return {
    assignmentWindowSeconds, minimumSample, imbalance, decision, coverage,
    control: { exposures: control.exposures, completions: control.completions },
    treatment: { exposures: treatment.exposures, completions: treatment.completions },
    interval: interval && { lower: interval.lower, upper: interval.upper, level: interval.level, metric: interval.metric },
  }
}

async function results(ctx: Context, input: Input, vane?: VaneExperiments) {
  const experiment = await requireExperiment(ctx, identifier(input, 'id'))
  const measurement = experiment.config.measurement
  const summary = { experiment, source: measurement.source }
  if (!experiment.started) return { ...summary, status: 'not_started', report: null }
  if (measurement.source === 'local') {
    const report = await localReport(ctx, experiment.id, measurement.assignmentWindowSeconds, measurement.minimumSamplePerArm, experiment.config.metric, measurement.treatmentPercent, !!experiment.finished)
    return { ...summary, status: 'reported', report }
  }
  if (!vane) return { ...summary, status: 'unavailable', reason: 'vane_connector_unavailable', report: null }
  const report = await vane.results(measurement.mapping)
  if (!report) return { ...summary, status: 'unavailable', reason: 'vane_report_unavailable', report: null }
  return { ...summary, status: 'reported', report: vaneAggregates(report) }
}

/**
 * Register these commands with the integrator's route/session/role/policy/Pause
 * enforcement. Start and results take id. Finish takes id and releaseId.
 * Use the same configured Vane connector at the command, routing and goal
 * boundaries. Start and finish update Trowel routing only; provision Vane
 * separately. Publish the finish receipt as an idempotent experiment-ended
 * event and use its release/revision as the rollout evidence.
 */
export function createExperimentCommands(vane?: VaneExperiments): Record<string, Command> {
  return {
    'experiment.prepare': prepare,
    'experiment.start': (ctx, input) => start(ctx, input, vane),
    'experiment.results': (ctx, input) => results(ctx, input, vane),
    'experiment.finish': finish,
  }
}

export const commands: Record<string, Command> = createExperimentCommands()
