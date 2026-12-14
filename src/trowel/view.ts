import { review, date, revisionScript } from './review.ts'
import { reviewStyle } from './review-style.ts'
import { fitProof } from './proof.ts'
import { e, hidden } from './fields.ts'
import { editor } from './editor.ts'
import { editorScript } from './editor-script.ts'
import { editorStyle } from './editor-style.ts'
import { skip, arrow, withRevision } from './links.ts'
import type { Workspace } from './workspace.ts'
import { style, workStyle } from './style.ts'

const metrics = (items: Record<string,number|null>) => '<dl class="metrics">'+Object.entries(items).map(([name,value]) =>
  `<div><dt>${name}</dt><dd>${value == null ? '—' : value.toLocaleString('en-US')}</dd></div>`).join('')+'</dl>'
export function action(tool:string, label:string, args:Record<string,unknown>, secondary=false) {
  return `<form action="/app/${tool}" method="post">${Object.entries(args).map(([k,v])=>hidden(k,v)).join('')}
    <button class="${secondary?'secondary':''}">${label}</button></form>`
}

function releases(w:Workspace, owner:boolean) {
  const p=w.page!, current=w.current, live=current?.release, t=w.totals
  const selected=current!==null && live?.revision===p.id && current.action!=='unpublish'
  const operation = crypto.randomUUID()
  return `<div class="actions">
      ${owner ? selected ? action('verify','Check live revision',{releaseId:live.id}) :
        action('publish','Publish and check',{revisionId:p.id,expected:live?.id,operation}) : '<small>An owner publishes and checks the live page.</small>'}</div>
    ${!live ? '' :
        `<div class="check" data-outcome="${e(current.outcome)}" data-leads="${e(t?.leads)}"><b>${current.action==='unpublish'?'Unpublished':selected?'Selected revision':'Another revision'} · ${e(current.outcome ?? 'unchecked')}</b>
        <p><a href="${e(live.url)}" rel="noreferrer">Live address ${arrow}</a></p><small>Revision ${e(live.revision.slice(0,8))}</small></div>
        ${t ? metrics({'Page views':t.visits,'CTA clicks':t.clicks,'Form receipts':t.leads,'Confirmed goals':t.goals}):''}
        <small>First-party counts for the current release. Privacy preferences can limit coverage. Clicks alone do not confirm completion.</small>
        ${current.due_at?`<p>Next comparison<br>${date(current.due_at)}</p>`:''}`}

    <section class="history"><h2>Release history</h2>${w.history.map(({release:r,action:kind,outcome})=>
      `<div class="spread item"><div><b>${date(r.publishedAt)} · ${e(kind)}</b><p>${e(r.id)} · ${e(outcome ?? 'unchecked')}</p>
      <details><summary>Artifact and actor</summary><code>${e(r.digest)}</code><p>${e(r.actor)}</p></details></div>
      <div class="actions"><a href="/app?revision=${e(r.revision)}">View revision</a>
      ${owner && kind!=='unpublish' ? `<a href="/app/leads?release=${e(r.id)}">Requests</a>` : ''}
      ${owner && live ? r.id===live.id ? (kind==='unpublish'?'':action('unpublish','Unpublish',{expected:r.id,operation},true)) :
        r.verifiedAt && kind!=='unpublish'?action('rollback','Restore and check',{releaseId:r.id,expected:live.id,operation},true):'' : ''}</div></div>`).join('')||'<p class="item">No releases yet.</p>'}</section>`
}
export function view(w:Workspace, origin:string, brand:string, mode:string, owner:boolean, nonce:string) {
  const back = (path:string)=>e(withRevision(path,w.page?.id))
  const edit=!w.page || mode==='new' || mode==='edit'
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${e(brand)} · Search and landing pages</title><style>${style}${workStyle}${edit?editorStyle:reviewStyle}</style></head>
    <body>${skip}<nav><a class="logo" href="${back('/app')}"><img width="32" height="32" src="/brand/mark.svg" alt="">${e(brand)}</a>
    <a class="end" href="${back('/app/drafts')}">Editorial drafts</a><a href="${back('/agents')}">Agent access</a></nav>
    <main id="main" tabindex="-1">${edit?editor(w,origin,mode==='new'):review(w,origin)+releases(w,owner)}</main>
    <script nonce="${nonce}">${edit?editorScript:revisionScript+fitProof}</script></body></html>`
}
