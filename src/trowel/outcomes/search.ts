import { field, Invalid, type Context, type Input, type Observation, type Release } from '../model.ts'
import { provenance, scope, type Coverage, type Evidence } from '../observations/evidence.ts'
import { identifier, keys, number, text, window } from '../observations/validate.ts'

const day = 86400000
const date = (time: number) => new Date(time).toISOString().slice(0, 10)
const ctr = (clicks: number | null, impressions: number | null) =>
  clicks !== null && impressions !== null && impressions > 0 ? clicks / impressions : null

type Range = { start: string, end: string }
type Counts = { clicks: number | null, impressions: number | null }
type Row = { body: string, position: number | null, state: Coverage['state'] | null, freshThrough: string | null, confirmedAt: string }

// A report can cover several days. Never prorate one across a boundary, sum overlapping
// intervals, fill a gap with zero or average daily percentages.
function totals(range: Range, reports: (Range & Counts & Pick<Row, 'state'>)[], today: string, truncated: boolean) {
  const elapsed = range.end < today
  let next = range.start
  const contiguous = reports.every(report => {
    if (report.start !== next) return false
    next = date(Date.parse(report.end) + day)
    return true
  })
  const complete = elapsed && !truncated && contiguous && next > range.end
  function sum(key: keyof Counts) {
    if (!complete) return null
    let value = 0
    for (const report of reports) {
      const count = report[key]
      if (count === null) return null
      value += count
    }
    return value
  }
  // Complete dates do not establish complete query coverage (e.g. anonymized queries).
  const limited = !complete || reports.some(report => report.state !== 'reported')
  const clicks = sum('clicks'), impressions = sum('impressions')
  return { ...range, elapsed, complete, limited, clicks, impressions, ctr: ctr(clicks, impressions) }
}

export async function searchSeries(ctx: Context, release: Release, days?: number) {
  const row = await ctx.db.prepare(`SELECT json_extract(r.body,'$.observation') observation, e.body evidence
    FROM tw_revisions r LEFT JOIN tw_search_evidence e ON e.id=json_extract(r.body,'$.observation.id')
    WHERE r.id=?`).bind(release.revision).first<{ observation: string, evidence: string | null }>()
  const source: Observation | null = row?.observation ? JSON.parse(row.observation) : null
  const releaseUrl = release.url
  if (!source || source.siteRead) {
    return { query: null, url: null, releaseUrl, observationId: null, scope: 'unmeasured', cohort: null,
      reports: [], truncated: false, reportedThrough: null, lagDays: null, window: null,
      note: 'No search report is linked. A company quotation supplies no search measurements.' }
  }

  // Match the structured evidence behind the revision, never a provider name parsed
  // out of the editor's free-text coverage. Manual reports have no provider identity.
  const evidence: Evidence | null = row?.evidence ? JSON.parse(row.evidence) : null
  const cohort = {
    source: source.source, site: evidence?.site ?? null, provider: evidence?.provider ?? null,
    property: evidence?.property ?? null, method: evidence?.method ?? null,
    country: evidence?.scope.country ?? null, device: evidence?.scope.device ?? null,
    manualCoverage: evidence ? null : source.coverage,
  }
  const sameUrl = source.url === releaseUrl
  const published = date(Date.parse(release.publishedAt))
  const today = date(Date.parse(ctx.now))
  // Provider dates have no time of day. The publication date can straddle the change.
  const range = days && sameUrl ? {
    start: date(Date.parse(published) + day), end: date(Date.parse(published) + days * day),
  } : null
  const bounds = range ?? (sameUrl ? { start: '', end: today } : source)
  const limit = Math.max(days ?? 0, 100)
  const { sql, values } = correctedReports(ctx, source.query, cohort, bounds, range ? days ?? null : null,
    { url: source.url, sameUrl })
  const { results } = await ctx.db.prepare(sql + `
    SELECT body, position, state, freshThrough, confirmedAt FROM selected
    ORDER BY lastDay DESC, firstDay DESC LIMIT ?
  `).bind(...values, limit + 1).all<Row>()
  const summary = summarize(results, limit, published, today, range)
  const { reportedThrough, lagDays } = summary
  return {
    query: source.query, url: source.url, releaseUrl, observationId: source.id, cohort,
    scope: sameUrl ? 'same-url' : source.url ? 'different-url' : 'no-url', ...summary,
    note: (sameUrl ? '' : `The observation ${source.url ? 'describes a different URL' : 'names no URL, so no search row can be tied to this page'}. Its source dates are context only. `) +
      (reportedThrough ? `Latest reported day in this selection is ${reportedThrough}, ${lagDays} days before this reading.` :
        'No completed search dates in this selection.') +
      ' Provider search clicks are separate from page clicks. Coverage limits still apply.',
  }
}

