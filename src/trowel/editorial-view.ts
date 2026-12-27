import { withRevision } from './links.ts'
import { draftPath, type draftPage } from './editorial.ts'
import { head,nav } from './shell.ts'
import { e } from './fields.ts'
import { briefPrefix } from './drafts/copy.ts'
import { reviewBadge } from './drafts/editor.ts'

const time = (date:string) => e(date.slice(0,16).replace('T',' ')) + ' UTC'

export function editorialView({selected,recover,entries,more,before}:Awaited<ReturnType<typeof draftPage>>, brand:string, revision:string|null,owner:boolean) {
  const back = (path:string)=>e(withRevision(path,revision))
  const link = (id:string)=>back(draftPath(id))
  const page = '/app/drafts'
  const structured=selected?.id.startsWith(briefPrefix)
  const cursor = before ? '&amp;before='+e(encodeURIComponent(before)) : ''
  return `${head('Editorial drafts · '+brand,`    .drafts{display:grid;grid-template-columns:minmax(0,2.3fr) minmax(0,1fr);gap:32px;align-items:start}
    .drafts h2{font-size:clamp(28px,4vw,42px)}
    .copy{white-space:pre-wrap;line-height:1.7}
    .drafts aside{gap:0}
    .drafts aside a{display:grid;gap:4px;text-decoration:none;padding-inline:10px}
    .drafts aside a:hover b{text-decoration:underline}
    [aria-current=page]{background:var(--mint)}
    @media(max-width:760px){.drafts{grid-template-columns:100%}}
    `)}${nav(brand,owner,'Editorial drafts',revision)}
    <main id="main" tabindex="-1"><header><div><a href="${back('/app')}">Back to pages</a><h1>Editorial drafts</h1>
      <p>Private copy · No page URL or canonical yet</p></div>
      <div class="actions"><a class="button" href="${back('/app?brief')}">Draft from a brief</a>
        <a class="button secondary" href="${back('/app?new')}">Start a separate sourced page</a></div></header>
    ${selected ? `<div class="drafts"><article class="stack"><b>Unverified copy</b><small>This draft has no observation or measurements. It cannot be published.</small>
      <h2>${e(selected.draft.title)}</h2>
      ${structured?`<div><a class="button" href="${link(selected.id)}">Open in the draft editor</a></div>`:''}
      ${recover?`<a class="button" href="${link(recover)}">Compare this edit with the saved fields</a>`:''}
      <small>${time(selected.createdAt)}${selected.actor.includes(' for ')?' · '+e(selected.actor):''}</small>
      <div class="actions">${selected.previous ? `<a href="${link(selected.previous)}">Previous version</a>` : ''}
        ${selected.next ? `<a href="${link(selected.next)}">Newer version</a>` : ''}</div>
      <p class="copy">${e(selected.draft.body)}</p>
      ${selected.draft.notes ? `<div class="goal"><h3>${structured?'Version name':'Editorial notes'}</h3><p class="copy">${e(selected.draft.notes)}</p></div>` : ''}
      <details><summary>Author and draft details</summary>
        <p>Saved by ${e(selected.actor)}</p><p>Draft ID <code>${e(selected.id)}</code></p>
      </details>
    </article><aside class="card stack"><h3>Saved drafts and versions</h3>
      ${entries.map(row=>`<a class="item" href="${link(row.id)}${cursor}" ${row.id===selected.id?'aria-current="page"':''}>
        <b>${e(row.title)} ${row.review?reviewBadge(row.review):''}</b>
        ${row.versionName?`<span>${e(row.versionName)}</span>`:''}<small>${time(row.createdAt)} · ${e(row.id.startsWith(briefPrefix)?row.id.slice(-8):row.id.slice(0,8))}</small></a>`).join('')}
      ${more ? `<a href="${back(page+'?before='+entries.at(-1)!.id)}">Older drafts</a>` : ''}
      ${before ? `<a href="${back(page)}">Most recent drafts</a>` : ''}
    </aside></div>` : `<p>No drafts yet. Start with an offer and its wording, then make a page for each audience. You can also review private copy saved by your agent here.</p>
      ${before ? `<a href="${back(page)}">Most recent drafts</a>` : ''}`}
    </main></body></html>`
}
