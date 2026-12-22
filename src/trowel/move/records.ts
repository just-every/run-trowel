import type { Context } from '../model.ts'
import type { Note, Source } from './source.ts'

// What a company brought from its previous product. It stays beside this product's own counts and never inside them.
const applied = "kind='source' AND applied_at IS NOT NULL"
/** An address without its scheme, query or closing slash. An old page is reached in all those ways. */
const address = (value: string) => { const url = new URL(value); return url.host + url.pathname.replace(/\/+$/, '') }
const slugOf = (targetPath: string) => /^\/p\/([a-z0-9-]+)\/?$/.exec(targetPath)?.[1] ?? null

export interface ImportedPage {
  slug: string | null
  url: string | null
  provider: string
  importedAt: string
  planId: string
  variants: { variant: string; captured: boolean; history: { goal: string; start: string | null; end: string; visits: number | null; conversions: number | null }[] }[]
  notes: Omit<Note, 'url'>[]
}

/** Each old page once, with its variants, results and the company's own notes on it. */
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
    for (const { url, targetPath, variant, captured } of pages) {
      const page = entry(url, targetPath)
      page.variants.push({ variant, captured, history: history.filter(item => item.variant === variant)
        .map(({ goal, variant: _, ...item }) => ({ goal: goals.get(goal)!, ...item })) })
    }
    for (const { url, ...note } of JSON.parse(row.notes ?? '[]') as Note[]) entry(url).notes.push(note)
  }
  // Dated notes first and newest first. A keyword that only names its page has no date.
  for (const page of found.values()) page.notes.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
  return [...found.values()].sort((a, b) => (a.slug ?? '\uffff').localeCompare(b.slug ?? '\uffff') || (a.url ?? '').localeCompare(b.url ?? ''))
}

/** Counts only. No tool returns an imported contact. */
export async function importedLeadCounts(ctx: Context) {
  const { results } = await ctx.db.prepare(`SELECT campaign, namespace, substr(source_created_at,1,7) AS month, count(*) AS leads, sum(email='') AS erased
    FROM tw_move_leads GROUP BY 1,2,3 ORDER BY 1,2,3`).all<{ campaign: string; namespace: string; month: string | null; leads: number; erased: number }>()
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
  const { results } = await ctx.db.prepare(`SELECT DISTINCT page.value->>'$.url' AS url, page.value->>'$.targetPath' AS target
    FROM tw_move_plans, json_each(body,'$.pages') page WHERE ${applied} AND instr(page.value->>'$.url',?)>0 ORDER BY applied_at DESC`)
    .bind('://' + from.host).all<{ url: string; target: string }>()
  const slug = slugOf(results.find(row => address(row.url) === old)?.target ?? '')
  if (!slug || !await ctx.db.prepare(`SELECT 1 FROM tw_routes t JOIN tw_releases r ON r.id=t.current_id WHERE t.slug=? AND r.action!='unpublish'`)
    .bind(slug).first()) return null
  return ctx.origin + '/p/' + slug + from.search
}
