import { run } from './write.ts'
import { field, Invalid, type Context, type Input, type Revision } from './model.ts'
import { draftSource } from './observations/store.ts'
import { object } from './observations/validate.ts'
import { claimReview, makeRevision, renderPage, diff } from './pages/index.ts'
import { conditionNotes } from './pages/conditions.ts'
import { colourNotes } from './look/colour.ts'
import { companyLook, pageLook, picturesGuard, requirePictures } from './look/store.ts'

export async function digest(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
}

export async function revision(ctx: Context, id: string) {
  const row = await ctx.db.prepare('SELECT body, html, digest FROM tw_revisions WHERE id=?')
    .bind(id).first<{body: string, html: string, digest: string}>()
  if (!row) throw new Invalid('Revision unavailable', 404)
  return { ...row, body: JSON.parse(row.body) as Revision }
}

// A later capture for the same page and question supersedes this citation.
// Read times are canonical UTC instants from observe_site. Keep the predicate
// in the write itself, including after a live call waits for policy approval.
export function evidenceGuard(page: Revision) {
  if (!page.support) return { sql: '1', args: [] }
  const { source, assertion } = page.brief.fact
  return {
    sql: `EXISTS (SELECT 1 FROM tw_observations r WHERE r.id=?
      AND json_extract(r.body,'$.url')=? AND json_extract(r.body,'$.siteRead.assertion')=?
      AND json_extract(r.body,'$.capturedAt')=? AND json_extract(r.body,'$.siteRead.companySite')=?
      AND json_extract(r.body,'$.query')=?
      AND NOT EXISTS (SELECT 1 FROM tw_observations newer
        WHERE json_type(newer.body,'$.siteRead') IS NOT NULL
          AND json_extract(newer.body,'$.url')=json_extract(r.body,'$.url')
          AND json_extract(newer.body,'$.query')=json_extract(r.body,'$.query')
          AND json_extract(newer.body,'$.capturedAt')>json_extract(r.body,'$.capturedAt')))`,
    args: [page.support.siteReadId, source, assertion, new Date(page.brief.fact.capturedAt).toISOString(),
      page.support.companySite, page.support.question],
  }
}

export async function staleEvidence(ctx: Context, page: Revision) {
  if (!page.support) return false
  const guard = evidenceGuard(page)
  return !await ctx.db.prepare('SELECT 1 WHERE ' + guard.sql).bind(...guard.args).first()
}

export async function propose(ctx: Context, input: Input) {
  const id = field(input, 'observationId')
  const observation = await draftSource(ctx, id)
  if (!observation) throw new Invalid('Choose a recorded observation', 404)
  const previous = input.previous == null ? null : (await revision(ctx, field(input, 'previous'))).body
  const read = input.support === undefined ? null :
    await draftSource(ctx, field(object(input.support, 'support'), 'siteReadId', 64))
  const next = makeRevision(input, observation, previous, ctx.actor, ctx.now, read, pageLook(await companyLook(ctx.db), input.photos, previous))
  if (previous && previous.slug !== next.slug) throw new Invalid('Choose the previous revision at this address')
  if (next.requestReceiver && next.requestReceiver !== ctx.requestReceiver) {
    throw new Invalid('Use the exact company-configured request receiver or omit requestReceiver', 409)
  }
  const html = renderPage(next, ctx.origin)
  const hash = await digest(html)
  const guard = evidenceGuard(next), pictures = picturesGuard(next)
  const saved = await run(ctx, ctx.db.prepare(`INSERT INTO tw_revisions(id,slug,body,html,digest) SELECT ?,?,?,?,? WHERE ${guard.sql} AND ${pictures.sql}`)
    .bind(next.id, next.slug, JSON.stringify(next), html, hash, ...guard.args, ...pictures.args))
  if (!saved.meta.changes) {
    await requirePictures(ctx, next)
    throw new Invalid('Site read is stale. Check the latest quotation and update the citations.', 409)
  }
  return { revision: next, digest: hash, changes: diff(previous, next), ...reviewNotes(next) }
}

// Derive review notes for this revision on both write and read. They
// belong neither to the evidence nor to the saved visitor artifact.
function reviewNotes(page: Revision) {
  return {
    claimReview: claimReview(page),
    claimCheck: 'Before reviewing tone, compare each answer and search claim with revision.brief.fact. Check which service each figure describes, its terms and any omissions. Matching figures alone cannot verify meaning.',
    conditionNotes: conditionNotes(page),
    ...(page.look?.colour && { colourNotes: colourNotes(page.look.colour) }),
  }
}

export async function prepare(ctx: Context, input: Input) {
  const { body, digest } = await revision(ctx, field(input, 'revisionId'))
  const previous = body.previous ? (await revision(ctx, body.previous)).body : null
  const current = await ctx.db.prepare('SELECT current_id FROM tw_routes WHERE slug=?')
    .bind(body.slug).first<string>('current_id')
  const handoff = !body.omitGoalReference && ctx.goalDestination && body.brief.href !== 'lead' && new URL(body.brief.href).href === ctx.goalDestination
  return { revision: body, digest, goalHandoff: handoff ? 'trowel_ref' : null, changes: diff(previous, body), expected: current, ...reviewNotes(body),
    ...(body.support && { staleEvidence: await staleEvidence(ctx, body) }),
    url: ctx.origin + '/p/' + body.slug, preview: '/app/preview/' + body.id,
    review: '/app?revision=' + encodeURIComponent(body.id) + '&tab=evidence' }
}