type Cohort = {
  source: string, site: string | null, provider: string | null, property: string | null, method: string | null,
  country: string | null, device: string | null, manualCoverage: string | null,
}

function correctedReports(ctx: Context, query: string, cohort: Cohort, bounds: Range, days: number | null,
  target?: { url: string, sameUrl: boolean }) {
  // Sync stores identical evidence just once. A later run may confirm the original
  // value again after a correction. Replaying an operation creates no new run.
  const sql = `
    WITH confirmations AS (
      SELECT item.value id, r.captured, r.rowid sequence,
        json_extract(r.body,'$.coverage.freshThrough') fresh,
        json_extract(r.body,'$.coverage.state') state
      FROM tw_search_runs r, json_each(r.body,'$.evidence') item
      WHERE r.site=? AND json_extract(r.body,'$.request.kind')='organic'
        AND json_extract(r.body,'$.request.end')>=? AND json_extract(r.body,'$.request.start')<=?
    ), candidates AS (
      SELECT o.body, o.rowid ordinal, coalesce(json_extract(o.body,'$.position'),json_extract(e.body,'$.metrics.averagePosition')) position, c.sequence, json_extract(o.body,'$.url') url,
        json_extract(o.body,'$.start') firstDay, json_extract(o.body,'$.end') lastDay,
        coalesce(c.captured,json_extract(o.body,'$.capturedAt')) confirmedAt,
        json_extract(e.body,'$.coverage.state') state, json_extract(e.body,'$.coverage.freshThrough') freshThrough,
        c.fresh runFresh, c.state runState
      FROM tw_observations o LEFT JOIN tw_search_evidence e ON o.id=e.id
      LEFT JOIN confirmations c ON c.id=o.id
      WHERE json_type(o.body,'$.siteRead') IS NULL
        AND json_extract(o.body,'$.query')=? AND json_extract(o.body,'$.source')=?
        ${target ? "AND json_extract(o.body,'$.url')=?" : ""}
        AND e.site IS ? AND json_extract(e.body,'$.provider') IS ? AND json_extract(e.body,'$.property') IS ?
        AND json_extract(e.body,'$.method') IS ? AND json_extract(e.body,'$.scope.country') IS ?
        AND json_extract(e.body,'$.scope.device') IS ?
        AND (e.id IS NOT NULL OR json_extract(o.body,'$.coverage')=?)
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY url,firstDay,lastDay
        ORDER BY julianday(confirmedAt) DESC, sequence DESC, ordinal DESC) version
      FROM candidates
      WHERE ${target && !target.sameUrl ? 'firstDay=? AND lastDay=?' : 'firstDay>=? AND lastDay<=?'}
        AND lastDay<? AND julianday(confirmedAt)<=julianday(?)
        AND lastDay<=date(confirmedAt)
        AND (state IS NULL OR state IN ('reported','partial') OR state='late' AND freshThrough IS NOT NULL)
        AND (freshThrough IS NULL OR lastDay<=freshThrough)
        AND (runState IS NOT 'late' OR runFresh IS NOT NULL)
        AND (runFresh IS NULL OR lastDay<=runFresh)
    ), latest AS (
      SELECT *, sum(firstDay=lastDay) OVER (PARTITION BY url) daily FROM ranked WHERE version=1
    ), selected AS (
      -- Prefer complete daily coverage for each URL before applying any report limit.
      SELECT * FROM latest WHERE firstDay=lastDay OR daily IS NOT ?
    )`
  const values = [cohort.site, bounds.start, bounds.end, query, cohort.source, ...(target ? [target.url] : []),
    cohort.site, cohort.provider, cohort.property, cohort.method, cohort.country, cohort.device, cohort.manualCoverage,
    bounds.start, bounds.end, date(Date.parse(ctx.now)), ctx.now, days]
  return { sql, values }
}

