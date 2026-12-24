import { inspect, htmlLimits } from './html.ts'
import { agent, type Network, type Permit, type Trail, networkLimits } from './network.ts'
import { parseRobots } from './robots.ts'
import { parseSitemap, sitemapLocationLimit } from './sitemap.ts'
import { crawlable, publicUrl, type Scope } from './urls.ts'

export const crawlLimits = { pages: 10, sitemapFiles: 3, sitemapLocations: sitemapLocationLimit, pending: 64, skips: 64 }

type Kind = 'robots' | 'sitemap' | 'page'
type Source = 'entry' | 'sitemap' | 'link' | 'recheck'

function trace(trail: Trail) {
  return {
    url: trail.url, hops: trail.hops, outcome: trail.outcome, ...(trail.skipped !== undefined && { skipped: trail.skipped }),
    status: trail.reply?.status ?? null, body: trail.reply?.bodyState ?? null,
  }
}

function protectedStatus(status: number | null): boolean {
  return status === 401 || status === 403 || status === 407
}

function pageReceipt(requested: URL, source: Source, trail: Trail) {
  const reply = trail.reply
  const status = reply?.status ?? null
  const success = status !== null && status >= 200 && status < 300
  const evidence = success && reply ? inspect(new URL(trail.url), reply) : null
  let outcome: string = trail.outcome
  if (reply) {
    if (protectedStatus(status)) outcome = 'protected'
    else if (status === 404 || status === 410) outcome = 'missing'
    else if (status === 429) outcome = 'origin_rate_limit'
    else if (!success) outcome = 'http_error'
    else if (evidence?.html) outcome = 'html'
    else if (reply.bodyState !== 'omitted') outcome = reply.bodyState
    else outcome = 'unparsed'
  }
  return {
    requestedUrl: requested.href, source, ...trace(trail), outcome,
    contentType: reply?.contentType || null, xRobotsTag: reply?.robots || null, evidence,
    render: evidence?.html ? (evidence.html.scripts ? 'javascript_unrendered' : 'static_html') : 'unexamined',
    indexState: 'unknown',
  } as const
}

export type PageReceipt = ReturnType<typeof pageReceipt>

