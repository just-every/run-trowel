import { write } from './write.ts'
import type { FinishReceipt } from './experiments/store.ts'
import { notice, withoutLeadEnvelope } from './leads/form.ts'
import { decorateLabel } from '../modules/demo/label.mjs'
import { field, Invalid, type Context, type Input, type Release } from './model.ts'
import { digest, evidenceGuard, revision, staleEvidence } from './revisions.ts'
import { picturesGuard, requirePictures, showPictures } from './look/store.ts'

type Action = 'publish' | 'rollback' | 'unpublish'
interface Stored { body: string, action: Action, previous: string | null, slug: string }
// A deployed installation publishes over HTTPS. A local one (rer dev, a disposable proof) publishes on this computer.
export function loopbackOrigin(value: string): boolean {
  const url = new URL(value)
  return url.protocol === 'http:' && (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost'))
}

export async function release(ctx: Context, id: string) {
  const row = await ctx.db.prepare('SELECT body, action, previous, slug FROM tw_releases WHERE id=?')
    .bind(id).first<Stored>()
  if (!row) throw new Invalid('Unknown release', 404)
  return { ...row, body: JSON.parse(row.body) as Release }
}

export async function publish(ctx: Context, input: Input, action: Action, decision?: FinishReceipt) {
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
  // Rollback intentionally restores a retained verified artifact, even if
  // its quotation has since been superseded. Retirement must always work.
  const guard = action === 'publish' || decision ? evidenceGuard(page) : { sql: '1', args: [] }
  // The guard and route move run in one D1 transaction. A replay never moves traffic.
  // Neither may a page come back without a picture that was deleted. Retirement needs none.
  // The same operation sent again gets the release it made then, whatever happened to its pictures since.
  if (action !== 'unpublish' && !await ctx.db.prepare('SELECT 1 FROM tw_releases WHERE operation=?').bind(operation).first()) {
    await requirePictures(ctx, page)
  }
  const pictures = action === 'unpublish' ? { sql: '1', args: [] } : picturesGuard(page)
  const insert = ctx.db.prepare(`INSERT INTO tw_releases(id,slug,body,operation,previous,action)
    SELECT ?,?,?,?,?,? WHERE (SELECT current_id FROM tw_routes WHERE slug=?) IS ? AND ${guard.sql} AND ${pictures.sql}
      ${decision ? `AND EXISTS (SELECT 1 FROM tw_experiments WHERE id=? AND url=?
        AND finished IS NULL AND json_extract(started,'$.expected')=?)` : ''}
    ON CONFLICT(operation) DO NOTHING`)
    .bind(result.id, page.slug, JSON.stringify(result), operation, expected, action, page.slug, expected, ...guard.args, ...pictures.args,
      ...(decision ? [decision.experimentId, url, expected] : []))
  const move = ctx.db.prepare(`INSERT INTO tw_routes(slug,current_id)
    SELECT slug,id FROM tw_releases WHERE id=? ON CONFLICT(slug) DO UPDATE SET current_id=excluded.current_id`)
    .bind(result.id)
  const steps: D1PreparedStatement[] = []
  if (expected) {
    // A normal release on this slug supersedes the split. A finish records
    // the original arm and a separate, newly published release atomically.
    const end = decision ? { ...decision, publishedReleaseId: result.id } : {
      id: crypto.randomUUID(), at: ctx.now, actor: ctx.actor, event: 'experiment.ended',
      url, revision: id, releaseId: result.id, superseded: true,
    }
    steps.push(ctx.db.prepare(`UPDATE tw_experiments SET finished=json_set(?, '$.experimentId', id)
      WHERE url=? AND finished IS NULL AND json_extract(started,'$.expected')=?
        AND EXISTS (SELECT 1 FROM tw_releases WHERE id=?)`)
      .bind(JSON.stringify(end), url, expected, result.id))
  }
  steps.push(move)
  if (action !== 'unpublish') steps.push(...showPictures(ctx, page, result.id))
  if (page.brief.href === 'lead' && action !== 'unpublish') {
    if (page.requestReceiver && !rollback) {
      if (ctx.requestReceiver !== page.requestReceiver) throw new Invalid('Request receiver is no longer configured', 409)
      steps.push(ctx.db.prepare(`INSERT INTO lead_destinations(release_id,id,endpoint,retention_days)
        SELECT id,'request-v1',?,30 FROM tw_releases WHERE id=?`).bind(page.requestReceiver, result.id))
      // Keep the legacy default destination empty. Only the opted-in receipt
      // gets a destination, even if an older Worker serves this artifact.
      steps.push(ctx.db.prepare(`INSERT INTO lead_forms(release_id,notice)
        SELECT id,? FROM tw_releases WHERE id=?`).bind(notice, result.id))
    } else if (rollback) {
      // Restore the historical form and its authorized destination together.
      // Revocation (enabled=0) travels with the destination.
      steps.push(ctx.db.prepare(`INSERT INTO lead_destinations(release_id,id,endpoint,retention_days,enabled)
        SELECT new.id,d.id,d.endpoint,d.retention_days,d.enabled AND NOT EXISTS (
          SELECT 1 FROM lead_destinations revoked
          WHERE revoked.id=d.id AND revoked.endpoint=d.endpoint AND revoked.enabled=0
        )
        FROM tw_releases new JOIN lead_forms f ON f.release_id=?
        JOIN lead_destinations d ON d.release_id=f.release_id AND d.id=COALESCE(?,f.destination_id)
        WHERE new.id=?`).bind(rollback.body.id, page.requestReceiver ? 'request-v1' : null, result.id))
      steps.push(ctx.db.prepare(`INSERT INTO lead_forms(release_id,notice,destination_id)
        SELECT new.id,COALESCE(f.notice,?),d.id FROM tw_releases new
        LEFT JOIN lead_forms f ON f.release_id=?
        LEFT JOIN lead_destinations d ON d.release_id=new.id AND d.id=f.destination_id
        WHERE new.id=?`).bind(notice, rollback.body.id, result.id))
    } else {
      steps.push(ctx.db.prepare(`INSERT INTO lead_forms(release_id,notice)
        SELECT id,? FROM tw_releases WHERE id=?`).bind(notice, result.id))
    }
  }
  await write(ctx, insert, steps)
  const row = await ctx.db.prepare('SELECT * FROM tw_releases WHERE operation=?').bind(operation).first<Stored>()
  if (!row && guard.args.length && await staleEvidence(ctx, page)) throw new Invalid('Site read is stale. Review a new proposal before publishing.', 409)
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
    const html = await response.text()
    const page = action === 'unpublish' ? null : await revision(ctx, body.revision)
    const artifact = page?.body.brief.href === 'lead' ? withoutLeadEnvelope(html, body.id) : html
    hash = artifact === null ? null : await digest(artifact)
    // Base adds a deterministic title and label to a local development document.
    // Match the entire labelled artifact, never a subset of its visible text.
    let expected = body.digest
    if (hash !== expected && status === 200 && loopbackOrigin(ctx.origin)) {
      if (!page) throw new Error('Verified artifacts require a revision')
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
  await write(ctx, check, action === 'unpublish' ? [update] : [update, follow])
  const outcome = await ctx.db.prepare('SELECT outcome FROM tw_checks WHERE id=?').bind(checkId).first<string>('outcome')
  return { release: (await release(ctx, body.id)).body, outcome, status, digest: hash, checkedAt: ctx.now,
    scope: action === 'unpublish' ? 'route-removal' : 'served-artifact', claimAccuracy: 'unverified',
    ...(loopbackOrigin(ctx.origin) && action !== 'unpublish' && { reach: 'this-computer', next: 'Only this computer can open the page, and the page names this address as its own. Before buyers can come, the owner gives the installation a public address. See Give it a public address in OPERATIONS.md. Then propose the page again and publish that revision.' }) }
}
