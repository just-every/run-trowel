import { e } from './fields.ts'
import { arrow, withRevision } from './links.ts'
import { report } from './search-view.ts'
import type { Workspace } from './workspace.ts'

export const date = (iso:string) => e(new Date(iso).toISOString().slice(0,16).replace('T',' '))+' UTC'

function comparison(intended:string, target:string|null|undefined, indexed:boolean) {
  const match=target===intended
  return `<div class="comparison">
    <dl>
      <dt>Intended URL</dt><dd>${e(intended)}</dd>
      <dt>Saved canonical</dt><dd>${target===undefined?'Unable to verify the saved canonical':
        target===null?'No canonical set':e(target)}</dd>
    </dl>
    <div class="status">
      ${target?`<b class="${match?'match':''}">${match?'Matches intended URL':'Differs from intended URL'}</b>`:''}
      <span>${indexed?'Indexable':'Noindex'}</span>
    </div>
  </div>`
}

const source = (url:string)=>`<a rel="noreferrer" href="${e(url)}"><span>${e(url)}</span>${arrow}</a>`

export const revisionScript = `
const revision=document.querySelector('select[name=revision]')
const pending=document.querySelector('#pending')
function showChoice() {
  const choice=revision.selectedOptions[0]
  pending.textContent=choice.defaultSelected?'':'Pending · '+choice.text
}
revision.addEventListener('change',showChoice)
window.addEventListener('pageshow',showChoice)
`

export function review(w:Workspace, origin:string) {
  const p=w.page!, o=p.observation, b=p.brief
  const release=w.current?.release
  const live=release && w.current?.action!=='unpublish'
  const preview='/app/preview/'+encodeURIComponent(p.id)
  return `<div class="review">
    <div class="toolbar">
      <a class="button" href="${e(withRevision('/app?new',p.id))}">New page</a>
      <form action="/app">
        <label><span>Revision</span><select name="revision" aria-describedby="pending">
          <button type="button"><selectedcontent></selectedcontent></button>
          ${w.revisions.map(r=>`<option value="${e(r.id)}" ${r.id===p.id?'selected':''}>
            <span>${r.company?'Company':'Search'} · ${e(r.id.slice(0,8))}<span> · ${e(r.title)}</span></span>
          </option>`).join('')}
        </select></label>
        <button class="secondary">Open</button>
      </form>
      <output id="pending"></output>
      <div class="identity"><b>${o.siteRead?'Company':'Search'} · ${e(p.id.slice(0,8))}</b>
        <span>Private preview</span>
        ${live?release.revision===p.id?'Live revision':'Another revision live':w.history.length?'Unpublished':'No releases yet'}
      </div>
      <div class="actions"><a href="${preview}" target="_blank" rel="noopener">Full preview · new tab ${arrow}</a>
        <a class="button secondary" href="/app?edit=${e(p.id)}">Edit a copy</a></div>
    </div>
    ${comparison(origin+'/p/'+p.slug,w.canonical,p.copy.indexed)}
    <iframe sandbox title="Saved page preview" src="${preview}"></iframe>
    <div id="layout" hidden>${e(w.html)}</div>
    <details class="evidence"><summary>Offer evidence</summary>
      <dl>
        <dt>Observed page</dt><dd>${source(o.url)}</dd>
        <dt>Quotation source</dt><dd>${source(b.fact.source)}</dd>
        <dt>Action destination</dt><dd>${b.href==='lead'?'Request form':e(b.href)}</dd>
        <dt>Visitor action</dt><dd>${e(b.cta)}</dd>
        <dt>Exact quotation</dt><dd>${e(b.fact.assertion)}<br><small>${date(b.fact.capturedAt)}</small></dd>
        ${o.siteRead?`<dt>Company page</dt><dd>${e(o.source)}<p>${e(o.coverage)}</p></dd>`:
          `<dt>Search evidence</dt><dd><b>${e(o.query)}</b><p>${e(o.url)}</p>${report(o)}</dd>`}
        <dt>Reason for the change</dt><dd>${e(p.rationale)}</dd>
        <dt>Audience</dt><dd>${e(b.audience)}</dd>
        <dt>Channel</dt><dd>${e(b.channel)}</dd>
        <dt>Goal</dt><dd>${e(b.goal)}</dd>
      </dl>
    </details>
  </div>`
}
