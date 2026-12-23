import type { Context } from '../model.ts'
import { slugOf, type Note, type Source } from './source.ts'

// What a company brought from its previous product. It stays beside this product's own counts and never inside them.
const applied = "kind='source' AND applied_at IS NOT NULL"
/** An address without its scheme, query or closing slash. An old page is reached in all those ways. */
const address = (value: string) => { const url = new URL(value); return url.host + url.pathname.replace(/(?<!\/)\/+$/, '') }

export interface ImportedPage {
  slug: string | null
  url: string | null
  provider: string
  importedAt: string
  planId: string
  variants: { variant: string; planId: string; captured: boolean; history: { goal: string; start: string | null; end: string; visits: number | null; conversions: number | null }[] }[]
  notes: Omit<Note, 'url'>[]
}

/** Each old page once, with its variants, results and the company's own notes on it.
 * A later plan replaces the variants it names again and adds only the notes that are new, so nothing counts twice. */
export async function importedPages(ctx: Context): Promise<ImportedPage[]> {
  // HTML stays in the database: only its presence is read here.
  const { results } = await ctx.db.prepare(`SELECT id, applied_at AS importedAt, json_extract(body,'$.provider') AS provider,
      (SELECT json_group_array(json_object('url',value->>'$.url','targetPath',value->>'$.targetPath','variant',value->>'$.variant',
        'captured',json(CASE WHEN json_type(value,'$.html')='text' THEN 'true' ELSE 'false' END))) FROM json_each(body,'$.pages')) AS pages,
      json_extract(body,'$.goals') AS goals, json_extract(body,'$.history') AS history, json_extract(body,'$.notes') AS notes
    FROM tw_move_plans WHERE ${applied} ORDER BY applied_at, id`)
    .all<{ id: string; importedAt: string; provider: string; pages: string; goals: string; history: string; notes: string | null }>()
  const found = new Map<string, ImportedPage>()
  for (const row of results) {
    const pages = JSON.parse(row.pages) as { url: string; targetPath: string; variant: string; captured: boolean }[]
    const goals = new Map((JSON.parse(row.goals) as Source['goals']).map(goal => [goal.id, goal.name]))
    const history = JSON.parse(row.history) as Source['history']
    const entry = (url: string | null, targetPath?: string) => {
      const key = url === null ? '' : address(url)
      let page = found.get(key)
      if (!page) found.set(key, page = { slug: null, url, provider: row.provider, importedAt: row.importedAt, planId: row.id, variants: [], notes: [] })
      if (targetPath) page.slug = slugOf(targetPath)
      return page
    }
    const known = new Map([...found.values()].map(page => [page, new Set(page.notes.map(note => JSON.stringify(note)))]))
    for (const { url, targetPath, variant, captured } of pages) {
      const page = entry(url, targetPath)
      page.variants = page.variants.filter(item => item.variant !== variant)
      page.variants.push({ variant, planId: row.id, captured, history: history.filter(item => item.variant === variant)
        .map(({ goal, variant: _, ...item }) => ({ goal: goals.get(goal)!, ...item })) })
    }
    for (const { url, ...note } of JSON.parse(row.notes ?? '[]') as Note[]) {
      const page = entry(url)
      if (!known.get(page)?.has(JSON.stringify(note))) page.notes.push(note)
    }
  }
  // Dated notes first and newest first. A keyword that only names its page has no date.
  for (const page of found.values()) page.notes.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
  return [...found.values()].sort((a, b) => (a.slug ?? '\uffff').localeCompare(b.slug ?? '\uffff') || (a.url ?? '').localeCompare(b.url ?? ''))
}

/** Other applied plans with one of these old addresses. What only the earlier plan holds stays until that is undone. */
export async function otherPagePlans(ctx: Context, id: string, pages: Source['pages']) {
  const urls = new Set(pages.map(page => address(page.url)))
  const { results } = await ctx.db.prepare(`SELECT plan.id, page.value->>'$.url' AS url FROM tw_move_plans plan, json_each(body,'$.pages') page
    WHERE ${applied} AND plan.id<>? ORDER BY applied_at`).bind(id).all<{ id: string; url: string }>()
  return [...new Set(results.filter(row => urls.has(address(row.url))).map(row => row.id))]
}

