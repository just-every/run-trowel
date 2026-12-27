import { action,head,nav } from './shell.ts'
import { e,hidden } from './fields.ts'

import { elsewhereForm } from './leads/elsewhere-view.ts'
import type { Amendment } from './leads/choices.ts'
import { mailbox, requestTime } from './leads/reply/mail.ts'
import { standingLine } from './leads/reply/standing.ts'
import { answerAction } from './leads/reply/answer-view.ts'
import { canRenew, toldWhom, wroteAgain, yesStands, type Stop } from './leads/stops/store.ts'
import { criterion, definition, type QualificationCounts } from './leads/qualification.ts'
import { windowHours, type CheckWindow } from './leads/window.ts'
import { latestLimit, type inbox, type latestInquiries } from './leads/inbox.ts'

type RequestRow = Awaited<ReturnType<typeof inbox>>['results'][number]

/** What the visitor chose to add. Their own words, so it is set apart from ours. */
export function wrote({question,telephone,history,resent}:{question:string|null,telephone:string|null,history?:string,resent?:number}, look='style="white-space:pre-line;overflow-wrap:anywhere"') {
  const words = (text:string|null) => text ? `<blockquote ${look}>${e(text)}</blockquote>` : '<p>No question.</p>'
  const changes: Amendment[] = JSON.parse(history ?? '[]')
  const current = (question || changes.length ? words(question) : '')+
    (telephone ? `<p>Telephone <b>${e(telephone)}</b> · for this request only, as the form said</p>` : '')+
    ((resent ?? 0) > changes.length ? '<p>Some resends have no earlier answers on record. An address may have changed, or the form came back before history was kept.</p>' : '')
  if (!changes.length) return current
  const repeated = changes.some(change => (change.repeatedAfter ?? 0) >= changes.at(-1)!.version)
  return `<p><b>Amended request · current answers</b></p>${current}
    ${repeated ? '<p><b>Earlier wording came back.</b> It could be a retry or a change of mind. Check which answers apply before deciding.</p>' : ''}
    <details><summary>Compare earlier answers (${changes.length})</summary>
      <p>Changes in the order received. An explicit correction means someone chose “Replace my answers”.</p>
      <ol>${changes.map(change => `<li>Before change ${e(change.version)} · ${e(change.at)} · ${change.confirmed ? 'explicit correction' : 'same form'}
        ${words(change.previous)}${change.hadTelephone ? '<p>A telephone number was supplied.</p>' : ''}
        ${change.repeatedAfter ? `<p><b>${change.previous ? 'These words' : 'A blank question'} came again after change ${e(change.repeatedAfter)}</b> · ${e(change.repeatedAt)}. The answers stayed as they were.</p>` : ''}</li>`).join('')}</ol>
    </details>`
}

export function qualificationSummary(counts: QualificationCounts) {
  return `<p><b>${counts.total} inquiries</b> · ${counts.qualified} qualified · ${counts.ruledOut} ruled out · ${counts.unknown} unknown</p>`
}

function qualificationForm(row: RequestRow, releaseId: string) {
  const labels = { qualified:'Qualified', ruled_out:'Ruled out', unknown:'Unknown' }
  const current = row.decision ?? 'unknown'
  return `<p>Request <code>${e(row.id)}</code></p>
    <p>Qualification · <b>${e(labels[current])}</b>
      ${row.recordedAt ? ' · Decision '+row.version+' · '+new Date(row.recordedAt).toISOString() : ''}</p>
    ${row.reopened ? '<p>The answers changed. The earlier decision no longer applies. Verify both facts again before assessing this request.</p>' : ''}
    ${row.assessmentRef ? `<details><summary>For an agent’s assessment that waits for your yes: the reference to compare</summary>
      <p>Current reference <code>${e(row.assessmentRef)}</code> · Version ${row.version ?? 0}</p>
      <p>Check both against the approval and verify the evidence privately. Editing invalidates this reference.</p></details>` : ''}
    ${row.agentId ? `<p>Agent ${e(row.agentId)} for ${e(row.sponsor)} · ${e(row.basis?.replace('_',' '))}<br>
      Need fits offer · ${e(row.fit)} · Wants follow-up · ${e(row.followUp)}</p>` : ''}
    <form action="/app/leads/qualify" method="post" class="actions">
      ${hidden('releaseId',releaseId)}${hidden('id',row.id)}${hidden('version',row.version ?? 0)}${hidden('resent',row.resent)}${hidden('criterion',criterion)}
      <label>Business assessment<select name="decision" required>
        <option value="">Choose a decision</option>
        ${Object.entries(labels).filter(([value])=>value!==current)
          .map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}
      </select></label><button>${row.version ? 'Correct' : 'Record'} qualification</button>
    </form>${row.standing.open ? '<p>If this request does not fit what you offer, or the person wants no answer, record <b>Ruled out</b>. Then it no longer counts as open and no answer goes out from here.</p>' : ''}`
}

