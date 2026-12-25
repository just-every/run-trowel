import { PrivateAddress, publicName } from '../change/public.ts'
import { Invalid, type Context } from '../model.ts'
import { publicUrl, urlLimit } from './urls.ts'

export const agent = 'TrowelAudit'
export const networkLimits = {
  requests: 28,
  redirects: 5,
  intervalMs: 200,
  runMs: 18_000,
  requestMs: 8000,
  totalBytes: 2 * 1024 * 1024,
  bodyBytes: { proof: 1024, robots: 512 * 1024, sitemap: 256 * 1024, page: 1024 * 1024 },
} as const

type Purpose = keyof typeof networkLimits.bodyBytes
type Stop = 'request_limit' | 'time_limit' | 'origin_rate_limit' | 'timeout' | 'network_error' | 'private_address' | 'unreachable'
export type Skip = Stop | 'outside_scope' | 'robots_blocked' | 'robots_unavailable' | 'invalid_redirect' |
  'redirect_loop' | 'redirect_limit'
type BodyState = 'read' | 'omitted' | 'body_limit' | 'total_body_limit' | 'timeout' | 'network_error'

interface Reply {
  status: number
  location: string | null
  contentType: string
  robots: string
  link: string
  linkLimited: boolean
  robotsLimited: boolean
  body: string
  bodyState: BodyState
}

export interface Hop {
  url: string
  status: number | null
  location?: string
}

export interface Trail {
  url: string
  hops: Hop[]
  outcome: 'response' | Skip
  skipped?: string
  reply?: Reply
}

export type Permit = (url: URL, initial: boolean) => Skip | null

const redirectStatuses = new Set([301, 302, 303, 307, 308])
const headerLimit = 4096
const leaseMs = 45_000
/** Cloudflare answers so where it cannot reach a website, for more than one reason. A name that leads into a private range
 * by then is one of them. A server can send the number itself, so it never says why. */
export const unreachableStatus = 530

export class Network {
  private deadline: number
  private lastStart: number | null = null
  private retryMs = 0
  requests = 0
  bytes = 0
  intervalMs: number = networkLimits.intervalMs

  constructor(startedAt: number) {
    this.deadline = startedAt + networkLimits.runMs
  }

  get cooldownMs(): number {
    return Math.max(this.retryMs, this.intervalMs - (Date.now() - (this.lastStart ?? 0)))
  }

  async walk(start: URL, purpose: Purpose, permit: Permit, maxRedirects: number = networkLimits.redirects): Promise<Trail> {
    const hops: Hop[] = []
    const seen = new Set<string>()
    let url = start
    while (true) {
      const denial = permit(url, hops.length === 0)
      if (denial) return { url: hops.at(-1)?.url ?? url.href, hops, outcome: denial, skipped: url.href }
      if (seen.has(url.href)) return { url: hops.at(-1)?.url ?? url.href, hops, outcome: 'redirect_loop', skipped: url.href }
      if (hops.length > maxRedirects) return { url: hops.at(-1)!.url, hops, outcome: 'redirect_limit', skipped: url.href }

      seen.add(url.href)
      const reply = await this.get(url, purpose)
      if (typeof reply === 'string') {
        if (reply === 'network_error' || reply === 'timeout') hops.push({ url: url.href, status: null })
        if (reply === 'unreachable') hops.push({ url: url.href, status: unreachableStatus })
        return { url: url.href, hops, outcome: reply, skipped: url.href }
      }

      hops.push({ url: url.href, status: reply.status, ...(reply.location && { location: reply.location.slice(0, urlLimit) }) })
      if (!redirectStatuses.has(reply.status)) return { url: url.href, hops, outcome: 'response', reply }
      const next = reply.location && publicUrl(reply.location, url)
      if (!next) return { url: url.href, hops, outcome: 'invalid_redirect', skipped: reply.location?.slice(0, urlLimit) }
      url = next
    }
  }

