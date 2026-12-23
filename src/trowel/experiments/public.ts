import { boundedText } from '../body.ts'
import { e, hidden } from '../fields.ts'
import { Invalid, type Context, type Release } from '../model.ts'
import { attachReference, type Handoff } from '../outcomes/handoff.ts'
import { carryLabels, labelled, readLabels, type Labels } from '../outcomes/labels.ts'
import { labelQuestions } from '../pages/questions.ts'
import { actionLink } from '../pages/render.ts'
import { leadPage } from '../leads/form.ts'
import { release } from '../publishing.ts'
import { revision } from '../revisions.ts'
import { click, present } from './attribution.ts'
import { uncounted } from '../outcomes/receipts.ts'
import { digest, reserveVisit, visitFrom, type Visit } from './receipts.ts'
import { releaseFor, routedExperiment, type Experiment } from './store.ts'

async function submission(ctx: Context, request: Request) {
  if (request.headers.get('Origin') !== ctx.origin) throw new Invalid('Invalid form origin', 403)
  if (!request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) throw new Invalid('Check experiment form')
  const text = await boundedText(request, 1024, new Invalid('Check experiment form')) ?? ''
  const params = new URLSearchParams(text)
  if (params.getAll('consent').length > 1 || params.getAll('qualityConsent').length > 1) throw new Invalid('Check experiment consent')
  return Object.fromEntries(params)
}

export async function experimentClick(ctx: Context, request: Request, revisionId: string, measure: boolean, handoff?: Handoff) {
  const { releaseId, clickId } = await submission(ctx, request)
  if (!releaseId || !/^[0-9a-f]{64}$/.test(clickId)) throw new Invalid('Check experiment click')
  const saved = await release(ctx, releaseId)
  if (saved.body.revision !== revisionId || saved.action === 'unpublish' || !saved.body.verifiedAt) {
    throw new Invalid('Check experiment release', 409)
  }
  const test = await routedExperiment(ctx, saved.body.url)
  if (!test?.started?.expected || test.finished ||
      ![test.config.controlReleaseId, test.config.treatmentReleaseId].includes(releaseId)) {
    throw new Invalid('Experiment changed. Reload the page.', 409)
  }
  const { body } = await revision(ctx, revisionId)
  if (body.brief.href === 'lead') throw new Invalid('This page has no outbound action', 409)
  const target = new URL(body.brief.href)
  const signed = test.config.metric !== 'clicks'
  if (measure && (!signed || target.href === handoff?.destination)) {
    // The way to the signed receiver carries no labels, so there is nothing to look at.
    const labels = target.href === handoff?.destination ? undefined : readLabels(request.url)
    // Without a stored click there is nothing a later goal could belong to. The visitor still gets there.
    const clicked = await click(ctx, releaseId, clickId, labels).catch(error => uncounted('click', error))
    if (clicked === false) throw new Invalid('Experiment changed. Reload the page.', 409)
    if (clicked && signed && handoff) await attachReference(target, ctx.origin, releaseId, handoff, clickId)
    else if (labels) carryLabels(target, labels, handoff)
  }
  return new Response(null, { status: 303, headers: {
    Location: target.href, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'strict-origin',
  } })
}

// Only read tab storage on an affirmative interaction. A fresh visit gets its
// own ID even when this tab already has an unexpired assignment.
function consentForm(start: string, seconds: number, nonce: string, measurement: string, leads: boolean) {
  return `<form method="post" id="participate">
    <p class="notice">Optional page test. Allow this tab to remember a version for ${seconds} seconds and measure ${measurement}.</p>
    ${leads ? hidden('qualityConsent', 'fit-v1') : ''}${hidden('start', start)}${hidden('assignmentId', '')}${hidden('visitId', '')}
    <button type="submit" name="consent" value="granted" disabled>Allow measurement and view version</button>
    </form><script nonce="${nonce}">
      const form = document.getElementById('participate')
      form.querySelector('button').disabled = false
      form.onsubmit = () => {
        let saved
        try { saved = JSON.parse(sessionStorage.getItem('trowel.' + form.elements.start.value)) } catch {}
        form.elements.assignmentId.value = saved?.expires > Date.now() ? saved.id : crypto.randomUUID()
        form.elements.visitId.value = crypto.randomUUID()
      }
    </script>`
}