/** Where to look for one answer: the service that took it, with the list of what it sent. */
const lookUp = (service: RequestRow['service']) => service ? `<a href="${e(service.list)}">${e(service.name)}</a>` : 'the mail service you used then'

const told: Record<Stop['relay'],string> = {
  not_given:'This has not been passed on to your other mail tools.',
  waiting:'Waiting for your mail relay to take it. The address is kept until then, for 30 days at most, even after erasure.',
  given:'Your mail relay has it, so none of your tools on that relay may write to them.',
  unconfirmed:'Your mail relay did not confirm it. Check that person’s opt-out in Run Edit Run.',
  refused:'Your mail relay refused the address. Tell your other mail tools yourself.',
}

function stopDetails(stop:Stop,{capturedAt,resent}:RequestRow) {
  const again = wroteAgain(stop,capturedAt,resent)
  return `<p>Replies suppressed for this address. They told <b>${e(toldWhom(stop))}</b> to stop ${stop.stoppedAt ? 'at '+e(stop.stoppedAt) : '· time unknown'}.
      ${told[stop.relay]}</p>
    ${again===null ? '<p>This request may have come in before or after they stopped. No answer goes out from here.</p>' : ''}`
}

function replyDetails(row:RequestRow,releaseId:string) {
  if (!row.replyRef) return ''
  const {id,replyRef,stop}=row
  const via = row.service?.name ?? 'your mail service', where = lookUp(row.service)
  const label = row.reply==='accepted' ? 'Accepted by '+via+' · delivery unconfirmed' : row.reply.replace('_',' ')
  const control = row.invalid || !mailbox(row.email) ? 'Address unavailable' :
    (stop ? stopDetails(stop,row) : '')+(stop && !canRenew(stop,row.capturedAt) ? '' :
    '<p>Stop future inquiry replies to this address across all releases, even after erasure. This cannot recall mail or cancel an active send.</p>'+
    action('leads/suppress',stop ? 'They told us again to stop' : 'Permanently suppress replies',{releaseId,id,replyRef},true))
  return `<details><summary>Inquiry reply · ${e(label)}${stop?' · suppressed':''}${stop && wroteAgain(stop,row.capturedAt)?' · wrote in again':''}</summary>
    <p>An agent and its approval call this request <code>${e(replyRef)}</code>.</p>
    ${row.replyStarted ? `<p>Attempt ${row.replyAttempt} · Decision ${row.replyVersion} · ${new Date(row.replyStarted).toISOString()}<br>
      Dispatch <code>${e(row.replyId)}</code> · ${row.providerId ? e(via) : 'Mail'} <code>${e(row.providerId ?? 'no receipt')}</code></p>
      ${row.reply==='uncertain' ? `<p>Nobody knows yet whether this answer went out. Look in the list of sent mails at ${where} for ${e(row.email)} at the time above. Do not send it again to find out.</p>` :
        row.reply==='accepted' ? `<p>Only ${e(via)} can tell whether it arrived. Look in the list of sent mails at ${where} for ${e(row.email)}.</p>` : ''}` : ''}
    ${control}</details>`
}

const duration = (hours:number) => hours===1 ? '1 hour' : hours+' hours'

