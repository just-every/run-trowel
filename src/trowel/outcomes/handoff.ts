// Ordinary clicks share a release reference. An opted-in experiment also
// carries a distinct opaque click reference to the trusted receiver.
export interface Handoff {
  destination: string
  secret: string
}

const encoder = new TextEncoder()
const parameter = 'trowel_ref'

export function configuredHandoff(env: { TROWEL_GOAL_DESTINATION?: string, TROWEL_GOAL_SECRET?: string }): Handoff | undefined {
  const { TROWEL_GOAL_DESTINATION: destination, TROWEL_GOAL_SECRET: secret } = env
  if (!destination || !secret || encoder.encode(secret).byteLength < 32) return
  const url = URL.parse(destination)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.searchParams.has(parameter)) return
  return { destination: url.href, secret }
}

function payload(origin: string, destination: string, releaseId: string, clickId?: string) {
  if (clickId) return encoder.encode(JSON.stringify(['trowel.cta.v2', origin, destination, releaseId, clickId]))
  return encoder.encode(JSON.stringify(['trowel.cta.v1', origin, destination, releaseId]))
}

function key(secret: string, usage: 'sign' | 'verify') {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage])
}

function append(target: URL, value: string) {
  // URLSearchParams.append would also re-encode the existing query.
  target.search += (target.search ? '&' : '?') + parameter + '=' + value
}

export async function attachReference(target: URL, origin: string, releaseId: string, config: Handoff, clickId?: string) {
  if (target.href !== config.destination) return
  const signature = await crypto.subtle.sign('HMAC', await key(config.secret, 'sign'), payload(origin, target.href, releaseId, clickId))
  const tag = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('')
  append(target, releaseId + '.' + (clickId ? clickId + '.' : '') + tag)
}

// For the connected receiver. Supply the trusted installation origin and the
// exact configured CTA, including any fragment that browsers omit on the wire.
export async function readHandoff(request: URL, origin: string, config: Handoff) {
  const values = request.searchParams.getAll(parameter)
  if (values.length !== 1) return null
  const match = /^([0-9a-f-]{36})\.(?:([0-9a-f]{64})\.)?([0-9a-f]{64})$/.exec(values[0])
  if (!match) return null
  const [, releaseId, clickId, tag] = match
  const destination = new URL(config.destination)
  const href = destination.href
  append(destination, values[0])
  if (request.origin !== destination.origin || request.pathname !== destination.pathname || request.search !== destination.search) return null
  const signature = Uint8Array.from(tag.match(/../g)!, pair => Number.parseInt(pair, 16))
  const valid = await crypto.subtle.verify('HMAC', await key(config.secret, 'verify'), signature,
    payload(origin, href, releaseId, clickId))
  return valid ? { releaseId, clickId } : null
}

export async function readGoalReference(request: URL, origin: string, config: Handoff): Promise<string | null> {
  return (await readHandoff(request, origin, config))?.releaseId ?? null
}