export async function experimentPage(ctx: Context, request: Request, live: Release, experiment: Experiment,
  measure: boolean, headers: Record<string, string>, handoff?: Handoff) {
  const form = request.method === 'POST' ? await submission(ctx, request) : null
  if (form?.consent === 'denied' && form.start && form.assignmentId) {
    // A visitor may leave from a previously loaded page even after finish.
    const original = await ctx.db.prepare(`SELECT id FROM tw_experiments
      WHERE url=? AND json_extract(started,'$.id')=?`).bind(live.url, form.start).first<{ id:string }>()
    if (original) {
      await ctx.db.prepare('UPDATE tw_experiment_assignments SET withdrawn=1 WHERE experiment_id=? AND id=?')
        .bind(original.id, await digest(original.id, 'assignment', form.assignmentId)).run()
    }
    return new Response(null, { status:303, headers:{ Location:live.url, 'Cache-Control':'no-store' } })
  }
  if (experiment.finished) throw new Invalid('Experiment no longer active', 409)
  const { started, config: { metric, measurement } } = experiment
  if (!started || started.expected !== live.id || measurement.source !== 'local') {
    throw new Invalid('The experiment changed. Reload the page.', 409)
  }
  if (form && (form.start !== started.id || form.consent !== 'granted')) throw new Invalid('Check experiment consent', 409)
  const eligible = measure && (metric === 'leads' || metric === 'clicks' || !!handoff)
  const visit = eligible && form ? visitFrom(form) : null
  const labels = measure ? readLabels(request.url) : {}
  const show = (seen: Visit | null) => splitPage(ctx, live, experiment, started, measurement, form, seen, eligible, labels, headers, handoff)
  try { return await show(visit) }
  catch (error) {
    if (!visit || error instanceof Invalid) throw error
    // The visit could not be stored. Show the control as to anyone who is not taking part.
    uncounted('visit', error)
    return show(null)
  }
}

async function splitPage(ctx: Context, live: Release, { id, config }: Experiment, started: NonNullable<Experiment['started']>,
  local: Extract<Experiment['config']['measurement'], { source: 'local' }>, form: Record<string, string> | null,
  visit: Visit | null, eligible: boolean, labels: Labels, headers: Record<string, string>, handoff?: Handoff) {
  const leads = config.metric === 'leads'
  const signed = !leads && config.metric !== 'clicks'
  const seconds = local.assignmentWindowSeconds
  const assignment = visit && await reserveVisit(ctx, id, visit, seconds, local.treatmentPercent)
  if (visit && !assignment) throw new Invalid('Assignment expired or changed. Reload the page.', 409)
  const releaseId = releaseFor(config, assignment?.arm ?? 'control')
  const saved = await release(ctx, releaseId)
  const { body, html } = await revision(ctx, saved.body.revision)
  const target = body.brief.href === 'lead' ? null : new URL(body.brief.href)
  const link = actionLink(body.id)
  if (leads !== (target === null) || (target && !html.includes(link)) || saved.body.url !== live.url ||
      saved.action === 'unpublish' || (visit && signed && target?.href !== handoff?.destination)) {
    throw new Invalid('Experiment page unavailable', 409)
  }

  const nonce = crypto.randomUUID().replaceAll('-', '')
  let participation = '', reference: string | undefined
  if (visit && assignment) {
    reference = await present(ctx, id, assignment.arm, visit, releaseId, leads, labels)
    participation = `<form method="post">
        ${hidden('start', started.id)}${hidden('assignmentId', visit.assignmentId)}
        <button id="leave" name="consent" value="denied">Leave test and clear this assignment</button>
      </form>
      <script nonce="${nonce}">
        const key = 'trowel.${started.id}'
        try { sessionStorage.setItem(key, JSON.stringify({id:'${visit.assignmentId}',expires:${assignment.expires_at}})) } catch {}
        document.getElementById('leave').onclick = () => { try { sessionStorage.removeItem(key) } catch {} }
      </script>`
  } else if (eligible && (!signed || target?.href === handoff?.destination)) {
    const measurement = leads ? 'this view and whether your request is accepted. We link accepted requests to this version to compare offer fit and interest in follow-up in aggregate. Leaving removes that link' :
      signed ? `this view and click. If the destination confirms the goal “<bdi>${e(config.goal)}</bdi>”,
        we may link that outcome to both. This choice covers only this test.
        You can leave the test to stop further linking` :
      'this view and click'
    participation = consentForm(started.id, seconds, nonce, measurement, leads)
  }

  let page: string
  let policy = headers['Content-Security-Policy']
  if (!target) {
    const rendered = leadPage(html, releaseId, reference, labels)
    if (!rendered) throw new Invalid('Lead form unavailable', 503)
    // A tab may still have the acceptance-only notice from before the update.
    // Carry the additional opt-in only on the resulting measured form.
    const quality = reference && form?.qualityConsent === 'fit-v1' ? hidden('qualityConsent', 'fit-v1') : ''
    page = rendered.replace('</form>', () => hidden('start', started.id) + quality + '</form>' + participation)
  } else {
    const label = `${e(body.brief.cta)} <span aria-hidden="true">→</span>`
    const go = '/go/' + body.id
    const path = target.href === handoff?.destination ? go : labelled(go, labels)
    carryLabels(target, labels, handoff)
    const action = reference ? `<form action="${e(path)}" method="post">
      ${hidden('releaseId', releaseId)}${hidden('clickId', reference)}
      <button class="cta">${label}</button></form>${participation}` :
      `${participation}<a class="cta" rel="noreferrer" href="${e(target.href)}">${label}</a>`
    page = html.replace(/<a class="cta" href="\/go\/[^"]+">.*?<\/a>/s, () => action)
    policy = policy.replace("form-action 'self'", "form-action 'self' " + target.origin)
  }
  return new Response(labelQuestions(page, live.url, labels), { headers: {
    ...headers, 'X-Trowel-Release': releaseId, 'Cache-Control': 'private, no-store, no-transform',
    'Content-Security-Policy': policy + "; script-src 'nonce-" + nonce + "'",
  } })
}