export async function crawl(
  network: Network, site: Scope, seeds: URL[], discover: boolean, recheckLinks?: Map<string, Set<string>>, follow = true,
) {
  const skips: { kind: Kind; url: string; reason: string; from?: string }[] = []
  let skipsLimited = false
  function skip(kind: Kind, url: string, reason: string, from?: string) {
    if (skips.length < crawlLimits.skips) skips.push({ kind, url, reason, ...(from !== undefined && { from }) })
    else skipsLimited = true
  }

  const robotsUrl = new URL('/robots.txt', site.origin)
  const robotsFetch = await network.walk(robotsUrl, 'robots', (url, initial) =>
    (initial && url.href === robotsUrl.href) || crawlable(site, url) ? null : 'outside_scope')
  const robotsReply = robotsFetch.reply
  const absent = robotsReply?.status === 404 || robotsReply?.status === 410
  const rules = robotsReply?.bodyState === 'read' && !/^\s*</.test(robotsReply.body) &&
    !/^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(robotsReply.contentType)
    ? parseRobots(robotsReply.body) : null
  if (rules) network.intervalMs = Math.max(network.intervalMs, rules.delay)
  const robots = {
    ...trace(robotsFetch),
    state: rules ? 'rules' : absent ? 'missing' : protectedStatus(robotsReply?.status ?? null) ? 'protected' : 'unavailable',
    crawlDelayMs: rules?.delay ?? null,
    sitemapDirectivesLimited: rules?.sitemapsLimited ?? false,
  }
  if (!rules && !absent) skip('robots', robotsFetch.skipped ?? robotsUrl.href, robots.state)
  const permit: Permit = url => {
    if (!crawlable(site, url)) return 'outside_scope'
    if (absent) return null
    // That the website cannot be opened at all explains more than the file that could not be read there.
    if (!rules) return robotsFetch.outcome === 'private_address' || robotsFetch.outcome === 'unreachable' ? robotsFetch.outcome : 'robots_unavailable'
    return rules.allows(url) ? null : 'robots_blocked'
  }

  const pending = new Map<string, { url: URL; source: Source }>()
  const seen = new Set<string>()
  const pages: PageReceipt[] = []
  const sitemaps: (ReturnType<typeof trace> & { state: string; locations: number; limited: boolean })[] = []

  function queue(url: URL | null, source: Source, observed: string, from?: string) {
    if (!url || !crawlable(site, url)) {
      skip('page', url?.href ?? observed, url ? 'outside_scope' : 'unsafe_or_unsupported_url', from)
    } else if (!seen.has(url.href) && !pending.has(url.href)) {
      if (pending.size < crawlLimits.pending) pending.set(url.href, { url, source })
      else skip('page', url.href, 'pending_limit', from)
    }
  }

  function expand(page: PageReceipt) {
    const evidence = page.evidence
    if (!evidence?.html) return
    const wanted = recheckLinks?.get(page.requestedUrl)
    const nofollow = evidence.limited.directives || evidence.directives.some(directive =>
      (directive.agent === '*' || directive.agent === agent.toLowerCase()) &&
      (directive.values.includes('nofollow') || directive.values.includes('none')))
    for (const link of evidence.html.links) {
      if (recheckLinks && (!link.url || !wanted?.has(link.url))) continue
      if (nofollow || link.nofollow) {
        skip('page', link.url ?? link.observed, 'nofollow', page.url)
      } else {
        queue(link.url ? new URL(link.url) : null, 'link', link.observed, page.url)
      }
    }
  }

  async function visit() {
    const item = pending.values().next().value
    if (!item) return null
    pending.delete(item.url.href)
    seen.add(item.url.href)
    const trail = await network.walk(item.url, 'page', permit)
    const page = pageReceipt(item.url, item.source, trail)
    pages.push(page)
    if (trail.outcome !== 'response' || page.outcome === 'protected' || page.outcome === 'origin_rate_limit') {
      skip('page', trail.skipped ?? item.url.href, page.outcome, item.url.href)
    }
    return page
  }

  async function discoverSitemaps() {
    const found = rules?.sitemaps.length ? rules.sitemaps : [site.origin + (site.scope === '/' ? '' : site.scope) + '/sitemap.xml']
    const candidates = found.map(value => ({ value, from: robotsUrl.href }))
    const sitemapSeen = new Set<string>()
    for (const { value, from } of candidates) {
      const url = publicUrl(value)
      if (!url || !crawlable(site, url)) {
        skip('sitemap', url?.href ?? value, url ? 'outside_scope' : 'unsafe_or_unsupported_url', from)
        continue
      }
      if (sitemapSeen.has(url.href)) continue
      sitemapSeen.add(url.href)
      if (sitemaps.length >= crawlLimits.sitemapFiles) {
        skip('sitemap', url.href, 'sitemap_limit', from)
        continue
      }
      const trail = await network.walk(url, 'sitemap', permit)
      const parsed = trail.reply?.bodyState === 'read' ? parseSitemap(trail.reply.body) : null
      const status = trail.reply?.status ?? null
      const state = parsed?.kind ?? (protectedStatus(status) ? 'protected' : status === 404 || status === 410 ? 'missing'
        : trail.outcome !== 'response' ? trail.outcome : trail.reply?.bodyState === 'read' ? 'invalid_xml' : 'unavailable')
      sitemaps.push({ ...trace(trail), state, locations: parsed?.locations.length ?? 0, limited: parsed?.limited ?? false })
      if (!parsed) skip('sitemap', trail.skipped ?? url.href, state, from)
      else if (parsed.kind === 'sitemapindex') {
        for (const value of parsed.locations) candidates.push({ value, from: trail.url })
      } else {
        for (const value of parsed.locations) queue(publicUrl(value), 'sitemap', value, trail.url)
      }
    }
  }

  for (const url of seeds) queue(url, recheckLinks ? 'recheck' : 'entry', url.href)
  const first = await visit()
  if (discover && (rules || absent)) await discoverSitemaps()
  if (first && follow) expand(first)
  while (pending.size && pages.length < crawlLimits.pages) {
    const page = await visit()
    if (page) expand(page)
  }
  for (const { url } of pending.values()) skip('page', url.href, 'page_limit')
  return {
    robots, sitemaps, pages, skips, skipsLimited,
    budget: {
      ...networkLimits, ...crawlLimits, html: htmlLimits, intervalMs: network.intervalMs,
      usedRequests: network.requests, receivedBytes: network.bytes, sampledPages: pages.length, sampledSitemaps: sitemaps.length,
    },
  }
}
