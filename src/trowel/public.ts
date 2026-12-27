import branding from '../branding.json' with { type: 'json' }
import { Invalid, type Context, type Release, type Revision } from './model.ts'
import { attachReference, type Handoff } from './outcomes/handoff.ts'
import { carryLabels, readLabels, type Labels } from './outcomes/labels.ts'
import { experimentClick, experimentPage } from './experiments/public.ts'
import { routedExperiment } from './experiments/store.ts'
import { record } from './outcomes/index.ts'
import { uncounted } from './outcomes/receipts.ts'
import { fromMachine } from './outcomes/machines.ts'
import { labelQuestions } from './pages/questions.ts'
import { actionLink, correctable, receivedPage } from './pages/render.ts'
import { hasLook } from './look/render.ts'
import type { Look } from './look/store.ts'
import { loopbackOrigin } from './publishing.ts'
import { accept, submittedForm } from './leads/public-capture.ts'
import { leadPage, publicRequest } from './leads/form.ts'
import type { RequestForm } from './leads/asks.ts'
import { e } from './fields.ts'

export const htmlHeaders = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; frame-ancestors 'self'; frame-src 'self'; form-action 'self'; base-uri 'none'"
}

const count = (ctx: Context, release: Release, kind: 'visit' | 'click', labels: Labels) =>
  record(ctx, release, kind, crypto.randomUUID(), labels).catch(error => uncounted(kind, error))

async function clickRelease(ctx: Context, page: Revision, live: Release, query: URLSearchParams) {
  const ids = query.getAll('release')
  if (ids.length > 1) return null
  if (ids[0] === live.id) return live
  // An older revision-only link is ambiguous once two releases could have served it.
  const { results } = await ctx.db.prepare(`SELECT body FROM tw_releases
    WHERE slug=? AND action<>'unpublish' AND json_extract(body,'$.revision')=?
      ${ids.length ? 'AND id=?' : ''} LIMIT 2`)
    .bind(page.slug, page.id, ...ids).all<{body: string}>()
  return results.length === 1 ? JSON.parse(results[0].body) as Release : null
}

