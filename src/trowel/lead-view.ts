import { action,head,nav } from './shell.ts'
import { e } from './fields.ts'

import type { inbox } from './leads/inbox.ts'

export function leadView({ publication, results, more }: Awaited<ReturnType<typeof inbox>>, brand: string, page: number) {
  const link = '/app/leads?release=' + encodeURIComponent(publication.id)
  return `${head('Requests · '+brand)}${nav(brand,true,'Requests',publication.revision)}
    <main id="main"><header><div><a href="/app?revision=${e(publication.revision)}">Back to revision</a> · <a href="/app/requests">All releases</a><h1>Requests</h1><p>${e(new URL(publication.url).pathname)} · release ${e(publication.id.slice(0,8))}</p></div></header>
    <article class="stack"><p>Contact details expire after 30 days or sooner if the destination requires it. Erasure clears the contact details and keeps the anonymous count.</p>
    ${results.map(row=>`<section class="spread item"><div style="min-width:0;overflow-wrap:anywhere">
      <b>${e(row.email)}</b><p>${e(row.capturedAt.replace('T',' ').slice(0,16))} UTC · Marketing ${row.marketing?'allowed':'off'}</p>
      ${row.delivery?`<small>Delivery ${e(row.delivery)}</small>`:''}</div>
      ${action('leads/erase','Erase contact',{ releaseId:publication.id,id:row.id },true)}</section>`).join('') || '<p>No current contact details for this release.</p>'}
    <p class="actions">${page>1?`<a href="${e(link)}&amp;page=${page-1}">Previous</a>`:''}
    ${more?`<a href="${e(link)}&amp;page=${page+1}">Next</a>`:''}</p>
    </article></main></body></html>`
}