/** The live pages of other plans whose old addresses this plan takes over although its own page is not live, or gives back when undone. */
export async function pagesUnderneath(db: Context['db'], id: string, undo: boolean) {
  const { results } = await db.prepare(`SELECT plan.id=?1 AS own, applied_at IS NOT NULL AS applied, page.value->>'$.url' AS url, page.value->>'$.targetPath' AS target
    FROM tw_move_plans plan, json_each(body,'$.pages') page WHERE kind='source' AND (applied_at IS NOT NULL OR plan.id=?1)
    ORDER BY applied_at IS NULL, applied_at, plan.id, page.key`).bind(id).all<{ own: number; applied: number; url: string; target: string }>()
  const mine = results.filter(row => row.own)
  if (!mine.length || !!mine[0]!.applied !== undo) return []
  const live = new Set((await db.prepare("SELECT t.slug FROM tw_routes t JOIN tw_releases r ON r.id=t.current_id WHERE r.action!='unpublish'")
    .all<{ slug: string }>()).results.map(row => row.slug))
  // The last one decides, as in movedAddress.
  const lead = (rows: typeof results) => new Map(rows.map(row => [address(row.url), slugOf(row.target)]))
  const all = lead(results), others = lead(results.filter(row => !row.own))
  const found = [...new Set(mine.map(row => address(row.url)))].filter(old => !live.has(all.get(old) ?? '') && live.has(others.get(old) ?? ''))
  return [...new Set(found.map(old => '/p/' + others.get(old)))]
}

/** Counts only. No tool returns an imported contact. */
export async function importedLeadCounts(ctx: Context) {
  const { results } = await ctx.db.prepare(`SELECT campaign, namespace, substr(source_created_at,1,7) AS month, count(*) AS leads, sum(email='') AS erased
    FROM tw_move_leads WHERE campaign<>'' GROUP BY 1,2,3 ORDER BY 1,2,3`).all<{ campaign: string; namespace: string; month: string | null; leads: number; erased: number }>()
  const sets = new Map<string, { campaign: string; namespace: string; leads: number; erased: number; undated: number; months: Record<string, number> }>()
  for (const { campaign, namespace, month, leads, erased } of results) {
    const key = JSON.stringify([campaign, namespace])
    const set = sets.get(key) ?? { campaign, namespace, leads: 0, erased: 0, undated: 0, months: {} }
    sets.set(key, set)
    set.leads += leads - erased
    set.erased += erased
    if (month) set.months[month] = leads
    else set.undated += leads - erased
  }
  return [...sets.values()]
}

/** Where a visitor to an old address belongs now. Only an imported page whose new page is live moves anybody. */
export async function movedAddress(ctx: Context, request: Request): Promise<string | null> {
  const from = new URL(request.url)
  const old = address(request.url)
  // Compare parsed addresses: a company may have written the host in capitals or in its own alphabet.
  const { results } = await ctx.db.prepare(`SELECT page.value->>'$.url' AS url, page.value->>'$.targetPath' AS target
    FROM tw_move_plans plan, json_each(body,'$.pages') page WHERE ${applied} ORDER BY applied_at, plan.id, page.key`)
    .all<{ url: string; target: string }>()
  // The last one decides, as in importedPages.
  const slug = slugOf(results.filter(row => address(row.url) === old).at(-1)?.target ?? '')
  if (!slug || !await ctx.db.prepare(`SELECT 1 FROM tw_routes t JOIN tw_releases r ON r.id=t.current_id WHERE t.slug=? AND r.action!='unpublish'`)
    .bind(slug).first()) return null
  return ctx.origin + '/p/' + slug + from.search
}
