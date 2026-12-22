import { field, Invalid, type Context, type Input } from '../model.ts'
import { workspace } from '../workspace.ts'
import { livePages } from './pages.ts'

// Each index stays under the same scope as its detail read. Only these fixed
// projections enter SQL. Row order survives a new insertion between pages.
const indexes = {
  drafts: ['tw_editorial_drafts', 'title, created_at AS createdAt'],
  experiments: ['tw_experiments', 'url, started IS NOT NULL AS started, finished IS NOT NULL AS finished'],
  revisions: ['tw_revisions', "slug, json_extract(body,'$.copy.heading') AS heading"],
  releases: ['tw_releases', `slug, action, json_extract(body,'$.revision') AS revisionId,
    json_extract(body,'$.verifiedAt') AS verifiedAt,
    EXISTS (SELECT 1 FROM tw_routes WHERE slug=tw_releases.slug AND current_id=tw_releases.id) AS current`],
  sources: ['tw_observations', 'body'],
} as const

export async function history(ctx: Context, input: Input, view: keyof typeof indexes) {
  const [table, projection] = indexes[view]
  const limit = Number(input.limit ?? 50)
  const after = input.after === undefined ? null : field(input,'after',200)
  const { results } = await ctx.db.prepare(`SELECT id, ${projection} FROM ${table}
    WHERE (? IS NULL OR rowid < (SELECT rowid FROM ${table} WHERE id=?))
      ${view === 'sources' ? "AND json_type(body,'$.siteRead') IS NOT NULL" : ''}
    ORDER BY rowid DESC LIMIT ?`).bind(after,after,limit+1).all<{id:string,body?:string}>()
  const page = results.slice(0,limit)
  return { items: page.map(row => row.body ? JSON.parse(row.body) : row),
    next: results.length > limit ? page.at(-1)!.id : null }
}

export function workspaceRead(ctx: Context, input: Input) {
  if (input.view !== 'pages' && (input.start !== undefined || input.end !== undefined)) throw new Invalid('Dates belong to the pages view')
  if (input.view === 'revisions' || input.view === 'releases' || input.view === 'sources') {
    if (input.revisionId !== undefined) throw new Invalid('Choose a history view or a revision summary')
    return history(ctx, input, input.view)
  }
  if (input.view === 'pages') {
    if (input.revisionId !== undefined) throw new Invalid('Choose the pages view or a revision summary')
    return livePages(ctx, input)
  }
  if (input.limit !== undefined || input.after !== undefined) throw new Invalid('Choose a history view for pagination')
  return workspace(ctx, input.revisionId ? field(input,'revisionId') : undefined)
}
