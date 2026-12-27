import { Invalid, type Context, type Input } from '../model.ts'
import { choice, keys, maybeUrl, number, source, text, window } from './validate.ts'

/** What a report row counts. Search Console gives each its own table, and the three never add up to one another. */
export const subjects = ['query', 'page', 'total'] as const
const subject = `CASE WHEN json_extract(o.body,'$.query')<>'' THEN 'query' WHEN json_extract(o.body,'$.url')<>'' THEN 'page' ELSE 'total' END`

type Total = {
  source: string, coverage: string, start: string, end: string, impressions: number | null, clicks: number | null
  rows: number, listedImpressions: number | null, listedClicks: number | null
}
type Row = {
  id: string, query: string | null, url: string | null, source: string, coverage: string, start: string, end: string, capturedAt: string
  impressions: number | null, clicks: number | null, position: number | null, country: string | null, device: string | null
  state: string | null, freshThrough: string | null
  slug: string | null, releaseId: string | null, revisionId: string | null
}

/** Recorded search reports for a window, most impressions first, each beside the page it could improve.
 * A row is one report as its provider gave it. Nothing here is summed, averaged or prorated. */
export async function rankedReports(ctx: Context, input: Input) {
  keys(input, ['view', 'by', 'start', 'end', 'query', 'url', 'source', 'limit', 'after'])
  if (input.start === undefined || input.end === undefined) {
    // Only reports that lie wholly inside the dates are listed, so a guessed window would hide the ones there are.
    const missing = [input.start === undefined && 'start', input.end === undefined && 'end'].filter(Boolean).join(' and ')
    const newest = await ctx.db.prepare(`SELECT substr(json_extract(body,'$.start'),1,10) AS start, substr(json_extract(body,'$.end'),1,10) AS "end"
      FROM tw_observations WHERE json_type(body,'$.siteRead') IS NULL ORDER BY "end" DESC,start DESC LIMIT 1`).first<{ start: string, end: string }>()
    throw new Invalid(`Send ${missing} too, as YYYY-MM-DD. The ranked view lists reports that lie wholly inside both dates, so it has no default. ` +
      (newest ? `The latest period recorded runs from ${newest.start} to ${newest.end}.` : 'No report is recorded yet. Record one with trowel.search.report_import.'))
  }
  const range = window(input)
  const limit = number(input.limit, 'limit', 1, 100) ?? 50
  const after = text(input, 'after', 64)
  const by = input.by === undefined ? 'query' : choice(input.by, subjects, 'by')
  // Reports are immutable, so a cursor keeps its place even after a correction replaces its row.
  const anchor = after && await ctx.db.prepare("SELECT coalesce(json_extract(body,'$.impressions'),-1) AS shown FROM tw_observations WHERE id=?")
    .bind(after).first<{ shown: number }>()
  if (after && !anchor) throw new Invalid('Report cursor not found', 404)
  const filters = Object.entries({ query: text(input, 'query'), url: maybeUrl(input, 'url'),
    source: input.source == null ? null : source(input, 'source') }).filter(([, value]) => value !== null)
  const reports = `WITH confirmed AS (
      SELECT item.value id, max(r.captured) captured FROM tw_search_runs r, json_each(r.body,'$.evidence') item GROUP BY item.value
    ), reports AS (
      SELECT o.id, o.rowid ordinal, o.body, e.body evidence, e.site, ${subject} subject,
        json_extract(o.body,'$.start') firstDay, json_extract(o.body,'$.end') lastDay,
        coalesce(c.captured,json_extract(o.body,'$.capturedAt')) confirmedAt
      FROM tw_observations o LEFT JOIN tw_search_evidence e ON e.id=o.id LEFT JOIN confirmed c ON c.id=o.id
      WHERE json_type(o.body,'$.siteRead') IS NULL AND firstDay<=? AND lastDay>=?
        AND julianday(confirmedAt)<=julianday(?) -- a mistyped future capture must not outrank its correction
        ${filters.map(([name]) => `AND json_extract(o.body,'$.${name}')=?`).join(' ')}
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY firstDay, lastDay, site, json_extract(body,'$.query'), json_extract(body,'$.url'),
          json_extract(body,'$.source'), json_extract(evidence,'$.provider'), json_extract(evidence,'$.property'),
          json_extract(evidence,'$.method'), json_extract(evidence,'$.scope.country'), json_extract(evidence,'$.scope.device'),
          CASE WHEN evidence IS NULL THEN json_extract(body,'$.coverage') END
        ORDER BY julianday(confirmedAt) DESC, ordinal DESC) version, firstDay>=? AND lastDay<=? AS inside
      FROM reports
    ), latest AS (SELECT *, coalesce(json_extract(body,'$.impressions'),-1) shown, coalesce(json_extract(body,'$.url'),'')<>'' paged FROM ranked WHERE version=1)`
  const bindings = [range.end, range.start, ctx.now, ...filters.map(([, value]) => value), range.start, range.end]
  const [rows, counts, totals] = await ctx.db.batch<Row | Total | { subject: string, total: number, overlapping: number }>([
    ctx.db.prepare(reports + `
      SELECT l.id, nullif(json_extract(l.body,'$.query'),'') query, nullif(json_extract(l.body,'$.url'),'') url, json_extract(l.body,'$.source') source,
        json_extract(l.body,'$.coverage') coverage, l.firstDay start, l.lastDay AS "end", json_extract(l.body,'$.capturedAt') capturedAt,
        json_extract(l.body,'$.impressions') impressions, json_extract(l.body,'$.clicks') clicks,
        coalesce(json_extract(l.body,'$.position'),json_extract(l.evidence,'$.metrics.averagePosition')) position,
        json_extract(l.evidence,'$.scope.country') country, json_extract(l.evidence,'$.scope.device') device,
        json_extract(l.evidence,'$.coverage.state') state, json_extract(l.evidence,'$.coverage.freshThrough') freshThrough,
        t.slug, r.id releaseId, json_extract(r.body,'$.revision') revisionId
      FROM latest l
      LEFT JOIN tw_routes t ON json_extract(l.body,'$.url')=? || '/p/' || t.slug
        AND EXISTS (SELECT 1 FROM tw_releases WHERE id=t.current_id AND action!='unpublish')
      LEFT JOIN tw_releases r ON r.id=t.current_id
      WHERE l.inside AND l.subject=? AND (? IS NULL OR (l.shown,l.id)<(?,?))
      ORDER BY l.shown DESC, l.id DESC LIMIT ?`)
      .bind(...bindings, ctx.origin, by, after, anchor ? anchor.shown : null, after, limit + 1),
    ctx.db.prepare(reports + ` SELECT subject, sum(inside) total, sum(NOT inside) overlapping FROM latest GROUP BY subject`)
      .bind(...bindings),
    // The provider's own total beside what its rows add up to. A missing count leaves the sum unknown.
    // Count each query's aggregate when present. Otherwise count all its page rows.
    ctx.db.prepare(reports + `, listing AS (
        SELECT *, json_extract(body,'$.source') source, json_extract(body,'$.coverage') coverage,
          json_extract(body,'$.impressions') impressions, json_extract(body,'$.clicks') clicks,
          subject=? AND paged=min(paged) OVER (
            PARTITION BY json_extract(body,'$.source'), json_extract(body,'$.coverage'), firstDay, lastDay, subject, json_extract(body,'$.query')
          ) listed
        FROM latest WHERE inside AND evidence IS NULL)
      SELECT source, coverage, firstDay start, lastDay AS "end",
        max(CASE WHEN subject='total' THEN impressions END) impressions, max(CASE WHEN subject='total' THEN clicks END) clicks, sum(listed) AS rows,
        CASE WHEN sum(listed AND impressions IS NULL)=0 THEN sum(CASE WHEN listed THEN impressions END) END listedImpressions,
        CASE WHEN sum(listed AND clicks IS NULL)=0 THEN sum(CASE WHEN listed THEN clicks END) END listedClicks
      FROM listing GROUP BY 1,2,3,4 HAVING sum(subject='total')=1 AND sum(listed)>0
      ORDER BY lastDay DESC, firstDay LIMIT 20`)
      .bind(...bindings, by),
  ])
  const found = rows!.results as Row[]
  const items = found.slice(0, limit).map(({ slug, releaseId, revisionId, country, device, state, freshThrough, ...row }) => ({
    ...row, ctr: row.clicks !== null && row.impressions ? row.clicks / row.impressions : null,
    ...(state !== null && { country, device, state, freshThrough }),
    page: slug === null ? null : { slug, releaseId, revisionId },
  }))
  const counted = Object.fromEntries((counts!.results as { subject: string, total: number, overlapping: number }[])
    .map(({ subject, ...count }) => [subject, count]))
  const others = Object.fromEntries(Object.entries(counted).filter(([name, { total }]) => name !== by && total).map(([name, { total }]) => [name, total]))
  return { ...range, by, total: counted[by]?.total ?? 0, overlapping: counted[by]?.overlapping ?? 0, others, items,
    reportTotals: (totals!.results as Total[]).map(({ rows, listedImpressions, listedClicks, ...total }) =>
      ({ ...total, listed: { rows, impressions: listedImpressions, clicks: listedClicks } })),
    next: found.length > limit ? items.at(-1)!.id : null,
    note: 'Latest capture of each report that lies wholly inside these dates, for one subject: query, page or total. others counts the rows of the other two. ' +
      'reportTotals sets the total the provider gave beside the sum of its listed rows, for the 20 latest reports with both. For each query, listed uses its aggregate if present, otherwise its page rows. Providers may omit rare searches, and one search can show several pages. Quote the provider total, never the sum. overlapping counts reports left out because they cross the requested dates. ' +
      'Never add reports whose dates overlap. A null count or position was not reported. page is the live page at that address.' }
}
