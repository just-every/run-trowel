import { field, Invalid, type Context, type Input, type Observation, type Revision } from './model.ts'
import { makeRevision, renderPage, diff } from './pages/index.ts'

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

export async function propose(ctx: Context, input: Input) {
  const id = field(input, 'observationId')
  const data = await ctx.db.prepare('SELECT body FROM tw_observations WHERE id=?').bind(id).first<string>('body')
  if (!data) throw new Invalid('Choose a recorded observation', 404)
  const previous = input.previous == null ? null : (await revision(ctx, field(input, 'previous'))).body
  const observation: Observation = JSON.parse(data)
  const next = makeRevision(input, observation, previous, ctx.actor, ctx.now)
  if (previous && previous.slug !== next.slug) throw new Invalid('Choose the previous revision at this address')
  const html = renderPage(next, ctx.origin)
  const hash = await digest(html)
  await ctx.db.prepare('INSERT INTO tw_revisions(id,slug,body,html,digest) VALUES(?,?,?,?,?)')
    .bind(next.id, next.slug, JSON.stringify(next), html, hash).run()
  return { revision: next, digest: hash, changes: diff(previous, next) }
}

export async function prepare(ctx: Context, input: Input) {
  const { body, digest } = await revision(ctx, field(input, 'revisionId'))
  const previous = body.previous ? (await revision(ctx, body.previous)).body : null
  const current = await ctx.db.prepare('SELECT current_id FROM tw_routes WHERE slug=?')
    .bind(body.slug).first<string>('current_id')
  const handoff = ctx.goalDestination && body.brief.href !== 'lead' && new URL(body.brief.href).href === ctx.goalDestination
  return { revision: body, digest, goalHandoff: handoff ? 'trowel_ref' : null, changes: diff(previous, body), expected: current,
    url: ctx.origin + '/p/' + body.slug, preview: '/app/preview/' + body.id }
}