function windowForm(window: CheckWindow, releaseId: string) {
  return `<details><summary>Agent recording window · ${duration(window.hours)} across all releases</summary>
    <p>Choose how long an authorised agent may record a processor answer after an owner verifies and delegates it.
    Allow time for approvals only while the answer will remain reliable. Contact retention can end the window sooner.</p>
    <form action="/app/leads/window" method="post" class="actions">
      ${hidden('releaseId',releaseId)}${hidden('version',window.version)}
      <label>New checks across this installation<select name="hours">
        ${windowHours.map(h=>`<option value="${h}"${h===window.hours?' selected':''}>${duration(h)}${h===1?' (default)':''}</option>`).join('')}
      </select></label><button>Save recording window</button>
    </form>
    <small>Saving grants no access and leaves existing deadlines unchanged. Withdraw a pending check to stop it now.</small>
  </details>`
}

function checkStatus(row: RequestRow, now: number) {
  if (row.checked==='conflict') return 'Conflicting checks. Withdraw and verify again.'
  if (row.expires!==null && row.expires<=now) {
    return 'Recording window expired at '+new Date(row.expires).toISOString()+'. Withdraw and verify again.'
  }
  if (!row.currentCheck || !row.available || !row.expires) return 'Delegated recording unavailable. Keep delivery on hold.'
  return 'An authorised agent can record this answer before '+new Date(row.expires).toISOString()+'.'
}

/** Whether a request went on to the company that handles it for this one, where the visitor agreed to that. */
const passedOn: Record<string,string> = {
  captured:'Not passed on to another company.',
  sending:'Being passed on to another company.',
  delivered:'Passed on to another company, which confirmed receipt.',
  rejected:'Not passed on. The other company refused it.',
}

function delivery(row: RequestRow, releaseId: string, window: CheckWindow, now: number) {
  const check = row.reference ? `<p>Processor check by ${e(row.verifier)} at ${e(row.checkedAt)} · ${e(row.checked)}.</p>` : ''
  if (row.confirmation) return `<p>Processor confirmed ${row.confirmation==='received'?'receipt':'nonreceipt'}.
    Attempt ${e(row.attempt)} · Recorded by ${e(row.actor)} at ${e(row.started)}.</p>${check}`
  if (row.delivery !== 'uncertain') return `<small>${e(passedOn[row.delivery] ?? row.delivery)}</small>`
  const fields = {releaseId,id:row.id,attempt:row.attempt,latest:row.latest,generation:row.generation,windowVersion:window.version}
  const details = `<p><b>Passed on to another company, your processor. Whether it arrived is not known.</b> Attempt ${e(row.attempt)} at ${e(row.started)}</p>
    <p>Processor ${e(row.endpoint)}<br>Delivery ID <code>${e(row.deliveryId)}</code></p>
    ${row.reference ? `${check}
      <p>${checkStatus(row,now)}</p>
      ${action('leads/withdraw','Withdraw delegation',{...fields,reference:row.reference},true)}` : ''}`
  if (!row.available || !row.deliveryId) return details+'<p>The original receiver is unavailable. Keep delivery on hold.</p>'
  if (row.reference && !row.currentCheck) return details
  return details+`<p>Ask the processor to check this delivery ID across all attempts.
      If the answer is unclear or processing is pending, leave this open. Recording an answer sends nothing.</p>
    ${row.reference ? '' :
      `<p>Verify independently before delegating. An agent with separate confirmation permission will have up to
        ${duration(window.hours)} to record this answer, ending earlier if contact retention expires.</p>`}
    <form action="/app/leads/reconcile" method="post" class="actions">
      ${Object.entries(fields).map(([name,value])=>hidden(name,value)).join('')}
      <label>Processor confirmation<select name="outcome" required>
        <option value="">Choose a confirmed outcome</option>
        <option value="received">Received</option>
        <option value="not_received">Never received · allow an authorised retry</option>
      </select></label><button>Record confirmation</button>
      ${row.reference ? '' : '<button formaction="/app/leads/delegate">Delegate recording of verified outcome</button>'}
    </form>`
}

