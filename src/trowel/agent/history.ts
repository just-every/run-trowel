import { field, Invalid, type Context, type Input } from '../model.ts'
import { workspace } from '../workspace.ts'
import { importedLeadCounts, importedPages } from '../move/records.ts'
import { livePages } from './pages.ts'

// Each index stays under the same scope as its detail read. Only these fixed
// projections enter SQL. The order survives a new insertion between pages. It is
// the time a record carries, because a restored archive does not keep row order.
// A source carries only when its page was read, so it keeps row order.
const indexes = {
  drafts: ['tw_editorial_drafts', 'title, created_at AS createdAt', 'created_at'],
  experiments: ['tw_experiments', 'url, started IS NOT NULL AS started, finished IS NOT NULL AS finished', "json_extract(prepared,'$.at')"],
  revisions: ['tw_revisions', "slug, json_extract(body,'$.copy.heading') AS heading", "json_extract(body,'$.createdAt')"],
  releases: ['tw_releases', `slug, action, json_extract(body,'$.revision') AS revisionId,
    json_extract(body,'$.verifiedAt') AS verifiedAt,
    EXISTS (SELECT 1 FROM tw_routes WHERE slug=tw_releases.slug AND current_id=tw_releases.id) AS current`, "json_extract(body,'$.publishedAt')"],
  sources: ['tw_observations', 'body', "''"],
} as const

export async function history(ctx: Context, input: Input, view: keyof typeof indexes) {
  const [table, projection, at] = indexes[view]
  const limit = Number(input.limit ?? 50)
  const after = input.after === undefined ? null : field(input,'after',200)
  const { results } = await ctx.db.prepare(`SELECT id, ${projection} FROM ${table}
    WHERE (? IS NULL OR (${at},rowid) < (SELECT ${at},rowid FROM ${table} WHERE id=?))
      ${view === 'sources' ? "AND json_type(body,'$.siteRead') IS NOT NULL" : ''}
    ORDER BY ${at} DESC,rowid DESC LIMIT ?`).bind(after,after,limit+1).all<{id:string,body?:string}>()
  const page = results.slice(0,limit)
  return { items: page.map(row => row.body ? JSON.parse(row.body) : row),
    next: results.length > limit ? page.at(-1)!.id : null }
}

/** What came from the previous product, page by page. It is that product's record and not a result of this one. */
async function imports(ctx: Context, input: Input) {
  const limit = Number(input.limit ?? 50)
  const from = input.after === undefined ? 0 : Number(input.after)
  if (!Number.isSafeInteger(from) || from < 0) throw new Invalid('Pass next as after')
  const slug = input.slug === undefined ? null : field(input,'slug',80)
  const [pages, leads] = await Promise.all([importedPages(ctx), importedLeadCounts(ctx)])
  const chosen = pages.filter(page => !slug || page.slug === slug)
  return {
    items: chosen.slice(from, from+limit), next: chosen.length > from+limit ? String(from+limit) : null,
    leads: leads.filter(set => !slug || set.campaign === slug),
    note: 'Imported from the previous product and the company\'s own notes. None of it was measured here, so never add it to counts, results or experiments of this product. ' +
      'Read a page\'s notes before proposing a change to it: they say what was tried and how it went. An empty result means nobody wrote one down. ' +
      'leads are counts per month as submitted. The owner looks up one person under Import exports.',
  }
}

export function workspaceRead(ctx: Context, input: Input) {
  if (input.view !== 'imports' && input.slug !== undefined) throw new Invalid('A slug belongs to the imports view')
  if (input.view !== 'pages' && (input.start !== undefined || input.end !== undefined)) throw new Invalid('Dates belong to the pages view')
  if (input.view === 'revisions' || input.view === 'releases' || input.view === 'sources') {
    if (input.revisionId !== undefined) throw new Invalid('Choose a history view or a revision summary')
    return history(ctx, input, input.view)
  }
  if (input.view === 'pages') {
    if (input.revisionId !== undefined) throw new Invalid('Choose the pages view or a revision summary')
    return livePages(ctx, input)
  }
  if (input.view === 'imports') {
    if (input.revisionId !== undefined) throw new Invalid('Choose the imports view or a revision summary')
    return imports(ctx, input)
  }
  if (input.limit !== undefined || input.after !== undefined) throw new Invalid('Choose a history view for pagination')
  return workspace(ctx, input.revisionId ? field(input,'revisionId') : undefined)
}