function summarize(results: Row[], limit: number, published: string, today: string, range: Range | null) {
  const truncated = results.length > limit
  const reports = results.slice(0, limit).reverse().map(({ body, position, state, freshThrough, confirmedAt }) => {
    const { id, start, end, capturedAt, source, impressions, clicks, coverage }: Observation = JSON.parse(body)
    return { id, window: end < published ? 'before' : start > published ? 'after' : 'spans-release',
      start, end, capturedAt, confirmedAt, source, impressions, clicks, ctr: ctr(clicks, impressions), position,
      coverage, state, freshThrough }
  })
  const reportedThrough = reports.at(-1)?.end ?? null
  const lagDays = reportedThrough === null ? null : (Date.parse(today) - Date.parse(reportedThrough)) / day
  return { reports, truncated, reportedThrough, lagDays, window: range ? totals(range, reports, today, truncated) : null }
}

// Search demand belongs to the observed URL. The current route identifies the
// revision to edit, even if it was originally written for a different query.
export async function searchPages(ctx: Context, input: Input) {
  keys(input, ['view', 'site', 'query', 'provider', 'property', 'method', 'source', 'country', 'device',
    'kind', 'start', 'end', 'limit', 'after'])
  if (input.kind !== undefined && input.kind !== 'organic') throw new Invalid('Choose organic search for page comparisons')
  const site = identifier(input, 'site')
  const query = field(input, 'query')
  const { provider, property, method, source } = provenance(input, 'organic')
  const { country, device } = scope({ country: input.country, device: input.device }, 'organic')
  const cohort = { site, provider, property, method, source, country, device, manualCoverage: null }
  const range = window(input)
  const days = (Date.parse(range.end) - Date.parse(range.start)) / day + 1
  if (days > 365) throw new Invalid('Compare at most 365 days')
  const limit = number(input.limit, 'limit', 1, 10) ?? 10
  const after = text(input, 'after', 80) ?? ''
  const reportLimit = Math.max(days, 100)
  const { sql, values } = correctedReports(ctx, query, cohort, range, days)
  type PageRow = Row & { slug: string, releaseId: string, revisionId: string, publishedAt: string, url: string }
  const { results } = await ctx.db.prepare(sql + `, routed AS (
    SELECT s.body, s.position, s.state, s.freshThrough, s.confirmedAt, s.url, t.slug, r.id releaseId,
      json_extract(r.body,'$.revision') revisionId, json_extract(r.body,'$.publishedAt') publishedAt,
      dense_rank() OVER (ORDER BY t.slug) page,
      row_number() OVER (PARTITION BY t.slug ORDER BY s.lastDay DESC, s.firstDay DESC) place
    FROM selected s JOIN tw_releases r ON json_extract(r.body,'$.url')=s.url
    JOIN tw_routes t ON t.current_id=r.id
    WHERE r.action!='unpublish' AND s.url=? || '/p/' || t.slug AND t.slug>?
  )
  SELECT * FROM routed WHERE (page<=? AND place<=?) OR (page=? AND place=1)
  ORDER BY page, place`).bind(...values, ctx.origin, after, limit, reportLimit + 1, limit + 1).all<PageRow>()
  const groups = new Map<string, PageRow[]>()
  for (const row of results) {
    const group = groups.get(row.slug)
    if (group) group.push(row)
    else groups.set(row.slug, [row])
  }
  const today = date(Date.parse(ctx.now))
  const pages = [...groups.values()].slice(0, limit).map(rows => {
    const { slug, releaseId, revisionId, publishedAt, url } = rows[0]
    return { slug, releaseId, revisionId, publishedAt, url,
      ...summarize(rows, reportLimit, date(Date.parse(publishedAt)), today, range) }
  })
  return { query, cohort, ...range, pages, next: groups.size > limit ? pages.at(-1)!.slug : null,
    note: 'These are URL observations, including dates before the current release. Page impressions can overlap. Do not sum them as property totals.' }
}
