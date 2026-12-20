import { confirm } from '../experiments/attribution.ts'
import { Invalid, type Context, type Input } from '../model.ts'
import { checkEventId, loadRelease, record } from './receipts.ts'

export interface GoalConfig {
  secret: string
}

// One high-entropy installation secret from a Worker secret binding signs goals for any release it names.
// Sign the UTF-8 JSON tuple below with HMAC-SHA256 and send lowercase hex.
// timestamp is Unix seconds. Retries can re-sign with the same opaque eventId.
export async function recordSignedGoal(ctx: Context, input: Input, config: GoalConfig): Promise<void> {
  const encoder = new TextEncoder()
  const secret = typeof config?.secret === 'string' ? encoder.encode(config.secret) : null
  if (!secret || secret.byteLength < 32) throw new Invalid('Downstream goals are not configured', 503)

  const { releaseId, eventId, timestamp, signature } = input
  checkEventId(eventId)
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) ||
      typeof signature !== 'string' || signature.length !== 64 || /[^0-9a-f]/.test(signature)) {
    throw new Invalid('Check timestamp and signature')
  }

  const now = Math.floor(Date.parse(ctx.now) / 1000)
  if (typeof releaseId !== 'string' || !releaseId || releaseId.length > 128 || !(Math.abs(now - timestamp) <= 300)) {
    throw new Invalid('Invalid goal signature', 401)
  }

  const mac = new Uint8Array(32)
  for (let i = 0; i < mac.length; i++) mac[i] = Number.parseInt(signature.slice(i * 2, i * 2 + 2), 16)

  const { clickId, goal, occurredAt } = input
  let experiment
  if (clickId !== undefined || goal !== undefined || occurredAt !== undefined) {
    if (typeof clickId !== 'string' || !/^[0-9a-f]{64}$/.test(clickId) ||
      typeof goal !== 'string' || !goal || goal.length > 160 || typeof occurredAt !== 'string' ||
      !(Date.parse(occurredAt) <= Date.parse(ctx.now)) || new Date(occurredAt).toISOString() !== occurredAt) {
      throw new Invalid('Check clickId, goal and occurredAt')
    }
    experiment = { clickId, goal, occurredAt }
  }
  const payload = encoder.encode(JSON.stringify(experiment
    ? ['trowel.goal.v2', ctx.origin, releaseId, clickId, goal, occurredAt, eventId, timestamp]
    : ['trowel.goal.v1', ctx.origin, releaseId, eventId, timestamp]))
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  if (!await crypto.subtle.verify('HMAC', key, mac, payload)) throw new Invalid('Invalid goal signature', 401)

  if (experiment) return confirm(ctx, releaseId, experiment.clickId, experiment.goal, eventId, Date.parse(experiment.occurredAt))
  const release = await loadRelease(ctx, releaseId)
  await record(ctx, release, 'goal', eventId)
}
