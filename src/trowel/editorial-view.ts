import { skip, withRevision } from './links.ts'
import { draftPath, type draftPage } from './editorial.ts'
import { style, workStyle } from './style.ts'
import { e } from './fields.ts'

const time = (date:string) => e(date.slice(0,16).replace('T',' ')) + ' UTC'

export function editorialView({selected,entries,more,before}:Awaited<ReturnType<typeof draftPage>>, brand:string, revision?:string|null) {
  const back = (path:string)=>e(withRevision(path,revision))
  const link = (id:string)=>back(draftPath(id))
  const page = '/app/drafts'
  const cursor = before ? '&amp;before='+e(encodeURIComponent(before)) : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Editorial drafts · ${e(brand)}</title><style>${style}${workStyle}
    .drafts{display:grid;grid-template-columns:minmax(0,2.3fr) minmax(0,1fr);gap:32px;align-items:start}
    .drafts h2{font-size:clamp(28px,4vw,42px)}
    .copy{white-space:pre-wrap;line-height:1.7}
    .drafts aside{gap:0}
    .drafts aside a{display:grid;gap:4px;text-decoration:none;padding-inline:10px}
    .drafts aside a:hover b{text-decoration:underline}
    [aria-current=page]{background:var(--mint)}
    @media(max-width:760px){.drafts{grid-template-columns:100%}}
    </style></head>
    <body>${skip}<nav><a class="logo" href="${back('/app')}"><img width="32" height="32" src="/brand/mark.svg" alt="">${e(brand)}</a>
    <a class="end" href="${back('/app')}">Back to pages</a></nav>
    <main id="main" tabindex="-1"><header><div><h1>Editorial drafts</h1>
      <p>Private copy · No page URL or canonical yet</p></div>
      <a class="button secondary" href="${back('/app?new')}">Start a separate sourced page</a></header>
    ${selected ? `<div class="drafts"><article>
      <h2>${e(selected.draft.title)}</h2>
      <small>${time(selected.createdAt)}${selected.actor.includes(' for ')?' · '+e(selected.actor):''}</small>
      <div class="actions">${selected.previous ? `<a href="${link(selected.previous)}">Previous version</a>` : ''}
        ${selected.next ? `<a href="${link(selected.next)}">Newer version</a>` : ''}</div>
      <p class="copy">${e(selected.draft.body)}</p>
      ${selected.draft.notes ? `<div class="goal"><h3>Editorial notes</h3><p class="copy">${e(selected.draft.notes)}</p></div>` : ''}
      <details><summary>Author and draft details</summary>
        <p>Saved by ${e(selected.actor)}</p><p>Draft ID <code>${e(selected.id)}</code></p>
      </details>
    </article><aside><h3>Saved drafts and versions</h3>
      ${entries.map(row=>`<a class="item" href="${link(row.id)}${cursor}" ${row.id===selected.id?'aria-current="page"':''}>
        <b>${e(row.title)}</b><small>${time(row.createdAt)} · ${e(row.id.slice(0,8))}</small></a>`).join('')}
      ${more ? `<a href="${back(page+'?before='+entries.at(-1)!.id)}">Older drafts</a>` : ''}
      ${before ? `<a href="${back(page)}">Most recent drafts</a>` : ''}
    </aside></div>` : `<p>No drafts here. Only your paired agent can save private copy here before you have a source or a search report.</p>
      ${before ? `<a href="${back(page)}">Most recent drafts</a>` : ''}`}
    </main></body></html>`
}
