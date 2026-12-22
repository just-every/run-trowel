import { Invalid, type Context, type Input, type Observation, type Release, type Revision } from '../model.ts'
import { number, text, window } from '../observations/validate.ts'

const day = 86400000
const kinds = { visit: 'visits', click: 'clicks', lead: 'leads', goal: 'goals' } as const
type Counts = Record<typeof kinds[keyof typeof kinds], number>
type Entry = { slug: string, action: string, release: Release, from: number, until: number }

/** Every live page with its claim and what it brought between two dates, whichever release was live then. */
export async function livePages(ctx: Context, input: Input) {
  if (input.start === undefined || input.end === undefined) throw new Invalid('Choose start and end dates for the pages view')
  const range = window(input)
  const from = Date.parse(range.start), to = Date.parse(range.end) + day, length = to - from
  if (length > 365 * day) throw new Invalid('Choose at most 365 days')
  const limit = number(input.limit, 'limit', 1, 100) ?? 50
  const live = await ctx.db.prepare(`SELECT t.slug, r.id, p.body FROM tw_routes t JOIN tw_releases r ON r.id=t.current_id
    JOIN tw_revisions p ON p.id=json_extract(r.body,'$.revision')
    WHERE r.action!='unpublish' AND t.slug>? ORDER BY t.slug LIMIT ?`)
    .bind(text(input, 'after', 80) ?? '', limit + 1).all<{ slug: string, id: string, body: string }>()
  const pages = live.results.slice(0, limit).map(row => ({ ...row, page: JSON.parse(row.body) as Revision }))
  const slugs = JSON.stringify(pages.map(row => row.slug))
  const sources = JSON.stringify([...new Set(pages.map(row => row.page.brief.fact.source))])
  const [releases, receipts, reads] = await ctx.db.batch<Record<string, unknown>>([
    ctx.db.prepare(`SELECT slug, action, body FROM tw_releases WHERE slug IN (SELECT value FROM json_each(?))
      ORDER BY julianday(json_extract(body,'$.publishedAt')), rowid`).bind(slugs),
    ctx.db.prepare(`SELECT release_id AS id, kind, recorded_at>=? AS inside, COUNT(*) AS count FROM tw_outcome_receipts
      WHERE release_id IN (SELECT id FROM tw_releases WHERE slug IN (SELECT value FROM json_each(?)))
        AND recorded_at>=? AND recorded_at<? GROUP BY 1,2,3`).bind(from, slugs, from - length, to),
    ctx.db.prepare(`SELECT body FROM tw_observations WHERE json_type(body,'$.siteRead') IS NOT NULL
      AND json_extract(body,'$.url') IN (SELECT value FROM json_each(?)) ORDER BY json_extract(body,'$.capturedAt') DESC`).bind(sources),
  ])
  const history = new Map<string, Entry[]>()
  for (const row of releases!.results as { slug: string, action: string, body: string }[]) {
    const release = JSON.parse(row.body) as Release
    const entries = history.get(row.slug) ?? []
    if (!entries.length) history.set(row.slug, entries)
    const published = Date.parse(release.publishedAt)
    const previous = entries.at(-1)
    if (previous) previous.until = published
    entries.push({ slug: row.slug, action: row.action, release, from: published, until: Infinity })
  }
  const recorded = receipts!.results as { id: string, kind: keyof typeof kinds, inside: number, count: number }[]
  const count = (ids: string[], inside: number) => {
    const counts: Counts = { visits: 0, clicks: 0, leads: 0, goals: 0 }
    for (const row of recorded) if (row.inside === inside && ids.includes(row.id)) counts[kinds[row.kind]] += row.count
    return counts
  }
  const siteReads = (reads!.results as { body: string }[]).map(row => JSON.parse(row.body) as Observation)
  const items = pages.map(({ slug, id, page }) => {
    const { assertion, source, capturedAt } = page.brief.fact
    const entries = history.get(slug)!.filter(entry => entry.action !== 'unpublish')
    const current = entries.find(entry => entry.release.id === id)!.release
    // Nobody could visit a page that was not published, so that is not a count of zero.
    const measured = (start: number, end: number, inside: number) => {
      const shown = entries.filter(entry => entry.from < end && entry.until > start)
      return shown.length ? count(entries.map(entry => entry.release.id), inside) : null
    }
    const later = siteReads.filter(read => read.url === source && Date.parse(read.capturedAt) > Date.parse(capturedAt))
    const latest = later[0]
    return {
      slug, url: current.url, releaseId: id, revisionId: page.id, publishedAt: current.publishedAt, verifiedAt: current.verifiedAt,
      firstPublishedAt: entries[0]!.release.publishedAt, query: page.observation.query, heading: page.copy.heading,
      claim: {
        assertion, source, readAt: capturedAt,
        staleEvidence: !!page.support && later.some(read => read.query === page.support!.question),
        laterRead: latest ? { id: latest.id, readAt: latest.capturedAt, question: latest.query, assertion: latest.siteRead!.assertion,
          sameWording: latest.siteRead!.assertion === assertion } : null,
      },
      counts: measured(from, to, 1), before: measured(from - length, from, 0),
      releases: entries.filter(entry => entry.from < to && entry.until > from).map(({ release, until }) => ({
        releaseId: release.id, revisionId: release.revision, publishedAt: release.publishedAt,
        replacedAt: until === Infinity ? null : new Date(until).toISOString(), counts: count([release.id], 1),
      })),
    }
  })
  return {
    ...range, elapsed: to <= Date.parse(ctx.now),
    previous: { start: new Date(from - length).toISOString().slice(0, 10), end: new Date(from - day).toISOString().slice(0, 10) },
    items, next: live.results.length > limit ? items.at(-1)!.slug : null,
    note: 'UTC dates. counts covers these dates and before covers the same number of days just before them, across every release of the page. ' +
      'leads are measured inquiries only: lead.requests also holds the unmeasured ones. null means the page was not live. ' +
      'claim shows recorded readings only. Open the source to learn whether it changed. No causal inference.',
  }
}
