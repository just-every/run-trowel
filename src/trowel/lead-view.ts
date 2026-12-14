import { action } from './view.ts'
import { e } from './fields.ts'
import { style } from './style.ts'
import type { inbox } from './leads/inbox.ts'

export function leadView({ publication, results, more }: Awaited<ReturnType<typeof inbox>>, brand: string, page: number) {
  const link = '/app/leads?release=' + encodeURIComponent(publication.id)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${e(brand)} · Requests</title><style>${style}</style></head>
    <body><nav><a class="logo" href="/app"><img width="32" height="32" src="/brand/mark.svg" alt="">${e(brand)}</a>
    <a class="end" href="/app?revision=${e(publication.revision)}">Back to revision</a></nav>
    <main><header><div><h1>Requests</h1><p>${e(new URL(publication.url).pathname)} · release ${e(publication.id.slice(0,8))}</p></div></header>
    <p>Contact details expire after 30 days or sooner if the destination requires it. Erasure clears the contact details and keeps the anonymous count.</p>
    ${results.map(row=>`<section class="spread item"><div style="min-width:0;overflow-wrap:anywhere">
      <b>${e(row.email)}</b><p>${e(row.capturedAt.replace('T',' ').slice(0,16))} UTC · Marketing ${row.marketing?'allowed':'off'}</p>
      ${row.delivery?`<small>Delivery ${e(row.delivery)}</small>`:''}</div>
      ${action('leads/erase','Erase contact',{ releaseId:publication.id,id:row.id },true)}</section>`).join('') || '<p>No current contact details for this release.</p>'}
    <p class="actions">${page>1?`<a href="${e(link)}&amp;page=${page-1}">Previous</a>`:''}
    ${more?`<a href="${e(link)}&amp;page=${page+1}">Next</a>`:''}</p>
    </main></body></html>`
}
