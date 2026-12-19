import type { Context, Observation, Release } from '../model.ts'

const day = 86400000

// Provider search reports for the release's query and URL, placed before, across or after publication.
// Reports arrive days late: the newest reported day and its age stay in the answer.
export async function searchSeries(ctx: Context, release: Release) {
  const body = await ctx.db.prepare('SELECT body FROM tw_revisions WHERE id=?').bind(release.revision).first<string>('body')
  const source: Observation | undefined = body ? JSON.parse(body).observation : undefined
  if (!source || source.siteRead) {
    return { query: null, url: null, reports: [], reportedThrough: null, lagDays: null,
      note: 'This revision started from a company page read. No search report is linked.' }
  }
  const { results } = await ctx.db.prepare(`SELECT body FROM tw_observations WHERE json_type(body,'$.siteRead') IS NULL
    AND json_extract(body,'$.query')=? AND json_extract(body,'$.url')=?
    ORDER BY json_extract(body,'$.start'), rowid LIMIT 100`).bind(source.query, source.url).all<{ body: string }>()
  const published = release.publishedAt.slice(0, 10)
  const reports = results.map(row => {
    const report: Observation = JSON.parse(row.body)
    const start = report.start.slice(0, 10), end = report.end.slice(0, 10)
    return {
      id: report.id, window: end < published ? 'before' : start > published ? 'after' : 'spans-release',
      start: report.start, end: report.end, capturedAt: report.capturedAt, source: report.source,
      impressions: report.impressions, clicks: report.clicks, coverage: report.coverage,
    }
  })
  const reportedThrough = reports.reduce<string | null>((last, report) => !last || report.end.slice(0, 10) > last ? report.end.slice(0, 10) : last, null)
  const lagDays = reportedThrough === null ? null : Math.max(0, Math.floor((Date.parse(ctx.now) - Date.parse(reportedThrough + 'T00:00:00Z')) / day))
  const after = reports.some(report => report.window === 'after')
  return {
    query: source.query, url: source.url, reports, reportedThrough, lagDays,
    note: (reportedThrough ? `Search reports run through ${reportedThrough}, ${lagDays} days before this reading.` : 'No search report is retained.') +
      (after ? '' : ' None covers days after publication yet: import the next provider report for the same query and URL.') +
      ' Search clicks are provider counts and differ from the page clicks above.',
  }
}