  private async get(url: URL, purpose: Purpose): Promise<Reply | Stop> {
    if (this.retryMs > 0) return 'origin_rate_limit'
    if (this.requests >= networkLimits.requests) return 'request_limit'
    const wait = Math.max(0, (this.lastStart ?? 0) + this.intervalMs - Date.now())
    if (Date.now() + wait >= this.deadline) return 'time_limit'
    if (wait) await new Promise<void>(resolve => setTimeout(resolve, wait))

    const remaining = this.deadline - Date.now()
    if (remaining <= 0) return 'time_limit'
    this.requests++
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.min(remaining, networkLimits.requestMs))
    try {
      // Every name is looked up before each request, redirects included, so most refusals come with a reason. fetch()
      // then looks it up again by itself. What holds there is Cloudflare's to say: it documents that a deployed Worker
      // opens no name that leads into a private range at that moment.
      // https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections
      // Local workerd does not hold this, so a copy on somebody's computer opens nothing at all, see pages.ts.
      if (!await publicName(url.hostname, controller.signal)) return 'network_error'
      this.lastStart = Date.now()
      const response = await fetch(url.href, {
        method: 'GET',
        redirect: 'manual',
        cache: 'no-store',
        headers: { 'User-Agent': agent + '/1.0', Accept: '*/*' },
        signal: controller.signal,
      })
      const { status, headers } = response
      if (status === unreachableStatus) {
        void response.body?.cancel().catch(() => {})
        return 'unreachable'
      }
      const contentType = (headers.get('content-type') ?? '').slice(0, 160)
      const robots = headers.get('x-robots-tag') ?? ''
      const link = headers.get('link') ?? ''
      const retry = headers.get('retry-after')
      if (status === 429 || (status === 503 && retry)) this.retryMs = retryDelay(retry)
      const result: Reply = {
        status, location: headers.get('location'), contentType,
        robots: robots.slice(0, headerLimit), robotsLimited: robots.length > headerLimit,
        link: link.slice(0, headerLimit), linkLimited: link.length > headerLimit,
        body: '', bodyState: 'omitted',
      }

      const html = /^\s*(?:text\/html|application\/xhtml\+xml)(?:\s*;|\s*$)/i.test(contentType)
      if (status !== 200 || (purpose === 'page' && !html)) {
        void response.body?.cancel().catch(() => {})
        return result
      }
      if (!response.body) return { ...result, bodyState: 'read' }

      const cap = networkLimits.bodyBytes[purpose]
      const available = networkLimits.totalBytes - this.bytes
      const limit = Math.min(cap, available)
      const exceeded = cap <= available ? 'body_limit' : 'total_body_limit'
      if (limit <= 0 || Number(headers.get('content-length')) > limit) {
        void response.body.cancel().catch(() => {})
        return { ...result, bodyState: exceeded }
      }
      const reader = response.body.getReader()
      const cancel = () => { void reader.cancel().catch(() => {}) }
      controller.signal.addEventListener('abort', cancel, { once: true })
      try {
        const decoder = new TextDecoder()
        let size = 0
        while (true) {
          const { done, value } = await reader.read()
          controller.signal.throwIfAborted()
          if (done) break
          size += value.byteLength
          this.bytes += value.byteLength
          if (size > limit) {
            cancel()
            return { ...result, body: '', bodyState: exceeded }
          }
          result.body += decoder.decode(value, { stream: true })
        }
        result.body += decoder.decode()
        result.bodyState = 'read'
      } catch {
        cancel()
        result.body = ''
        result.bodyState = controller.signal.aborted ? 'timeout' : 'network_error'
      } finally {
        controller.signal.removeEventListener('abort', cancel)
        reader.releaseLock()
      }
      return result
    } catch (error) {
      if (error instanceof PrivateAddress) return 'private_address'
      return controller.signal.aborted ? 'timeout' : 'network_error'
    } finally {
      clearTimeout(timer)
    }
  }
}

function retryDelay(header: string | null): number {
  const value = header && (/^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now())
  return Math.min(86_400_000, Math.max(1000, value || 60_000))
}

/** How often a read asks whether the one before it has ended. */
const pollMs = 1000

/** One read of a website at a time. `patience` is how long this one waits for its turn, for example when several pages are approved together. */
export async function withEgress<T>(ctx: Context, origin: string, operation: (network: Network) => Promise<T>, patience = 0): Promise<T> {
  const lease = crypto.randomUUID(), asked = Date.now()
  let now = asked
  const claim = () => ctx.db.prepare(
    'INSERT INTO trowel_site_egress (origin, lease, available_at) VALUES (?, ?, ?) ' +
    'ON CONFLICT (origin) DO UPDATE SET lease = excluded.lease, available_at = excluded.available_at ' +
    'WHERE trowel_site_egress.available_at <= ? RETURNING lease',
  ).bind(origin, lease, now + leaseMs, now).first<{ lease: string }>()
  while (!await claim()) {
    // A read that has ended leaves its pause behind without a lease, so how long that takes is known.
    const held = patience ? await ctx.db.prepare('SELECT lease,available_at AS free FROM trowel_site_egress WHERE origin=?').bind(origin).first<{ lease: string; free: number }>() : null
    const wait = held?.lease ? pollMs : Math.max(networkLimits.intervalMs, (held?.free ?? 0) - now)
    if (now + wait > asked + patience) throw new Invalid('An audit or origin cooldown is already active', 429)
    await new Promise(done => setTimeout(done, wait))
    now = Date.now()
  }

  const network = new Network(now)
  try {
    return await operation(network)
  } finally {
    await ctx.db.prepare("UPDATE trowel_site_egress SET lease = '', available_at = ? WHERE origin = ? AND lease = ?")
      .bind(Date.now() + network.cooldownMs, origin, lease).run()
  }
}
