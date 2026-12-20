import { action,head,nav } from './shell.ts'
import { e,hidden } from './fields.ts'

import { criterion, definition, type QualificationCounts } from './leads/qualification.ts'
import type { inbox } from './leads/inbox.ts'

type RequestRow = Awaited<ReturnType<typeof inbox>>['results'][number]

export function qualificationSummary(counts: QualificationCounts) {
  return `<p><b>${counts.total} inquiries</b> · ${counts.qualified} qualified · ${counts.ruledOut} ruled out · ${counts.unknown} unknown</p>`
}

function qualificationForm(row: RequestRow, releaseId: string) {
  const labels = { qualified:'Qualified', ruled_out:'Ruled out', unknown:'Unknown' }
  const current = row.decision ?? 'unknown'
  return `<p>Request <code>${e(row.id)}</code></p>
    <p>Qualification · <b>${e(labels[current])}</b>
      ${row.recordedAt ? ' · Decision '+row.version+' · '+new Date(row.recordedAt).toISOString() : ''}</p>
    <form action="/app/leads/qualify" method="post" class="actions">
      ${hidden('releaseId',releaseId)}${hidden('id',row.id)}${hidden('version',row.version ?? 0)}${hidden('criterion',criterion)}
      <label>Business assessment<select name="decision" required>
        <option value="">Choose a decision</option>
        ${Object.entries(labels).filter(([value])=>value!==current)
          .map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}
      </select></label><button>${row.version ? 'Correct' : 'Record'} qualification</button>
    </form>`
}

function delivery(row: RequestRow, releaseId: string) {
  const check = row.reference ? `<p>Processor check by ${e(row.verifier)} at ${e(row.checkedAt)} · ${e(row.checked)}.</p>` : ''
  if (row.confirmation) return `<p>Processor confirmed ${row.confirmation==='received'?'receipt':'nonreceipt'}.
    Attempt ${e(row.attempt)} · Recorded by ${e(row.actor)} at ${e(row.started)}.</p>${check}`
  if (row.delivery !== 'uncertain') return `<small>Delivery ${e(row.delivery)}</small>`
  return `<p><b>Delivery uncertain</b> · Attempt ${e(row.attempt)} at ${e(row.started)}</p>
    <p>Processor ${e(row.endpoint)}<br>Delivery ID <code>${e(row.deliveryId)}</code></p>
    ${row.reference ? `${check}
      <p>${row.checked==='conflict' ? 'Conflicting checks. Withdraw and verify again.' :
        'Delegated recording expires at '+new Date(row.expires!).toISOString()+'.'}</p>
      ${action('leads/withdraw','Withdraw delegation',{releaseId,id:row.id,attempt:String(row.attempt),
        latest:String(row.latest),reference:row.reference},true)}` : ''}
    ${row.available && row.deliveryId ? `<p>Ask the processor to check this delivery ID across all attempts.
      If the answer is unclear or processing is pending, leave this open. Recording an answer sends nothing.</p>
    ${row.reference ? '' :
      '<p>To delegate recording for one hour, verify the outcome here first. Only an agent with separate confirmation permission can record it.</p>'}
    <form action="/app/leads/reconcile" method="post" class="actions">
      ${hidden('releaseId',releaseId)}${hidden('id',row.id)}${hidden('attempt',row.attempt)}${hidden('latest',row.latest)}
      <label>Processor confirmation<select name="outcome" required>
        <option value="">Choose a confirmed outcome</option>
        <option value="received">Received</option>
        <option value="not_received">Never received · allow an authorised retry</option>
      </select></label><button>Record confirmation</button>
      ${row.reference ? '' : '<button formaction="/app/leads/delegate">Delegate recording of verified outcome</button>'}
    </form>` : '<p>The original receiver is unavailable. Keep delivery on hold.</p>'}`
}

export function leadView({ counts, publication, results, more }: Awaited<ReturnType<typeof inbox>>, brand: string, page: number) {
  const link = '/app/leads?release=' + encodeURIComponent(publication.id)
  return `${head('Requests · '+brand)}${nav(brand,true,'Requests',publication.revision)}
    <main id="main"><header><div><a href="/app?revision=${e(publication.revision)}">Back to revision</a> · <a href="${e(link)}">All requests for this release</a> · <a href="/app/requests">All releases</a><h1>Requests</h1><p>${e(new URL(publication.url).pathname)} · release ${e(publication.id.slice(0,8))}</p></div></header>
    <article class="stack">
    ${counts ? `<h2>Release qualification · ${criterion}</h2>${qualificationSummary(counts)}
    <p>${definition}</p>
    <small>All requests for this release. Erasure and expiry remove decisions and leave the inquiry unknown.
    Qualification sends nothing and is independent of delivery and sales.</small>` : ''}
    <p>Contact details expire after 30 days or sooner if the destination requires it. Erasure clears the contact details and keeps the anonymous count.</p>
    ${results.map(row=>`<section class="spread item"><div style="min-width:0;overflow-wrap:anywhere">
      <b>${e(row.email)}</b><p>${e(row.capturedAt.replace('T',' ').slice(0,16))} UTC · Marketing ${row.marketing?'allowed':'off'}</p>
      ${qualificationForm(row,publication.id)}${delivery(row,publication.id)}</div>
      ${action('leads/erase','Erase contact',{ releaseId:publication.id,id:row.id },true)}</section>`).join('') || '<p>No current contact details for this release.</p>'}
    <p class="actions">${page>1?`<a href="${e(link)}&amp;page=${page-1}">Previous</a>`:''}
    ${more?`<a href="${e(link)}&amp;page=${page+1}">Next</a>`:''}</p>
    </article></main></body></html>`
}
