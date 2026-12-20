import type { Context, Observation, Release } from '../model.ts'
import type { Coverage, Evidence } from '../observations/evidence.ts'

const day = 86400000
const date = (time: number) => new Date(time).toISOString().slice(0, 10)
const ctr = (clicks: number | null, impressions: number | null) =>
  clicks !== null && impressions !== null && impressions > 0 ? clicks / impressions : null

type Range = { start: string, end: string }
type Counts = { clicks: number | null, impressions: number | null }
type Row = { body: string, state: Coverage['state'] | null, freshThrough: string | null, confirmedAt: string }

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
  // Sync stores identical evidence just once. A later run may confirm the original
  // value again after a correction. Replaying an operation creates no new run.
  const { results } = await ctx.db.prepare(`
    WITH confirmations AS (
      SELECT item.value id, r.captured, r.rowid sequence,
        json_extract(r.body,'$.coverage.freshThrough') fresh,
        json_extract(r.body,'$.coverage.state') state
      FROM tw_search_runs r, json_each(r.body,'$.evidence') item
      WHERE r.site=? AND json_extract(r.body,'$.request.kind')='organic'
        AND json_extract(r.body,'$.request.end')>=? AND json_extract(r.body,'$.request.start')<=?
    ), candidates AS (
      SELECT o.body, o.rowid ordinal, c.sequence,
        json_extract(o.body,'$.start') firstDay, json_extract(o.body,'$.end') lastDay,
        coalesce(c.captured,json_extract(o.body,'$.capturedAt')) confirmedAt,
        json_extract(e.body,'$.coverage.state') state, json_extract(e.body,'$.coverage.freshThrough') freshThrough,
        c.fresh runFresh, c.state runState
      FROM tw_observations o LEFT JOIN tw_search_evidence e ON o.id=e.id
      LEFT JOIN confirmations c ON c.id=o.id
      WHERE json_type(o.body,'$.siteRead') IS NULL
        AND json_extract(o.body,'$.query')=? AND json_extract(o.body,'$.url')=? AND json_extract(o.body,'$.source')=?
        AND e.site IS ? AND json_extract(e.body,'$.provider') IS ? AND json_extract(e.body,'$.property') IS ?
        AND json_extract(e.body,'$.method') IS ? AND json_extract(e.body,'$.scope.country') IS ?
        AND json_extract(e.body,'$.scope.device') IS ?
        AND (e.id IS NOT NULL OR json_extract(o.body,'$.coverage')=?)
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY firstDay,lastDay
        ORDER BY julianday(confirmedAt) DESC, sequence DESC, ordinal DESC) version
      FROM candidates
      WHERE ${sameUrl ? 'firstDay>=? AND lastDay<=?' : 'firstDay=? AND lastDay=?'}
        AND lastDay<? AND julianday(confirmedAt)<=julianday(?)
        AND lastDay<=date(confirmedAt)
        AND (state IS NULL OR state IN ('reported','partial') OR state='late' AND freshThrough IS NOT NULL)
        AND (freshThrough IS NULL OR lastDay<=freshThrough)
        AND (runState IS NOT 'late' OR runFresh IS NOT NULL)
        AND (runFresh IS NULL OR lastDay<=runFresh)
    )
    SELECT body, state, freshThrough, confirmedAt FROM ranked
    WHERE version=1
      -- Prefer complete daily coverage before overlapping summaries can displace days at the limit.
      AND (firstDay=lastDay OR ? IS NOT (SELECT count(*) FROM ranked WHERE version=1 AND firstDay=lastDay))
    ORDER BY lastDay DESC, firstDay DESC LIMIT ?
  `).bind(cohort.site, bounds.start, bounds.end, source.query, source.url, cohort.source,
    cohort.site, cohort.provider, cohort.property, cohort.method, cohort.country, cohort.device, cohort.manualCoverage,
    bounds.start, bounds.end, today, ctx.now, range ? days : null, limit + 1).all<Row>()

  const truncated = results.length > limit
  const reports = results.slice(0, limit).reverse().map(({ body, state, freshThrough, confirmedAt }) => {
    const { id, start, end, capturedAt, source, impressions, clicks, coverage }: Observation = JSON.parse(body)
    return { id, window: end < published ? 'before' : start > published ? 'after' : 'spans-release',
      start, end, capturedAt, confirmedAt, source, impressions, clicks, ctr: ctr(clicks, impressions),
      coverage, state, freshThrough }
  })
  const reportedThrough = reports.at(-1)?.end ?? null
  const lagDays = reportedThrough === null ? null : (Date.parse(today) - Date.parse(reportedThrough)) / day
  return {
    query: source.query, url: source.url, releaseUrl, observationId: source.id, cohort,
    scope: sameUrl ? 'same-url' : 'different-url', reports, truncated, reportedThrough, lagDays,
    window: range ? totals(range, reports, today, truncated) : null,
    note: (sameUrl ? '' : 'The observation describes a different URL. Its source dates are context only. ') +
      (reportedThrough ? `Latest reported day in this selection is ${reportedThrough}, ${lagDays} days before this reading.` :
        'No completed search dates in this selection.') +
      ' Provider search clicks are separate from page clicks. Coverage limits still apply.',
  }
}
