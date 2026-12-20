import { action,head,nav } from './shell.ts'
import { e,hidden } from './fields.ts'

import type { inbox } from './leads/inbox.ts'

type RequestRow = Awaited<ReturnType<typeof inbox>>['results'][number]

function delivery(row: RequestRow, releaseId: string) {
  if (row.confirmation) return `<p>Processor confirmed ${row.confirmation==='received'?'receipt':'nonreceipt'}.
    Attempt ${e(row.attempt)} · Recorded by ${e(row.actor)} at ${e(row.started)}.</p>`
  if (row.delivery !== 'uncertain') return `<small>Delivery ${e(row.delivery)}</small>`
  return `<p><b>Delivery uncertain</b> · Attempt ${e(row.attempt)} at ${e(row.started)}</p>
    <p>Request <code>${e(row.id)}</code><br>Processor ${e(row.endpoint)}<br>Delivery ID <code>${e(row.deliveryId)}</code></p>
    ${row.available && row.deliveryId ? `<p>Ask the processor to check this delivery ID across all attempts.
      If the answer is unclear or processing is pending, leave this open. Recording an answer sends nothing.</p>
    <form action="/app/leads/reconcile" method="post" class="actions">
      ${hidden('releaseId',releaseId)}${hidden('id',row.id)}${hidden('attempt',row.attempt)}${hidden('latest',row.latest)}
      <label>Processor confirmation<select name="outcome" required>
        <option value="">Choose a confirmed outcome</option>
        <option value="received">Received</option>
        <option value="not_received">Never received · allow an authorised retry</option>
      </select></label><button>Record confirmation</button>
    </form>` : '<p>The original receiver is unavailable. Keep delivery on hold.</p>'}`
}

export function leadView({ publication, results, more }: Awaited<ReturnType<typeof inbox>>, brand: string, page: number) {
  const link = '/app/leads?release=' + encodeURIComponent(publication.id)
  return `${head('Requests · '+brand)}${nav(brand,true,'Requests',publication.revision)}
    <main id="main"><header><div><a href="/app?revision=${e(publication.revision)}">Back to revision</a> · <a href="${e(link)}">All requests for this release</a> · <a href="/app/requests">All releases</a><h1>Requests</h1><p>${e(new URL(publication.url).pathname)} · release ${e(publication.id.slice(0,8))}</p></div></header>
    <article class="stack"><p>Contact details expire after 30 days or sooner if the destination requires it. Erasure clears the contact details and keeps the anonymous count.</p>
    ${results.map(row=>`<section class="spread item"><div style="min-width:0;overflow-wrap:anywhere">
      <b>${e(row.email)}</b><p>${e(row.capturedAt.replace('T',' ').slice(0,16))} UTC · Marketing ${row.marketing?'allowed':'off'}</p>
      ${delivery(row,publication.id)}</div>
      ${action('leads/erase','Erase contact',{ releaseId:publication.id,id:row.id },true)}</section>`).join('') || '<p>No current contact details for this release.</p>'}
    <p class="actions">${page>1?`<a href="${e(link)}&amp;page=${page-1}">Previous</a>`:''}
    ${more?`<a href="${e(link)}&amp;page=${page+1}">Next</a>`:''}</p>
    </article></main></body></html>`
}
