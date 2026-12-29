import { Invalid, type Context, type Input, type Observation, type Release, type Revision } from '../model.ts'
import { importedPages } from '../move/records.ts'
import { shownHeading } from '../pages/index.ts'
import { counting, countingNote } from '../outcomes/receipts.ts'
import { goalNote, receiverState, reportedGoals } from '../outcomes/reported-goals.ts'
import { number, recentWindow, text } from '../observations/validate.ts'

const day = 86400000
const kinds = { visit: 'visits', click: 'clicks', lead: 'leads', goal: 'goals' } as const
type Counts = Record<typeof kinds[keyof typeof kinds], number>
type Split = { id: string, url: string, startedAt: string, finishedAt: string | null }
type Entry = { slug: string, action: string, release: Release, goal: string | null, from: number, until: number }

/** Every live page with its claim and what it brought between two dates, whichever release was live then. */
export async function livePages(ctx: Context, input: Input) {
  const { chosen, ...range } = recentWindow(input, ctx.now)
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
  const now = Date.parse(ctx.now)
  const imported = await importedPages(ctx)
  const rule = await counting(ctx, 'slug', pages.map(row => row.slug), [[from, to], [from - length, from]])
  const [releases, receipts, reads, tests] = await ctx.db.batch<Record<string, unknown>>([
    ctx.db.prepare(`SELECT r.slug, r.action, r.body, json_extract(p.body,'$.brief.goal') AS goal
      FROM tw_releases r LEFT JOIN tw_revisions p ON p.id=json_extract(r.body,'$.revision')
      WHERE r.slug IN (SELECT value FROM json_each(?))
      ORDER BY julianday(json_extract(r.body,'$.publishedAt')), r.rowid`).bind(slugs),
    ctx.db.prepare(`SELECT release_id AS id, kind, recorded_at>=? AS inside, COUNT(*) AS count FROM tw_outcome_receipts
      WHERE release_id IN (SELECT id FROM tw_releases WHERE slug IN (SELECT value FROM json_each(?)))
        AND recorded_at>=? AND recorded_at<? GROUP BY 1,2,3`).bind(from, slugs, from - length, to),
    ctx.db.prepare(`SELECT body FROM tw_observations WHERE json_type(body,'$.siteRead') IS NOT NULL
      AND json_extract(body,'$.url') IN (SELECT value FROM json_each(?)) ORDER BY json_extract(body,'$.capturedAt') DESC`).bind(sources),
    ctx.db.prepare(`SELECT id, url, json_extract(started,'$.at') AS startedAt, json_extract(finished,'$.at') AS finishedAt FROM tw_experiments
      WHERE julianday(startedAt)<julianday(?) AND (finishedAt IS NULL OR julianday(finishedAt)>julianday(?))
        AND url IN (SELECT json_extract(body,'$.url') FROM tw_releases WHERE slug IN (SELECT value FROM json_each(?)))
      ORDER BY julianday(startedAt)`).bind(new Date(to).toISOString(), new Date(from - length).toISOString(), slugs),
  ])
  const history = new Map<string, Entry[]>()
  for (const row of releases!.results as { slug: string, action: string, body: string, goal: string | null }[]) {
    const release = JSON.parse(row.body) as Release
    const entries = history.get(row.slug) ?? []
    if (!entries.length) history.set(row.slug, entries)
    const published = Date.parse(release.publishedAt)
    const previous = entries.at(-1)
    if (previous) previous.until = published
    entries.push({ slug: row.slug, action: row.action, release, goal: row.goal, from: published, until: Infinity })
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
    const live = (entry: Entry, start: number, end: number) => entry.from < end && entry.until > start && entry.from <= now && start <= now
    // Nobody could visit a page that was not published or a day that has not begun, so that is not a count of zero.
    const measured = (start: number, end: number, inside: number) => {
      const shown = entries.filter(entry => live(entry, start, end))
      const counts = count(entries.map(entry => entry.release.id), inside)
      if (!shown.length && !Object.values(counts).some(Boolean)) return null
      const open = shown.reduce((total, entry) => total + Math.min(entry.until, end, now) - Math.max(entry.from, start), 0)
      return { ...reportedGoals(ctx, counts), liveDays: Math.round(open / day * 100) / 100 }
    }
    const later = siteReads.filter(read => read.url === source && Date.parse(read.capturedAt) > Date.parse(capturedAt))
    const latest = later[0]
    const { since, earlier: [earlier, earlierBefore] } = rule(slug)
    const old = imported.filter(page => page.slug === slug)
    return {
      slug, url: current.url, releaseId: id, revisionId: page.id, publishedAt: current.publishedAt, verifiedAt: current.verifiedAt,
      firstPublishedAt: entries[0]!.release.publishedAt, query: page.observation.query, heading: shownHeading(page),
      claim: {
        assertion, source, readAt: capturedAt,
        staleEvidence: !!page.support && later.some(read => read.query === page.support!.question),
        laterRead: latest ? { id: latest.id, readAt: latest.capturedAt, question: latest.query, assertion: latest.siteRead!.assertion,
          sameWording: latest.siteRead!.assertion === assertion } : null,
      },
      counts: measured(from, to, 1), before: measured(from - length, from, 0),
      counting: { since, earlier, earlierBefore },
      splits: (tests!.results as Split[]).filter(split => entries.some(entry => entry.release.url === split.url))
        .map(({ id, startedAt, finishedAt }) => ({ id, startedAt, finishedAt })),
      ...(old.length && { imported: { urls: old.map(page => page.url), notes: old.reduce((total, page) => total + page.notes.length, 0) } }),
      // A split can bring visitors and inquiries to a release that was replaced long before.
      releases: entries.map(entry => ({ ...entry, counts: count([entry.release.id], 1) }))
        .filter(entry => live(entry, from, to) || Object.values(entry.counts).some(Boolean)).map(({ release, goal, until, counts }) => ({
          releaseId: release.id, revisionId: release.revision, goal, publishedAt: release.publishedAt,
          replacedAt: until === Infinity ? null : new Date(until).toISOString(), counts: reportedGoals(ctx, counts),
        })),
    }
  })
  return {
    ...range, elapsed: to <= Date.parse(ctx.now),
    previous: { start: new Date(from - length).toISOString().slice(0, 10), end: new Date(from - day).toISOString().slice(0, 10) },
    items, next: live.results.length > limit ? items.at(-1)!.slug : null,
    goalReceiver: receiverState(ctx),
    note: (chosen ? '' : `No dates were sent, so these are the last 28 days up to today, ${range.end}. Send start and end for others, and with after send these two. `) +
      'UTC dates. counts covers these dates and before covers the same number of days just before them, across every release of the page. ' +
      'liveDays is how many of those days the page has been live so far. Compare two counts only when their liveDays match. ' +
      'leads are measured inquiries only: lead.requests also holds the unmeasured ones. null in place of counts or before means the page was not live. ' +
      'Page totals can mix goals. Check the goal and counts of each original release in releases. ' + goalNote + ' ' +
      'During one of splits only visitors who joined it are counted, so these counts run low. ' +
      'imported counts notes on what was tried on this page before it moved here: read them with view imports and its slug before changing it. ' +
      'In counting, earlier belongs to counts and earlierBefore to before. ' + countingNote + ' ' +
      'claim shows recorded readings only. Open the source to learn whether it changed. No causal inference.',
  }
}
