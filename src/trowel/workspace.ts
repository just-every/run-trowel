import { inspectProof } from './proof.ts'
import { Invalid, type Context, type Release, type Revision, type Observation } from './model.ts'
import { counting, countingNote, goalNote, receiverState, reportedGoals, summary } from './outcomes/index.ts'
import { digest, revision } from './revisions.ts'

// An older revision can still receive confirmations after another page takes its place.
// Read one publication, never a sum across publications of the same revision.
async function publication(ctx: Context, page: Revision, releaseId: string | null, live: Release | null) {
  if (live?.revision === page.id && (releaseId === null || releaseId === live.id)) return live
  const row = await ctx.db.prepare(`SELECT body FROM tw_releases
    WHERE slug=? AND json_extract(body,'$.revision')=? AND action!='unpublish' AND (? IS NULL OR id=?)
    ORDER BY julianday(json_extract(body,'$.publishedAt')) DESC, rowid DESC LIMIT 1`)
    .bind(page.slug, page.id, releaseId, releaseId).first<{ body: string }>()
  if (!row && releaseId !== null) throw new Invalid('No such publication of this revision', 404)
  return row ? JSON.parse(row.body) as Release : null
}

export async function appWorkspace(ctx: Context, selected?: string, results?: { releaseId: string | null }) {
  // A restored archive does not keep row order. The time each record carries says which is newest. Row order only breaks a tie.
  const rows = await ctx.db.prepare(`SELECT id,slug,json_type(body,'$.observation.siteRead') AS company,json_extract(body,'$.copy.heading') AS title
    FROM tw_revisions ORDER BY json_extract(body,'$.createdAt') DESC,rowid DESC LIMIT 50`)
    .all<{id:string,slug:string,title:string,company:string|null}>()
  const selectedId = selected ?? rows.results[0]?.id
  const saved = selectedId ? await revision(ctx,selectedId) : null
  const page: Revision | null = saved?.body ?? null
  // A page starts from a search or a quotation. A long export's page rows and totals must not crowd those out.
  const observations = await ctx.db.prepare("SELECT body FROM tw_observations WHERE json_extract(body,'$.query')<>'' OR json_type(body,'$.siteRead') IS NOT NULL ORDER BY rowid DESC LIMIT 50").all<{body:string}>()
  // Reserve a history slot for the routed release before sorting for display.
  const releases = page ? (await ctx.db.prepare(`WITH displayed AS (
    SELECT r.id, r.body, r.action, r.previous, r.id IS t.current_id AS is_current,
      julianday(json_extract(r.body,'$.publishedAt')) AS published_at
    FROM tw_releases r LEFT JOIN tw_routes t ON t.slug=r.slug WHERE r.slug=?
    ORDER BY is_current DESC, published_at DESC, r.id DESC LIMIT 25
  )
  SELECT r.body, r.action, r.previous, r.is_current, f.due_at,
    (SELECT outcome FROM tw_checks WHERE release_id=r.id ORDER BY julianday(checked_at) DESC, id DESC LIMIT 1) AS outcome
  FROM displayed r LEFT JOIN tw_followup f ON r.id=f.release_id
  ORDER BY r.published_at DESC, r.id DESC`)
    .bind(page.slug).all<{body:string,action:string,previous:string|null,is_current:number,due_at:string|null,outcome:string|null}>()).results : []
  const entries = releases.map(({body,is_current,...row}) => ({
    isCurrent: is_current === 1, entry: {...row, release: JSON.parse(body) as Release}
  }))
  const current = entries.find(row => row.isCurrent)?.entry ?? null
  const history = entries.map(row => row.entry)
  const live = current && current.action !== 'unpublish' ? current.release : null
  const measured = results && page ? await publication(ctx, page, results.releaseId, live) : live
  const totals = measured && reportedGoals(ctx, await summary(ctx, measured))
  const rule = measured && (await counting(ctx, 'id', [measured.id], [[0, 8.64e15]]))(measured.id)
  const revisions = rows.results
  if (page && !revisions.some(r=>r.id===page.id)) {
    revisions.push({id:page.id,slug:page.slug,title:page.copy.heading,company:page.observation.siteRead?'object':null})
  }
  return { page, html:saved?.html, canonical:saved?await inspectProof(saved):undefined, revisions, observations: observations.results.map(r => JSON.parse(r.body) as Observation),
    current, history, measured, totals, ...(totals && { goalReceiver: receiverState(ctx), goalNote }), ...(rule && { counting: { since: rule.since, earlier: rule.earlier[0]!, note: countingNote } }) }
}
export type Workspace = Awaited<ReturnType<typeof appWorkspace>>

// Retain the command's original result and limit.
export async function workspace(ctx:Context, selected?:string) {
  const {revisions, html, canonical, measured, ...state} = await appWorkspace(ctx,selected)
  if (measured && measured.revision !== state.page?.id) {
    state.goalNote = 'The totals describe current.release, a different revision. Use campaign.results with the original release ID. ' + goalNote
  }
  return {...state, revisions:revisions.slice(0,50).map(({id,slug,title})=>({id,slug,title}))}
}

// Change detection for agents without permission to read a private report.
// Agent writes append editorial drafts, observations, revisions, releases or checks, move routes, and apply or undo imports.
// Public outcome receipts accrue independently of those writes.
export async function workspaceVersion(ctx: Context) {
  const state = await ctx.db.prepare(`SELECT
    (SELECT id FROM tw_editorial_drafts ORDER BY rowid DESC LIMIT 1) AS drafted,
    (SELECT max(rowid) FROM tw_observations) AS observed,
    (SELECT id FROM tw_revisions ORDER BY rowid DESC LIMIT 1) AS revised,
    (SELECT id FROM tw_releases ORDER BY rowid DESC LIMIT 1) AS published,
    (SELECT id FROM tw_checks ORDER BY rowid DESC LIMIT 1) AS checked,
    (SELECT max(version) FROM tw_looks) AS looked,
    (SELECT group_concat(id||applied_at) FROM (SELECT id,applied_at FROM tw_move_plans WHERE applied_at IS NOT NULL ORDER BY id)) AS imported,
    (SELECT group_concat(current_id) FROM (SELECT current_id FROM tw_routes ORDER BY slug)) AS routes`).first()
  return { version: await digest(JSON.stringify(state)) }
}
