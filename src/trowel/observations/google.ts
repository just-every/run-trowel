import { ProviderFailure } from './providers.ts'
import type { Connection, ProviderReport } from './providers.ts'
import { day, list, object, text, url } from './validate.ts'

export interface GoogleOrganicOptions {
  site: string
  property: string
  source: string
  urlPrefixes?: readonly string[]
  accessToken(signal: AbortSignal): Promise<string | null>
  fetch?: typeof fetch
}

function regex(value: string) {
  return value.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&')
}

// Google Search Analytics uses page where Trowel uses url.
const googleField = { query: 'query', url: 'page', country: 'country', device: 'device', date: 'date' } as const

export function googleOrganic(options: GoogleOrganicOptions): Connection {
  const { site, property, source, urlPrefixes } = options
  const endpoint = 'https://searchconsole.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(property) + '/searchAnalytics/query'
  const scopePaths = urlPrefixes?.map(value => {
    const prefix = new URL(url(value, 'connected URL scope'))
    const absolute = prefix.origin + prefix.pathname
    return regex(absolute) + (absolute.endsWith('/') ? '' : '($|/|\\?)')
  }) ?? []
  return {
    site, property, source, urlPrefixes, provider: 'google', method: 'api', kinds: ['organic'],
    async read(request, signal): Promise<ProviderReport> {
      if (request.scope.country && request.scope.country.length !== 3) throw new ProviderFailure('unsupported')
      const token = await options.accessToken(signal)
      if (!token) throw new ProviderFailure('unauthorized')
      const dimensions = request.dimensions.map(key => googleField[key as keyof typeof googleField])
      const filters = Object.entries(request.scope).filter(([, value]) => value != null).map(([key, value]) => ({
        dimension: googleField[key as keyof typeof googleField], operator: 'equals', expression: value,
      }))
      if (scopePaths.length) {
        filters.push({ dimension: 'page', operator: 'includingRegex', expression: '^(' + scopePaths.join('|') + ')' })
      }
      const byDate = request.dimensions.includes('date')
      const response = await (options.fetch ?? fetch)(endpoint, {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate: request.start, endDate: request.end, type: 'web', dimensions,
          ...(filters.length ? { dimensionFilterGroups: [{ groupType: 'and', filters }] } : {}),
          rowLimit: request.rowLimit + 1, dataState: byDate ? 'all' : 'final',
        }),
      })
      if (response.status === 429) throw new ProviderFailure('quota')
      if (response.status === 403) {
        const payload = object(await response.json().catch(() => ({})), 'Google error')
        const error = object(payload.error ?? {}, 'Google error')
        if (error.status === 'RESOURCE_EXHAUSTED' || Array.isArray(error.errors) && error.errors.some(value =>
          ['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded'].includes(
            String(object(value, 'Google error reason').reason)))) {
          throw new ProviderFailure('quota')
        }
        throw new ProviderFailure('unauthorized')
      }
      if (response.status === 401) throw new ProviderFailure('unauthorized')
      if (!response.ok) throw new ProviderFailure('unavailable')

      const body = object(await response.json(), 'Google report')
      const metadata = object(body.metadata ?? {}, 'Google freshness')
      const incomplete = text(metadata, 'first_incomplete_date', 10)
      const freshThrough = incomplete ? new Date(Date.parse(day(incomplete, 'first incomplete date')) - 86400_000).toISOString().slice(0, 10) : null
      const rows = list(body.rows ?? [], 'Google rows', request.rowLimit + 1).map(value => {
        const row = object(value, 'Google row')
        const values = list(row.keys ?? [], 'Google row keys', dimensions.length)
        if (values.length !== dimensions.length) throw new ProviderFailure('unavailable')
        const scope = Object.fromEntries(request.dimensions.filter(key => key !== 'date').map(key =>
          [key, values[request.dimensions.indexOf(key)]]))
        // Search Analytics returns device keys such as MOBILE and DESKTOP.
        if (typeof scope.device === 'string') scope.device = scope.device.toLowerCase()
        const date = byDate ? day(values[request.dimensions.indexOf('date')], 'Google row date') : undefined
        return {
          scope, start: date, end: date,
          metrics: { clicks: row.clicks, impressions: row.impressions, averagePosition: row.position, ctr: row.ctr },
        }
      })
      const queryLimited = request.dimensions.includes('query') || !!request.scope.query
      const note = [
        incomplete && 'Google marked ' + incomplete + ' and later data incomplete',
        queryLimited && 'Google can omit anonymized queries and return only top rows',
        !rows.length && 'Google returned no rows in this window',
      ].filter(Boolean).join('. ') || null
      return {
        coverage: { state: incomplete ? 'late' : !rows.length ? 'empty' : queryLimited ? 'partial' : 'reported', note, freshThrough },
        rows,
      }
    },
  }
}
