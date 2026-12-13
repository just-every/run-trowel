import type { Workspace } from './workspace.ts'
import { style } from './style.ts'

export const e = (value: unknown) => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const hidden = (name: string, value: unknown) => `<input type="hidden" name="${name}" value="${e(value)}">`
const input = (name: string, title: string, value?: unknown, type='text', required=true) =>
  `<label>${title}<input name="${name}" type="${type}" value="${e(value)}" ${required?'required':''} ${type==='number'?'min="0"':''}></label>`
const area = (name: string, title: string, value?: string) =>
  `<label>${title}<textarea required name="${name}">${e(value)}</textarea></label>`
const metrics = (items: Record<string,number|null>) => '<dl class="metrics">'+Object.entries(items).map(([name,value]) =>
  `<div><dt>${name}</dt><dd>${value == null ? '—' : value.toLocaleString('en-US')}</dd></div>`).join('')+'</dl>'
const date = (iso:string) => e(iso?.slice(0,16).replace('T',' '))+' UTC'
export function action(tool:string, label:string, args:Record<string,unknown>, secondary=false) {
  return `<form action="/app/${tool}" method="post">${Object.entries(args).map(([k,v])=>hidden(k,v)).join('')}
    <button class="${secondary?'secondary':''}">${label}</button></form>`
}

function editor(w:Workspace, origin:string, fresh:boolean) {
  const p = fresh ? null : w.page, b=p?.brief, c=p?.copy, o=p?.observation
  const searches = w.observations.filter(v => !v.siteRead)
  return `<form method="post" action="/app/draft">
    ${hidden('previous',p?.id)}
    <div class="grid">
      <section><p class="eyebrow">01 &nbsp; ${o?.siteRead?'Company page':'Search evidence'}</p>
        ${o?.siteRead ? `${hidden('observationId',o.id)}<h2>${e(o.query)}</h2><p>${e(o.source)}</p><p>${e(o.coverage)}</p>
        <small>Keep the original quotation and page address. A different source needs a new observation.</small>` : `
        ${searches.length ? `<label>Recorded search<select name="observationId"><option value="">Add a search</option>${searches.map(v=>`<option value="${e(v.id)}" ${v.id===o?.id?'selected':''}>${e(v.query)}</option>`).join('')}</select></label>` : ''}
        <details ${o?'':'open'}><summary>Source report</summary><div class="stack">
        ${input('query','Search query',o?.query,'text',false)}
        ${input('url','Observed page URL',o?.url,'url',false)}
        ${input('source','Report source',o?.source,'text',false)}
        ${input('start','From',o?.start,'date',false)}${input('end','Through',o?.end,'date',false)}
        ${input('impressions','Impressions',o?.impressions,'number',false)}
        ${input('clicks','Search clicks',o?.clicks,'number',false)}
        ${input('coverage','Coverage and limits',o?.coverage,'text',false)}</div></details>
        <small>Leave unavailable counts empty. Choose a recorded search to reuse it unchanged.</small>`}
      </section>
      <article><p class="eyebrow">02 &nbsp; Page revision</p>
        ${input('slug','Page address under /p/',p?.slug)}
        <small>${e(origin)}/p/…</small>
        <label>Visitor question<select name="framing"><option value="direct">${o?.siteRead?'Proposed question':'Search query as a question'}</option>
          <option value="looking" ${c?.heading.startsWith('Looking for ')?'selected':''}>Looking for …?</option>
          <option value="about" ${c?.heading.startsWith('What should I know about ')?'selected':''}>What should I know about …?</option></select></label>
        ${area('assertion','Answer · exact offer from your source',b?.fact.assertion)}
        ${input('factSource','First-party source URL',b?.fact.source,'url')}
        <small>The question becomes the title. The answer doubles as the search description.</small>
        <label>Discovery<select name="indexed"><option value="yes">Allow indexing</option><option value="no" ${c?.indexed===false?'selected':''}>Campaign only · noindex</option></select></label>
        ${area('rationale','Why change this page?',p?.rationale)}
      </article>
      <aside><p class="eyebrow">03 &nbsp; Customer action</p>
        ${input('audience','Audience',b?.audience)}${input('channel','Channel',b?.channel)}
        ${input('goal','Goal',b?.goal)}
        ${input('href','HTTPS destination or “lead” for a form',b?.href ?? 'lead')}
        <small>Forms ask for an email and consent. The button says “Send request” for forms or “Learn more” for links.</small>
        <button>Save and preview</button><small>Saving keeps the public page unchanged.</small>
      </aside>
    </div></form>`
}

