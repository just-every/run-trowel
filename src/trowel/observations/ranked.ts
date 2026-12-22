import { Invalid, type Context, type Input } from '../model.ts'
import { keys, maybeUrl, number, source, text, window } from './validate.ts'

type Row = {
  id: string, query: string, url: string, source: string, coverage: string, start: string, end: string, capturedAt: string
  impressions: number | null, clicks: number | null, position: number | null, country: string | null, device: string | null
  state: string | null, freshThrough: string | null
  slug: string | null, releaseId: string | null, revisionId: string | null
}

/** Recorded search reports for a window, most impressions first, each beside the page it could improve.
 * A row is one report as its provider gave it. Nothing here is summed, averaged or prorated. */
export async function rankedReports(ctx: Context, input: Input) {
  keys(input, ['view', 'start', 'end', 'query', 'url', 'source', 'limit', 'after'])
  if (input.start === undefined || input.end === undefined) throw new Invalid('Choose start and end dates for the ranked view')
  const range = window(input)
  const limit = number(input.limit, 'limit', 1, 100) ?? 50
  const after = text(input, 'after', 64)
  // Reports are immutable, so a cursor keeps its place even after a correction replaces its row.
  const anchor = after && await ctx.db.prepare("SELECT coalesce(json_extract(body,'$.impressions'),-1) AS shown FROM tw_observations WHERE id=?")
    .bind(after).first<{ shown: number }>()
  if (after && !anchor) throw new Invalid('Report cursor not found', 404)
  const filters = Object.entries({ query: text(input, 'query'), url: maybeUrl(input, 'url'),
    source: input.source == null ? null : source(input, 'source') }).filter(([, value]) => value !== null)
  const reports = `WITH confirmed AS (
      SELECT item.value id, max(r.captured) captured FROM tw_search_runs r, json_each(r.body,'$.evidence') item GROUP BY item.value
    ), reports AS (
      SELECT o.id, o.rowid ordinal, o.body, e.body evidence, e.site,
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
    ), latest AS (SELECT *, coalesce(json_extract(body,'$.impressions'),-1) shown FROM ranked WHERE version=1)`
  const bindings = [range.end, range.start, ctx.now, ...filters.map(([, value]) => value), range.start, range.end]
  const [rows, totals] = await ctx.db.batch<Row | { total: number, overlapping: number }>([
    ctx.db.prepare(reports + `
      SELECT l.id, json_extract(l.body,'$.query') query, json_extract(l.body,'$.url') url, json_extract(l.body,'$.source') source,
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
      WHERE l.inside AND (? IS NULL OR (l.shown,l.id)<(?,?))
      ORDER BY l.shown DESC, l.id DESC LIMIT ?`)
      .bind(...bindings, ctx.origin, after, anchor ? anchor.shown : null, after, limit + 1),
    ctx.db.prepare(reports + ` SELECT coalesce(sum(inside),0) total, coalesce(sum(NOT inside),0) overlapping FROM latest`)
      .bind(...bindings),
  ])
  const found = rows!.results as Row[]
  const items = found.slice(0, limit).map(({ slug, releaseId, revisionId, country, device, state, freshThrough, ...row }) => ({
    ...row, ctr: row.clicks !== null && row.impressions ? row.clicks / row.impressions : null,
    ...(state !== null && { country, device, state, freshThrough }),
    page: slug === null ? null : { slug, releaseId, revisionId },
  }))
  return { ...range, ...totals!.results[0] as { total: number, overlapping: number }, items,
    next: found.length > limit ? items.at(-1)!.id : null,
    note: 'Latest capture of each report that lies wholly inside these dates. overlapping counts reports left out because they cross them. ' +
      'Never add reports whose dates overlap. A null count or position was not reported. page is the live page at that address.' }
}
