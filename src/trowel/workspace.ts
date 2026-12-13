import { type Context, type Release, type Revision, type Observation } from './model.ts'
import { summary } from './outcomes/index.ts'
import { revision } from './revisions.ts'

export async function workspace(ctx: Context, selected?: string) {
  const rows = await ctx.db.prepare('SELECT id,slug,json_extract(body,\'$.copy.heading\') AS title FROM tw_revisions ORDER BY rowid DESC LIMIT 50')
    .all<{id:string,slug:string,title:string}>()
  const selectedId = selected ?? rows.results[0]?.id
  const page: Revision | null = selectedId ? (await revision(ctx, selectedId)).body : null
  const observations = await ctx.db.prepare('SELECT body FROM tw_observations ORDER BY rowid DESC LIMIT 50').all<{body:string}>()
  const history = page ? (await ctx.db.prepare(`SELECT r.body,r.action,r.previous, f.due_at,
    (SELECT outcome FROM tw_checks WHERE release_id=r.id ORDER BY rowid DESC LIMIT 1) AS outcome
    FROM tw_releases r LEFT JOIN tw_followup f ON r.id=f.release_id WHERE slug=? ORDER BY r.rowid DESC LIMIT 25`)
    .bind(page.slug).all<{body:string,action:string,previous:string|null,due_at:string|null,outcome:string|null}>()).results
    .map(({body,...row}) => ({...row,release: JSON.parse(body) as Release})) : []
  const current = history[0]
  const totals = current && current.action !== 'unpublish' ? await summary(ctx, current.release) : null
  return { page, revisions: rows.results, observations: observations.results.map(r => JSON.parse(r.body) as Observation),
    history, totals }
}
export type Workspace = Awaited<ReturnType<typeof workspace>>
