import { decorateLabel } from '../modules/demo/label.mjs'
import { field, Invalid, type Context, type Input, type Release } from './model.ts'
import { digest, revision } from './revisions.ts'

type Action = 'publish' | 'rollback' | 'unpublish'
interface Stored { body: string, action: Action, previous: string | null, slug: string }
export async function release(ctx: Context, id: string) {
  const row = await ctx.db.prepare('SELECT body, action, previous, slug FROM tw_releases WHERE id=?')
    .bind(id).first<Stored>()
  if (!row) throw new Invalid('Unknown release', 404)
  return { ...row, body: JSON.parse(row.body) as Release }
}

export async function publish(ctx: Context, input: Input, action: Action) {
  const expected = input.expected === null ? null : field(input, 'expected')
  const operation = field(input, 'operation', 128)
  const previous = expected && (await release(ctx, expected))
  const rollback = action === 'rollback' ? await release(ctx, field(input, 'releaseId')) : null
  if (rollback && (!rollback.body.verifiedAt || rollback.action === 'unpublish')) {
    throw new Invalid('Only a verified release can be restored')
  }
  if (action !== 'publish' && !previous) throw new Invalid('Supply the current release')
  const id = action === 'unpublish' && previous ? previous.body.revision :
    rollback?.body.revision ?? field(input, 'revisionId')
  const { body: page, digest: hash } = await revision(ctx, id)
  if (previous && previous.slug !== page.slug) throw new Invalid('This release belongs to a different page', 409)
  const url = ctx.origin + '/p/' + page.slug
  const result: Release = { id: crypto.randomUUID(), revision: id, url, digest: hash,
    actor: ctx.actor, publishedAt: ctx.now, verifiedAt: null }
  // The guard and route move run in one D1 transaction. A replay never moves traffic.
  const insert = ctx.db.prepare(`INSERT INTO tw_releases(id,slug,body,operation,previous,action)
    SELECT ?,?,?,?,?,? WHERE (SELECT current_id FROM tw_routes WHERE slug=?) IS ?
    ON CONFLICT(operation) DO NOTHING`)
    .bind(result.id, page.slug, JSON.stringify(result), operation, expected, action, page.slug, expected)
  const move = ctx.db.prepare(`INSERT INTO tw_routes(slug,current_id)
    SELECT slug,id FROM tw_releases WHERE id=? ON CONFLICT(slug) DO UPDATE SET current_id=excluded.current_id`)
    .bind(result.id)
  const steps = [insert, move]
  if (page.brief.href === 'lead' && action !== 'unpublish') {
    steps.push(ctx.db.prepare(`INSERT INTO lead_forms(release_id,notice)
      SELECT id,? FROM tw_releases WHERE id=?`).bind('We use your email to respond to your request. Marketing is optional.', result.id))
  }
  await ctx.db.batch(steps)
  const row = await ctx.db.prepare('SELECT * FROM tw_releases WHERE operation=?').bind(operation).first<Stored>()
  if (!row) throw new Invalid('The live version changed. Review the current release first.', 409)
  const saved: Release = JSON.parse(row.body)
  if (row.action !== action || saved.revision !== id || row.previous !== expected ||
      saved.actor !== ctx.actor || saved.url !== url) throw new Invalid('Operation was used for another change', 409)
  return saved
}

export async function verify(ctx: Context, input: Input) {
  const { body, action, slug } = await release(ctx, field(input, 'releaseId'))
  if (body.url !== ctx.origin + '/p/' + slug) throw new Invalid('Different publication origin', 409)
  let status: number | null = null, hash: string | null = null, matches = false
  try {
    const response = await fetch(body.url, { redirect: 'manual', cache: 'no-store',
      headers: { 'X-Trowel-Check': body.id }, signal: AbortSignal.timeout(8000) })
    status = response.status
    hash = await digest(await response.text())
    // Base adds a deterministic title and label to a local development document.
    // Match the entire labelled artifact, never a subset of its visible text.
    let expected = body.digest
    if (hash !== expected && status === 200 && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(ctx.origin)) {
      const page = await revision(ctx, body.revision)
      const source = new Response(page.html, { headers: { 'Content-Type': 'text/html' } })
      expected = await digest(await (await decorateLabel(source, 'Dev')).text())
    }
    matches = response.headers.get('X-Trowel-Release') === body.id &&
      (action === 'unpublish' ? status === 404 : status === 200 && hash === expected)
  } catch { /* Preserve an unavailable read as a failed check. */ }
  const checkId = crypto.randomUUID()
  const check = ctx.db.prepare(`INSERT INTO tw_checks(id,release_id,checked_at,status,digest,outcome)
    VALUES(?,?,?,?,?,CASE WHEN (SELECT current_id FROM tw_routes WHERE slug=?) IS NOT ?
    THEN 'superseded' WHEN ? THEN 'verified' ELSE 'unverified' END)`)
    .bind(checkId, body.id, ctx.now, status, hash, slug, body.id, Number(matches))
  const confirmed = "EXISTS(SELECT 1 FROM tw_checks WHERE id=? AND outcome='verified')"
  const update = ctx.db.prepare(`UPDATE tw_releases SET body=json_set(body,'$.verifiedAt',?)
    WHERE id=? AND json_extract(body,'$.verifiedAt') IS NULL AND ${confirmed}`).bind(ctx.now, body.id, checkId)
  const follow = ctx.db.prepare(`INSERT OR IGNORE INTO tw_followup(release_id,due_at)
    SELECT ?,? WHERE ${confirmed}`).bind(body.id, new Date(Date.parse(ctx.now)+7*86400000).toISOString(), checkId)
  await ctx.db.batch(action === 'unpublish' ? [check, update] : [check, update, follow])
  const outcome = await ctx.db.prepare('SELECT outcome FROM tw_checks WHERE id=?').bind(checkId).first<string>('outcome')
  return { release: (await release(ctx, body.id)).body, outcome, status, digest: hash, checkedAt: ctx.now }
}
