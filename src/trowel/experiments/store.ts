import { loopbackOrigin } from '../publishing.ts'
import { field, Invalid } from '../model.ts'
import type { Context, Input, Release } from '../model.ts'
import { receiverState } from '../outcomes/reported-goals.ts'
import type { VaneMapping } from './vane.ts'

export type Arm = 'control' | 'treatment'
export type ConsentMode = 'explicit' | 'interaction'

type Measurement =
  | { source: 'local'; assignmentWindowSeconds: number; minimumSamplePerArm: number; treatmentPercent?: number }
  | { source: 'vane'; mapping: VaneMapping }

export interface Config {
  url: string
  hypothesis: string
  goal: string
  controlReleaseId: string
  treatmentReleaseId: string
  consentMode: ConsentMode
  metric?: 'confirmed' | 'clicks' | 'leads'
  measurement: Measurement
}

export interface Receipt {
  id: string
  actor: string
  at: string
}

export interface FinishReceipt extends Receipt {
  event: 'experiment.ended'
  experimentId: string
  url: string
  releaseId: string
  revision: string
  publishedReleaseId?: string
  superseded?: boolean
  /** Confirmed tests only. Absent where nothing recorded it: an older finish, or another release that ended the test. */
  goalReceiver?: ReturnType<typeof receiverState>
}

export interface Experiment {
  id: string
  config: Config
  prepared: Receipt
  started: (Receipt & { expected?: string }) | null
  finished: FinishReceipt | null
}

interface ExperimentRow {
  id: string
  config: string
  prepared: string
  started: string | null
  finished: string | null
}

export function publicUrl(value: string, routing = false): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Invalid('Check url')
  }
  if ((url.protocol !== 'https:' && !loopbackOrigin(url.href)) || url.username || url.password ||
      (!routing && (url.search || url.hash)) || /[\u0000-\u0020\u007f]/.test(value)) {
    throw new Invalid('Check url')
  }
  return url.origin + url.pathname
}

export function identifier(input: Input, key: string): string {
  const value = field(input, key, 160)
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Invalid('Check ' + key)
  return value
}

function integer(input: Input, key: string, min: number, max: number): number {
  const value = input[key]
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Invalid('Check ' + key)
  }
  return value
}

function measurementConfig(input: Input): Measurement {
  switch (input.source) {
    case 'local':
      return {
        source: 'local',
        assignmentWindowSeconds: integer(input, 'assignmentWindowSeconds', 1, 604800),
        ...(input.treatmentPercent === undefined ? {} : {
          treatmentPercent: integer(input, 'treatmentPercent', 1, 99),
        }),
        minimumSamplePerArm: integer(input, 'minimumSamplePerArm', 1, Number.MAX_SAFE_INTEGER),
      }
    case 'vane': {
      const mapping = {
        siteId: identifier(input, 'vaneSiteId'),
        experimentId: identifier(input, 'vaneExperimentId'),
        goalId: identifier(input, 'vaneGoalId'),
        controlVariantId: identifier(input, 'vaneControlVariantId'),
        treatmentVariantId: identifier(input, 'vaneTreatmentVariantId'),
      }
      if (mapping.controlVariantId === mapping.treatmentVariantId) throw new Invalid('Choose distinct Vane variants')
      return { source: 'vane', mapping }
    }
    default:
      throw new Invalid('Check source')
  }
}

export function readConfig(input: Input): Config {
  const metric = input.metric ?? 'confirmed'
  if (metric !== 'confirmed' && metric !== 'clicks' && metric !== 'leads') throw new Invalid('Check metric')
  const consentMode = input.consentMode
  if (consentMode !== 'explicit' && consentMode !== 'interaction') throw new Invalid('Check consentMode')
  if (metric === 'leads' && (consentMode !== 'explicit' || input.source !== 'local')) {
    throw new Invalid('Choose local measurement with explicit consent')
  }
  return {
    url: publicUrl(field(input, 'url', 2048)),
    hypothesis: field(input, 'hypothesis', 2000),
    goal: identifier(input, 'goal'),
    controlReleaseId: identifier(input, 'controlReleaseId'),
    treatmentReleaseId: identifier(input, 'treatmentReleaseId'),
    consentMode,
    // Existing confirmed plans omit the default from their immutable config.
    ...(metric !== 'confirmed' ? { metric } : {}),
    measurement: measurementConfig(input),
  }
}

export function releaseFor(config: Config, arm: Arm): string {
  return arm === 'control' ? config.controlReleaseId : config.treatmentReleaseId
}

export async function verifiedRelease(ctx: Context, id: string, url: string): Promise<Release> {
  const row = await ctx.db.prepare('SELECT body FROM tw_releases WHERE id = ?').bind(id).first<{ body: string }>()
  if (!row) throw new Invalid('Release not found', 404)
  try {
    const release: Release = JSON.parse(row.body)
    if (release.id === id && typeof release.revision === 'string' && release.revision &&
        typeof release.digest === 'string' && release.digest && typeof release.url === 'string' &&
        typeof release.verifiedAt === 'string' && Number.isFinite(Date.parse(release.verifiedAt)) &&
        publicUrl(release.url) === url) return release
  } catch {
    // Malformed stored releases are unusable.
  }
  throw new Invalid('Choose a verified release for this public URL', 409)
}

export async function verifyPair(ctx: Context, config: Config): Promise<void> {
  const [control, treatment] = await Promise.all([
    verifiedRelease(ctx, config.controlReleaseId, config.url),
    verifiedRelease(ctx, config.treatmentReleaseId, config.url),
  ])
  if (control.revision === treatment.revision) throw new Invalid('Choose distinct release revisions')
}

function decode(row: ExperimentRow | null): Experiment | null {
  if (!row) return null
  return {
    id: row.id,
    config: JSON.parse(row.config),
    prepared: JSON.parse(row.prepared),
    started: row.started && JSON.parse(row.started),
    finished: row.finished && JSON.parse(row.finished),
  }
}

export async function findExperiment(ctx: Context, id: string): Promise<Experiment | null> {
  return decode(await ctx.db.prepare('SELECT * FROM tw_experiments WHERE id = ?').bind(id).first<ExperimentRow>())
}

export async function requireExperiment(ctx: Context, id: string): Promise<Experiment> {
  const experiment = await findExperiment(ctx, id)
  if (!experiment) throw new Invalid('Experiment not found', 404)
  return experiment
}

export async function routedExperiment(ctx: Context, url: string): Promise<Experiment | null> {
  return decode(await ctx.db.prepare(`
    SELECT e.* FROM tw_experiment_routes r JOIN tw_experiments e ON e.id = r.experiment_id WHERE r.url = ?
  `).bind(url).first<ExperimentRow>())
}

export function receipt(ctx: Context): Receipt {
  return { id: crypto.randomUUID(), actor: ctx.actor, at: ctx.now }
}

// Save receiver configuration with the choice. It cannot establish delivery.
export function finishReceipt(ctx: Context, { id, config }: Experiment, releaseId: string, revision: string): FinishReceipt {
  const confirmed = config.measurement.source === 'local' && (config.metric ?? 'confirmed') === 'confirmed'
  return {
    ...receipt(ctx), event: 'experiment.ended', experimentId: id, url: config.url, releaseId, revision,
    ...(confirmed && { goalReceiver: receiverState(ctx) }),
  }
}