function detail(w:Workspace, owner:boolean) {
  const p=w.page!, o=p.observation, current=w.current, live=current?.release, t=w.totals
  const selected=current!==null && live?.revision===p.id && current.action!=='unpublish'
  const operation = crypto.randomUUID()
  return `<div class="grid">
    <section><p class="eyebrow">${o.siteRead?'Company page':'Search evidence'}</p><h2>${e(o.query)}</h2>
      <p>${e(o.source)}<br><small>${e(o.start)} – ${e(o.end)}</small></p>
      ${o.siteRead?'':metrics({'Impressions':o.impressions,'Search clicks':o.clicks})}
      <p class="sub">${e(o.coverage)}</p><a href="${e(o.url)}" rel="noreferrer">Observed page ↗</a>
      <h3>Reason for the change</h3><p>${e(p.rationale)}</p>
      <details><summary>Offer evidence</summary><p>${e(p.brief.fact.assertion)}</p><a href="${e(p.brief.fact.source)}" rel="noreferrer">Source ↗</a><p class="sub">${date(p.brief.fact.capturedAt)}</p></details>
    </section>
    <article><div class="spread"><span class="eyebrow">Page revision · ${e(p.id.slice(0,8))}</span>
      <a href="/app/preview/${e(p.id)}" target="_blank">Full preview ↗</a></div>
      <iframe sandbox title="Saved page preview" src="/app/preview/${e(p.id)}"></iframe>
      <div class="spread"><b>/p/${e(p.slug)}</b><small>${p.copy.indexed?'Indexable':'Noindex'}</small></div>
      <div class="actions"><a class="button secondary" href="/app?edit=${e(p.id)}">Edit a copy</a>
      ${owner ? selected ? action('verify','Check live revision',{releaseId:live.id}) :
        action('publish','Publish and check',{revisionId:p.id,expected:live?.id,operation}) : '<small>An owner publishes and checks the live page.</small>'}</div>
    </article>
    <aside><p class="eyebrow">Customer action</p><div class="goal"><p class="serif">${e(p.brief.goal)}</p>
      <p>${e(p.brief.cta)}<br><small>${e(p.brief.channel)} · ${e(p.brief.audience)}</small></p></div>
      ${!live ? '<p>Publish to start measuring this page.</p>' :
        `<div class="check" data-outcome="${e(current.outcome)}" data-leads="${e(t?.leads)}"><b>${current.action==='unpublish'?'Unpublished':selected?'Selected revision':'Another revision'} · ${e(current.outcome ?? 'unchecked')}</b>
        <p><a href="${e(live.url)}" rel="noreferrer">Live address ↗</a></p><small>Revision ${e(live.revision.slice(0,8))}</small></div>
        ${t ? metrics({'Page views':t.visits,'CTA clicks':t.clicks,'Form receipts':t.leads,'Confirmed goals':t.goals}):''}
        <small>First-party counts for the current release. Privacy preferences can limit coverage. Clicks alone do not confirm completion.</small>
        ${current.due_at?`<p>Next comparison<br>${date(current.due_at)}</p>`:''}`}
    </aside></div>
    <section class="history"><h2>Release history</h2>${w.history.map(({release:r,action:kind,outcome})=>
      `<div class="spread item"><div><b>${date(r.publishedAt)} · ${e(kind)}</b><p>${e(r.id)} · ${e(outcome ?? 'unchecked')}</p>
      <details><summary>Artifact and actor</summary><code>${e(r.digest)}</code><p>${e(r.actor)}</p></details></div>
      <div class="actions"><a href="/app?revision=${e(r.revision)}">View revision</a>
      ${owner && kind!=='unpublish' ? `<a href="/app/leads?release=${e(r.id)}">Requests</a>` : ''}
      ${owner && live ? r.id===live.id ? (kind==='unpublish'?'':action('unpublish','Unpublish',{expected:r.id,operation},true)) :
        r.verifiedAt && kind!=='unpublish'?action('rollback','Restore and check',{releaseId:r.id,expected:live.id,operation},true):'' : ''}</div></div>`).join('')||'<p class="item">No releases yet.</p>'}</section>`
}
export function view(w:Workspace, origin:string, brand:string, mode:string, owner=true, message='') {
  const edit=!w.page || mode==='new' || mode==='edit'
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${e(brand)} · Search and landing pages</title><style>${style}</style></head>
    <body><nav><a class="logo" href="/app"><img width="32" height="32" src="/brand/mark.svg" alt="">${e(brand)}</a>
    <span>Search and landing pages</span><a class="end" href="/app/drafts">Editorial drafts</a><a href="/agents">Agent access</a><a class="button" href="/app?new">New page</a></nav>
    <main><header><div><p class="eyebrow">${edit?'Page editor':'Search and landing pages'}</p>
    <h1>${edit?(mode==='edit'?'Revise the answer':'Give the search a better answer.'):e(w.page?.copy.heading)}</h1></div>
    ${w.revisions.length?`<form class="actions" action="/app"><label>Revision<select name="revision">${w.revisions.map(r=>`<option value="${e(r.id)}" ${r.id===w.page?.id?'selected':''}>${e(r.slug)} · ${e(r.id.slice(0,8))}</option>`).join('')}</select></label><button class="secondary">Open</button></form>`:''}</header>
    ${message?`<p role="alert" class="note">${e(message)}</p>`:''}
    ${edit?editor(w,origin,mode==='new'):detail(w,owner)}</main></body></html>`
}