export async function publicPage(ctx: Context, request: Request, handoff?: Handoff): Promise<Response | null> {
  const url = new URL(request.url)
  const match = /^\/(p|go|lead)\/([a-z0-9-]+)$/.exec(url.pathname)
  if (!match) return null
  const [, kind, key] = match
  if (kind === 'lead' ? request.method !== 'POST' : !['GET','POST'].includes(request.method)) {
    return new Response(null, { status: 405 })
  }
  // Fetch can combine repeated fields. A refusal in any value wins.
  const refuses = (name: string) => request.headers.get(name)?.split(',').some(value => value.trim() === '1')
  const allowed = !refuses('Sec-GPC') && !refuses('DNT') &&
    !['Purpose', 'Sec-Purpose'].some(name => request.headers.get(name)?.toLowerCase().includes('prefetch')) &&
    !request.headers.has('X-Trowel-Check') && !fromMachine(request, loopbackOrigin(ctx.origin))
  const labels = allowed ? readLabels(request.url) : {}
  if (kind === 'go' && request.method === 'POST') return experimentClick(ctx, request, key, allowed, handoff)
  if (kind === 'lead') {
    if (request.headers.get('Origin') !== ctx.origin) throw new Invalid('Invalid form origin', 403)
    const form = await submittedForm(request)
    const row = await ctx.db.prepare(`SELECT r.body,json_extract(p.body,'$.form') AS form,json_extract(p.body,'$.look') AS look,
        json_extract(p.body,'$.requestReceiver') AS receiver FROM tw_releases r
      JOIN tw_revisions p ON p.id=json_extract(r.body,'$.revision')
      WHERE r.id=? AND p.id=? AND json_extract(p.body,'$.brief.href')='lead'`)
      .bind(form.get('release'), key).first<{body:string,form:string|null,look:string|null,receiver:string|null}>()
    if (!row) throw new Invalid('This form has changed. Open the current page.', 409)
    const release: Release = JSON.parse(row.body)
    const asks: RequestForm | undefined = row.form === null ? undefined : JSON.parse(row.form)
    const { correction } = await accept(ctx, release, form, allowed, labels, asks)
    const next = asks?.next ? `<p>${e(asks.next)}</p>` : ''
    const headers = { ...htmlHeaders, 'X-Trowel-Release': release.id }
    const edit = correction && { ...correction, revision: key, form, asks, receiver: row.receiver ?? undefined }
    const look: Look | undefined = row.look === null ? undefined : JSON.parse(row.look)
    // The request is stored by now, so a name that cannot be read never turns it into an error.
    const known = (await ctx.companyName?.().catch(() => undefined))?.trim()
    const company = known && known !== branding.name ? known : 'The company'
    if (edit || hasLook(look)) return new Response(receivedPage(look, asks?.next, company, edit), { headers })
    return new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Request received</title><main style="margin:10vh auto;padding:0 1rem;max-width:36rem;font:1.25rem system-ui;color:${branding.primaryColor}"><h1>Request received</h1><p>Thank you. ${e(company)} received your request.</p>${next}<p>${correctable}</p></main></html>`, { headers })
  }
  const row = await ctx.db.prepare(`SELECT r.body, r.action, p.body AS revision, p.html, f.release_id AS leadForm
    FROM tw_routes t JOIN tw_releases r ON t.current_id=r.id
    JOIN tw_revisions p ON p.id=json_extract(r.body,'$.revision')
    LEFT JOIN lead_forms f ON f.release_id=r.id
    WHERE ${kind === 'p' ? 't.slug=?1' : 't.slug=(SELECT slug FROM tw_revisions WHERE id=?1) AND p.id=?1'}`).bind(key)
    .first<{body:string, action:string, revision:string, html:string, leadForm:string|null}>()
  if (!row) return new Response('Page unavailable', { status: 404 })
  const release: Release = JSON.parse(row.body)
  const page: Revision = JSON.parse(row.revision)
  const headers = { ...htmlHeaders, 'X-Trowel-Release': release.id }
  if (row.action === 'unpublish') return new Response('Page unavailable', { status: 404, headers })
  const experiment = await routedExperiment(ctx, release.url)
  const running = experiment?.started?.expected && !experiment.finished
  const measure = allowed && !running
  if (kind === 'p') {
    if (experiment && (running || request.method === 'POST')) return experimentPage(ctx, request, release, experiment, allowed, headers, handoff)
    if (request.method !== 'GET') return new Response(null, { status: 405 })
    let html: string | null = row.html
    if (page.brief.href === 'lead') html = row.leadForm ? leadPage(row.html, release.id, publicRequest(measure), labels) : null
    else if (measure) html = html.replace(actionLink(page.id), () => actionLink(page.id, labels, release.id))
    if (html === null) throw new Invalid('Lead form unavailable', 503)
    if (measure) await count(ctx, release, 'visit', labels)
    html = labelQuestions(html, release.url, labels)
    return new Response(html, { headers: { ...headers, 'Cache-Control': 'no-store, no-transform' } })
  }
  if (kind === 'go' && page.brief.href !== 'lead') {
    const target = new URL(page.brief.href)
    if (target.protocol !== 'https:' || target.username || target.password) throw new Invalid('Invalid destination')
    carryLabels(target, labels, handoff)
    const served = measure && await clickRelease(ctx, page, release, url.searchParams)
      .catch(error => uncounted('click', error))
    if (served) {
      if (handoff && !page.omitGoalReference) await attachReference(target, ctx.origin, served.id, handoff)
      await count(ctx, served, 'click', labels)
    }
    // The company's own site learns which host sent the visitor, never the page or its labels.
    return new Response(null, { status: 303, headers: { Location: target.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'strict-origin' } })
  }
  return new Response(null, { status: 404 })
}
