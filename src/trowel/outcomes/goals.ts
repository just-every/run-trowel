import { Invalid, type Context, type Input } from '../model.ts'
import { checkEventId, loadRelease, record } from './receipts.ts'

export interface GoalConfig {
  releaseId: string
  secret: string
}

// Use a high-entropy secret per release from a Worker secret binding.
// Sign the UTF-8 JSON tuple below with HMAC-SHA256 and send lowercase hex.
// timestamp is Unix seconds. Retries can re-sign with the same opaque eventId.
export async function recordSignedGoal(ctx: Context, input: Input, config: GoalConfig): Promise<void> {
  const encoder = new TextEncoder()
  const secret = typeof config?.secret === 'string' ? encoder.encode(config.secret) : null
  if (typeof config?.releaseId !== 'string' || !config.releaseId || !secret || secret.byteLength < 32) {
    throw new Invalid('Downstream goals are not configured', 503)
  }

  const { releaseId, eventId, timestamp, signature } = input
  checkEventId(eventId)
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) ||
      typeof signature !== 'string' || signature.length !== 64 || /[^0-9a-f]/.test(signature)) {
    throw new Invalid('Check timestamp and signature')
  }

  const now = Math.floor(Date.parse(ctx.now) / 1000)
  if (releaseId !== config.releaseId || !(Math.abs(now - timestamp) <= 300)) {
    throw new Invalid('Invalid goal signature', 401)
  }

  const mac = new Uint8Array(32)
  for (let i = 0; i < mac.length; i++) mac[i] = Number.parseInt(signature.slice(i * 2, i * 2 + 2), 16)

  const payload = encoder.encode(JSON.stringify(['trowel.goal.v1', ctx.origin, releaseId, eventId, timestamp]))
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  if (!await crypto.subtle.verify('HMAC', key, mac, payload)) throw new Invalid('Invalid goal signature', 401)

  const release = await loadRelease(ctx, releaseId)
  await record(ctx, release, 'goal', eventId)
}
