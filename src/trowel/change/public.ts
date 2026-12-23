import { namedHost, redirect, type Check } from './protocol.ts'

export const maxHtmlBytes = 1024 * 1024

export interface Snapshot {
  status: number
  mediaType: string | null
  sha256: string | null
  location: string | null
  locationSha256: string | null
}

export type Evidence =
  | { outcome: 'http'; response: Snapshot; matches: boolean }
  | { outcome: 'unavailable'; reason: 'dns' | 'request' | 'body_limit' | 'timeout'; status?: number }

export async function digest(value: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

class BodyLimit extends Error {}
/** The name leads to an address that is not on the public internet. */
export class PrivateAddress extends Error {}

function discard(response: Response): void {
  void response.body?.cancel().catch(() => {})
}

async function readBytes(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new Uint8Array(limit)
  const reader = response.body?.getReader()
  if (!reader) return bytes.subarray(0, 0)
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return bytes.subarray(0, length)
      if (value.length > limit - length) throw new BodyLimit()
      bytes.set(value, length)
      length += value.length
    }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function publicIp(type: number, value: string): boolean {
  if (type === 1) {
    if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value)) return false
    const parts = value.split('.').map(Number)
    if (parts.some(part => part > 255)) return false
    const [a, b, c] = parts
    return a > 0 && a < 224 && a !== 10 && a !== 127 &&
      !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
      !(a === 172 && b >= 16 && b <= 31) &&
      // Of 192.0.0.0/16 only 192.0.0.0/24 and the documentation range are set aside. Many websites live in the rest.
      !(a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168 || (b === 88 && c === 99))) &&
      !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
      !(a === 203 && b === 0 && c === 113)
  }
  // Accept IPv6 global unicast only. Exclude transition and special-purpose ranges.
  if (!/^[23][0-9a-f]{3}:[0-9a-f:]+$/i.test(value)) return false
  const host = URL.parse('https://[' + value + ']/')?.hostname
  if (!host || /^\[(?:2002|3ffe|3fff):/.test(host)) return false
  // Of 2001::/16 only 2001::/23 and the documentation range are set aside. Many web servers live in the rest.
  const second = /^\[2001:([0-9a-f]*):/.exec(host)?.[1]
  return second === undefined || (second !== 'db8' && parseInt(second || '0', 16) >= 0x200)
}

async function get(url: URL, accept: string, signal: AbortSignal): Promise<Response> {
  return fetch(url, {
    method: 'GET',
    redirect: 'manual',
    cache: 'no-store',
    headers: { accept, 'cache-control': 'no-cache' },
    signal,
  })
}

// Public DNS preflight augments the trusted origin list and ordinary Worker Internet egress.
// Fetch still does its own resolution. Never use this with private-network egress.
async function addresses(host: string, type: 'A' | 'AAAA', signal: AbortSignal): Promise<number> {
  const url = new URL('https://cloudflare-dns.com/dns-query')
  url.search = new URLSearchParams({ name: host, type }).toString()
  const response = await get(url, 'application/dns-json', signal)
  if (!response.ok) {
    discard(response)
    throw new Error('DNS')
  }
  const document: unknown = JSON.parse(new TextDecoder().decode(await readBytes(response, 16384)))
  if (!document || typeof document !== 'object' || !('Status' in document) || document.Status !== 0) {
    throw new Error('DNS')
  }
  if ('TC' in document && document.TC !== false) throw new Error('DNS')
  if (!('Answer' in document)) return 0
  if (!Array.isArray(document.Answer)) throw new Error('DNS')
  let publicCount = 0
  for (const answer of document.Answer) {
    if (!answer || typeof answer.data !== 'string') throw new Error('DNS')
    if (answer.type === 5 && namedHost(answer.data.replace(/\.$/, '').toLowerCase())) continue
    if (answer.type !== 1 && answer.type !== 28) throw new Error('DNS')
    if (!publicIp(answer.type, answer.data)) throw new PrivateAddress()
    publicCount++
  }
  return publicCount
}

/** Whether a name leads to the public internet and nowhere else. One private address among several refuses it. */
export async function publicName(host: string, signal: AbortSignal): Promise<boolean> {
  const results = await Promise.allSettled([addresses(host, 'A', signal), addresses(host, 'AAAA', signal)])
  const failed = results.filter(result => result.status === 'rejected').map(result => result.reason as unknown)
  if (failed.length) throw failed.find(reason => reason instanceof PrivateAddress) ?? failed[0]
  return results.some(result => result.status === 'fulfilled' && result.value > 0)
}

export function uniqueFragment(html: string, fragment: string): boolean {
  const first = html.indexOf(fragment)
  return first >= 0 && html.indexOf(fragment, first + 1) < 0
}

async function snapshot(response: Response, url: URL, check: Check, exclude: Check): Promise<Evidence> {
  const media = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  const state: Snapshot = {
    status: response.status,
    mediaType: media && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(media) && media.length < 100 ? media : null,
    sha256: null,
    location: null,
    locationSha256: null,
  }
  let matches = false
  if (redirect(response.status)) {
    discard(response)
    const raw = response.headers.get('location')
    if (raw && raw.length <= 2048) {
      const location = URL.parse(raw, url)
      const normalized = location?.href ?? raw
      state.locationSha256 = await digest(normalized)
      if (location && location.origin === url.origin && !location.username && !location.password &&
          !location.search && !location.hash) state.location = normalized
      matches = check.kind === 'redirect' && check.status === state.status && check.location === normalized
    }
  } else {
    const bytes = await readBytes(response, maxHtmlBytes)
    state.sha256 = await digest(bytes)
    if (state.status === 200 && (state.mediaType === 'text/html' || state.mediaType === 'application/xhtml+xml')) {
      const html = check.kind === 'fragment' || exclude.kind === 'fragment' ? new TextDecoder().decode(bytes) : ''
      const expected = check.kind === 'html' && state.sha256 === check.sha256 ||
        check.kind === 'fragment' && uniqueFragment(html, check.html)
      const opposite = exclude.kind === 'html' && state.sha256 === exclude.sha256 ||
        exclude.kind === 'fragment' && html.includes(exclude.html)
      matches = expected && !opposite
    }
  }
  return { outcome: 'http', response: state, matches }
}

export function restorable(evidence: Evidence): evidence is Extract<Evidence, { outcome: 'http' }> {
  if (evidence.outcome !== 'http') return false
  const response = evidence.response
  return response.status >= 200 && response.status < 500 &&
    (response.sha256 !== null || response.locationSha256 !== null)
}

export function sameSnapshot(left: Snapshot, right: Snapshot): boolean {
  return left.status === right.status && left.mediaType === right.mediaType &&
    left.sha256 === right.sha256 && left.locationSha256 === right.locationSha256
}

export async function observe(publicUrl: string, check: Check, exclude: Check): Promise<Evidence> {
  const url = new URL(publicUrl)
  const signal = AbortSignal.timeout(5000)
  if (!await publicName(url.hostname, signal).catch(() => false)) {
    return { outcome: 'unavailable', reason: signal.aborted ? 'timeout' : 'dns' }
  }
  let status: number | undefined
  try {
    const response = await get(url, 'text/html, application/xhtml+xml', signal)
    status = response.status
    return await snapshot(response, url, check, exclude)
  } catch (error) {
    const reason = signal.aborted ? 'timeout' : error instanceof BodyLimit ? 'body_limit' : 'request'
    return { outcome: 'unavailable', reason, status }
  }
}