/** What else still waits for an answer, on the page of one request. The oldest comes first. */
function nextOpen(newest: Awaited<ReturnType<typeof latestInquiries>>, receipt: string) {
  const open = newest.filter(row=>row.standing.open && row.id!==receipt), next = open.at(-1)
  const unsure = newest.filter(row=>row.standing.unsure && row.id!==receipt).length
  const check = unsure ? ` <a href="/app/requests">${unsure===1 ? 'One answer' : unsure+' answers'} may not have gone out</a>.` : ''
  const among = newest.length===latestLimit ? ` among the newest ${latestLimit}` : ''
  return next ? `<p><b>${open.length===1 ? 'One more request is' : open.length+' more requests are'} open${among}.</b>
    <a href="/app/leads?release=${e(encodeURIComponent(next.releaseId))}&amp;receipt=${e(encodeURIComponent(next.id))}">Open the ${open.length===1 ? 'request' : 'oldest'}</a>${check}</p>` :
    `<p>No other request is open${among}.${check}</p>`
}

/** With `one`, this is the page of one request, which comes before everything about the release. */
export function leadView({ counts, gone, window, now, people, publication, results, more, erased }: Awaited<ReturnType<typeof inbox>>, brand: string, page: number, one?: { receipt: string, newest: Awaited<ReturnType<typeof latestInquiries>> }) {
  const link = '/app/leads?release=' + encodeURIComponent(publication.id)
  const requests = `${one ? `<p><b>This page shows one request.</b> <a href="${e(link)}">Show all requests for this release</a></p>${nextOpen(one.newest,one.receipt)}` : ''}
    ${results.map(row=>`<section class="spread item"><div style="min-width:0;overflow-wrap:anywhere">
      <b>${e(row.email)}</b><p>${e(requestTime(row.capturedAt))} · Marketing ${row.marketing && yesStands(row.stop,row.capturedAt,row.corrected)?'allowed on the form, unless your mail service knows a stop':'off'}</p>${wrote(row)}${standingLine(row.standing)}
      <p class="actions" style="margin:12px 0">${answerAction(row,publication.id)}</p>
      ${qualificationForm(row,publication.id)}${elsewhereForm(row,publication.id,people,now)}${replyDetails(row,publication.id)}${delivery(row,publication.id,window,now)}</div>
      ${action('leads/erase','Erase contact',{ releaseId:publication.id,id:row.id },true)}</section>`).join('') || (erased ? '<p><b>The address, the telephone number and the question of this request are erased.</b> Only the anonymous count keeps it.</p>' :
      '<p>No current contact details for this release.</p>')}`
  const about = `${counts ? `<h2>Which requests fit your offer</h2>${qualificationSummary(counts)}
    ${gone ? `<p>${gone===1 ? 'One of the unknown was erased or has expired. Whether it' : gone+' of the unknown were erased or have expired. Whether they'} had an answer no longer shows here.</p>` : ''}
    <p><b>Qualified</b> means: ${definition}</p>
    <small>This rule is called ${criterion}. All requests for this release. Erasure and expiry remove decisions and leave the inquiry unknown.
    Qualification sends nothing and is independent of delivery and sales.</small>` : ''}
    ${windowForm(window,publication.id)}
    <p>Contact details go 30 days after the request, or sooner if the company you pass them on to asks for that, and with them the yes to marketing. Erasure clears the address, the telephone number and the question of one request and keeps the anonymous count.
    When a person asks to be forgotten, erase each of their requests here and look for them under <a href="/app/move?leads">Import exports</a> too.
    Mails about them in your own mailboxes and at your mail service stay there until you delete them yourself.</p>`
  return `${head('Requests · '+brand)}${nav(brand,true,'Requests',publication.revision)}
    <main id="main"><header><div><a href="/app?revision=${e(publication.revision)}">Back to revision</a> · <a href="${e(link)}">All requests for this release</a> · <a href="/app/requests">All releases</a><h1>Requests</h1><p>${e(new URL(publication.url).pathname)} · release ${e(publication.id.slice(0,8))}</p></div></header>
    <article class="stack">
    ${one ? requests + about : about + requests}
    <p class="actions">${page>1?`<a href="${e(link)}&amp;page=${page-1}">Previous</a>`:''}
    ${more?`<a href="${e(link)}&amp;page=${page+1}">Next</a>`:''}</p>
    </article></main></body></html>`
}
