import { field, Invalid } from '../model.ts'
import type { Context, Input } from '../model.ts'
import { convertVisit, exposeVisit, reserveVisit, visitFrom } from './receipts.ts'
import type { Visit } from './receipts.ts'
import { findExperiment, identifier, publicUrl, releaseFor, routedExperiment } from './store.ts'
import type { Arm, ConsentMode, Experiment } from './store.ts'
import type { VaneExperiments } from './vane.ts'

export type Consent = 'pending' | 'denied' | 'interacted' | 'granted'

type Route =
  | { kind: 'control' | 'finished'; experimentId: string; releaseId: string }
  | {
      kind: 'assigned'
      experimentId: string
      releaseId: string
      arm: Arm
      expiresAt: string | null
      visit: Visit
    }

function eligible(mode: ConsentMode, consent: Consent): boolean {
  return consent === 'granted' || (mode === 'interaction' && consent === 'interacted')
}

export function requireVane(vane?: VaneExperiments): VaneExperiments {
  if (!vane) throw new Invalid('Vane experiment connector unavailable', 503)
  return vane
}

function finishedRoute(experiment: Experiment): Route | undefined {
  if (experiment.finished) {
    return { kind: 'finished', experimentId: experiment.id, releaseId: experiment.finished.releaseId }
  }
}

function armForRelease(experiment: Experiment, releaseId: string): Arm | undefined {
  if (releaseId === experiment.config.controlReleaseId) return 'control'
  if (releaseId === experiment.config.treatmentReleaseId) return 'treatment'
}

/**
 * Call on the verified campaign route with the actual HTTPS Request URL. Keep its
 * query and serve releaseId at the same URL. Null leaves routing to the host.
 * Resolve consent at the host. Pending includes every first load before any
 * interaction. Interacted means the site permits measurement after interaction.
 * Granted means interaction and affirmative measurement consent. Denied includes
 * withdrawal. Use pending/denied without identifiers and discard identifiers on
 * withdrawal. The host applies its privacy, request-origin and Pause gates.
 *
 * After eligibility, generate independent crypto.randomUUID() assignmentId and
 * visitId values at the first-party boundary. Reuse assignmentId until expiresAt
 * and visitId only for retries of the same visit. Replace both on expiry and
 * clear old attribution when the experiment changes. Keep IDs out of URLs,
 * cookies and logs. Serve personalized responses with Cache-Control: private,
 * no-store. Record exposures only for the randomized presentation, after the
 * eligibility interaction. A finished route serves its recorded winner until
 * a later experiment starts for the URL.
 */
export async function routeExperiment(
  ctx: Context, consent: Consent, input: Input, vane?: VaneExperiments,
): Promise<Route | null> {
  const url = publicUrl(field(input, 'url', 4096), true)
  const experiment = await routedExperiment(ctx, url)
  if (!experiment) return null

  const { id: experimentId, config } = experiment
  const finished = finishedRoute(experiment)
  if (finished) return finished
  if (!eligible(config.consentMode, consent)) {
    return { kind: 'control', experimentId, releaseId: config.controlReleaseId }
  }

  const visit = visitFrom(input)
  const measurement = config.measurement
  if (measurement.source === 'local') {
    const assignment = await reserveVisit(ctx, experimentId, visit, measurement.assignmentWindowSeconds, measurement.treatmentPercent)
    if (assignment) {
      return {
        kind: 'assigned', experimentId, visit, arm: assignment.arm,
        releaseId: releaseFor(config, assignment.arm),
        expiresAt: new Date(assignment.expires_at).toISOString(),
      }
    }
    const current = await routedExperiment(ctx, url)
    const winner = current && finishedRoute(current)
    if (winner) return winner
    throw new Invalid('Assignment expired, visit identifiers changed or the route changed', 409)
  }

  const assigned = await requireVane(vane).assign(measurement.mapping, visit)
  const current = await routedExperiment(ctx, url)
  if (!current || current.id !== experimentId) throw new Invalid('Experiment route changed', 409)
  const winner = finishedRoute(current)
  if (winner) return winner
  const mapping = measurement.mapping
  if (assigned.variantId !== mapping.controlVariantId && assigned.variantId !== mapping.treatmentVariantId) {
    throw new Invalid('Vane assignment did not match the mapped variants', 502)
  }
  if (assigned.expiresAt !== null && !(Date.parse(assigned.expiresAt) > Date.parse(ctx.now))) {
    throw new Invalid('Vane returned an expired or invalid assignment', 502)
  }
  const arm = assigned.variantId === mapping.controlVariantId ? 'control' : 'treatment'
  return {
    kind: 'assigned', experimentId, visit, arm,
    releaseId: releaseFor(config, arm), expiresAt: assigned.expiresAt,
  }
}

/**
 * After confirming the assigned release was shown, pass its actual releaseId,
 * experimentId and the two visit IDs from routing. Resolve consent again on each
 * call. Retries with the same visit can change the counts only once.
 */
export async function recordExperimentExposure(
  ctx: Context, consent: Consent, input: Input, vane?: VaneExperiments,
): Promise<boolean> {
  const experiment = await findExperiment(ctx, identifier(input, 'experimentId'))
  if (!experiment?.started || experiment.finished || !eligible(experiment.config.consentMode, consent)) return false
  const arm = armForRelease(experiment, identifier(input, 'releaseId'))
  if (!arm) return false
  const visit = visitFrom(input)
  const measurement = experiment.config.measurement
  if (measurement.source === 'local') return exposeVisit(ctx, experiment.id, visit, arm)

  const mapping = measurement.mapping
  const variantId = arm === 'control' ? mapping.controlVariantId : mapping.treatmentVariantId
  return requireVane(vane).expose(mapping, { ...visit, variantId })
}

/**
 * Call from the verified PAGE-007 goal handler. Supply the goal name, a stable
 * opaque eventId, occurredAt (ISO UTC), and experimentId and visit IDs bound to
 * that verified receipt. Resolve current consent at the host. Pass no contact or
 * form data. Previously exposed local visits can convert through assignment
 * expiry even after finish. Each visit and each goal receipt count at most once.
 */
export async function recordExperimentConversion(
  ctx: Context, consent: Consent, input: Input, vane?: VaneExperiments,
): Promise<boolean> {
  const experiment = await findExperiment(ctx, identifier(input, 'experimentId'))
  if (!experiment?.started || experiment.config.metric === 'leads' || !eligible(experiment.config.consentMode, consent)) return false
  if (identifier(input, 'goal') !== experiment.config.goal) return false

  const eventId = identifier(input, 'eventId')
  const occurredAt = field(input, 'occurredAt', 30)
  const time = Date.parse(occurredAt)
  const canonical = occurredAt.length === 20 ? occurredAt.replace(/Z$/, '.000Z') : occurredAt
  if (!Number.isFinite(time) || new Date(time).toISOString() !== canonical || time > Date.parse(ctx.now)) {
    throw new Invalid('Check occurredAt')
  }

  const visit = visitFrom(input)
  const measurement = experiment.config.measurement
  if (measurement.source === 'local') return convertVisit(ctx, experiment.id, visit, eventId, time)
  return requireVane(vane).convert(measurement.mapping, { ...visit, eventId, occurredAt })
}
