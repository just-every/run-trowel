import { e, hidden } from '../fields.ts'
import { draftPath } from '../editorial.ts'
import { previewFrame } from '../editor.ts'
import { withRevision } from '../links.ts'
import { draftPreview } from '../pages/render.ts'
import { date } from '../shell.ts'
import { label, limit, mobile, offerFields, pageFields, positionNames, quoted, rendered, required, type Words } from './copy.ts'
import { oldWording, type Clash, type Editor, type Version } from './versions.ts'

const stamp = (v:Version) => `${date(v.createdAt)} · ${e(v.actor)} · ${e(v.id.slice(-8))}`
const versionName = (v:Version) => e(v.notes || v.copy.values.audience || v.copy.values.name)
const show = (key:string,value:string) => e((key==='position' || key===mobile('position')?positionNames[value]:value)
  || (key.startsWith('mobile')?'Use desktop':'Empty'))
const put = (key:string,value:string,title:string) =>
  `<button class="secondary" type="button" data-put="${key}" value="${e(value)}">${e(title)}</button>`

// Keep the whole quotation readable, marking the span between its common
// opening and closing words. A short price or condition can otherwise hide
// in two almost identical paragraphs.
function difference(key:string, before:string, after:string) {
  if (!before || !after || key==='position' || key===mobile('position')) return [show(key,before),show(key,after)]
  const split=(s:string):string[]=>s.match(/[\p{L}\p{M}\p{N}]+|\s+|./gu) ?? []
  const a=split(before), b=split(after)
  const limit=Math.min(a.length,b.length)
  let start=0,end=0
  while (start<limit && a[start]===b[start]) start++
  while (start+end<limit && a.at(-1-end)===b.at(-1-end)) end++
  const mark=(words:string[])=>{
    const last=words.length-end
    const changed=words.slice(start,last).join('')
    return e(words.slice(0,start).join(''))+(changed?`<mark>${e(changed)}</mark>`:'')+e(words.slice(last).join(''))
  }
  return [mark(a),mark(b)]
}

function control(key:string, words:Words, phone=false) {
  const name=phone?mobile(key):key
  const value=words[name]??''
  const attrs=`name="${name}" ${required(name)?'required':''}`
  const title=label(name)
  const optional=!phone && !required(name)?' · optional':''
  const field=key==='position'?`<select ${attrs}>
    ${phone?'<option value="">Use desktop</option>':''}
    ${Object.entries(positionNames).map(([choice,text])=>`<option value="${choice}" ${value===choice?'selected':''}>${text}</option>`).join('')}
  </select>`:['claim','terms','section'].includes(key)?
    `<textarea ${attrs} maxlength="${limit(key)}">${e(value)}</textarea>`:
    `<input ${attrs} maxlength="${limit(key)}" value="${e(value)}">`
  return `<div><label>${title}${optional}${field}</label>
    ${phone?`<div class="spread"><small data-inherits="${key}"></small>
      <button type="button" data-put="${name}" class="secondary" aria-label="Use desktop ${label(key).toLowerCase()}">Use desktop</button></div>`:''}</div>`
}

function copyFields(words:Words, phone:boolean, archived:boolean) {
  const item=(k:string)=>control(k,words,phone)
  return `<div class="stack" id="${phone?'phone':'desktop'}-copy" ${phone?'hidden':''}>
    <div class="spread"><h2>${phone?'Mobile':'Desktop'} copy</h2>
    <button type="button" class="secondary" data-switch>${archived?'View':'Edit'} ${phone?'desktop':'mobile'}</button></div>
    <p class="sub">${phone?'Empty fields follow desktop. Each override changes only the mobile layout.':'Mobile uses this copy unless you change a field there.'}</p>
    <fieldset class="stack" ${archived?'disabled':''}>
      ${item('heading')}${item('claim')}${item('terms')}${item('cta')}
      <h3>Supporting section</h3>${item('sectionTitle')}${item('section')}${item('position')}
    </fieldset>
  </div>`
}

type Link = (id:string,extra?:string)=>string

function changes(earlier:Version[], link:Link, archived:boolean) {
  const touched=new Set<string>()
  const rows=earlier.slice(0,-1).map((next,i)=>{
    const old=earlier[i+1], a=old.copy.values, b=next.copy.values
    const source=old.copy.kind==='page' && next.copy.kind==='page' && old.copy.offerId!==next.copy.offerId?
      `<p>Offer used · <a href="${link(old.copy.offerId)}">Previous</a> → <a href="${link(next.copy.offerId)}">Reviewed version</a></p>`:''
    const edits=Object.keys(b).filter(k=>a[k]!==b[k]).map(k=>{
      const restore=!archived && !touched.has(k)
      touched.add(k)
      const [before,after]=difference(k,a[k],b[k])
      return `<div class="item"><b>${label(k)}</b>
        <p class="words"><small>Before</small> ${before}</p>
        <p class="words"><small>After</small> ${after}</p>
        ${restore?put(k,a[k],'Restore previous '+label(k).toLowerCase()):''}</div>`
    }).join('')
    return `<details class="item" ${i===0?'open':''}><summary>${versionName(next)} · ${stamp(next)}</summary>
      ${source}${edits || (source?'':'<p>Copy unchanged.</p>')}
      ${next.previous && next.previous!==old.id?`<p><a href="${link(next.previous)}">Read intervening plain edit</a></p>`:''}
      <a href="${link(old.id)}">Open previous version</a></details>`
  }).join('')
  if (!rows) return ''
  return `<section class="card history"><h2>Version changes</h2>
    ${archived?'':'<p class="sub">Restore one field from its last change, then save a new version. The rest of your copy stays in place.</p>'}
    ${rows}</section>`
}

function compareField(key:string, earlier:Words|null, latest:Words, words:Words, archived:boolean) {
  const phone=mobile(key)
  const [old,now]=earlier?difference(key,earlier[key],latest[key]):['',show(key,latest[key])]
  return `<div><h3>${label(key)}</h3>
    ${earlier?`<p class="words"><small>Earlier</small> ${old}</p>`:''}
    <p class="words"><small>${earlier?'Latest':'Reference'}</small> ${now}</p>
    ${!quoted.some(q=>q===key)?'':`<div class="local" data-latest="${e(latest[key])}" data-earlier="${e(earlier?.[key])}">
      <p class="words"><small>Desktop</small> <span data-local="${key}">${show(key,words[key])}</span></p>
      <p class="words"><small>Mobile</small> <span data-local="${phone}">${show(phone,words[phone])}</span></p>
      ${archived?'':`<div class="actions">${put(key,latest[key],'Use latest '+label(key).toLowerCase()+' on desktop')}
        <button type="button" class="secondary" data-focus="${phone}">Edit mobile ${label(key).toLowerCase()}</button></div>`}
    </div>`}
  </div>`
}

function reference(editor:Editor, link:Link, archived:boolean) {
  const {source,current,comparison,words}=editor
  if (!source || !current || !comparison) return ''
  if (current.pending) return `<section class="review" id="offer-review">
    <h2>Shared offer has a plain edit</h2>
    <p><a href="${link(current.id)}">Compare and save the shared offer</a> before reviewing either layout.
    ${archived?'':'You can still save work in progress.'}</p></section>`
  const a=comparison.copy.values, b=current.copy.values
  const changed=comparison.id!==current.id
  const fields=offerFields.filter(k=>a[k]!==b[k])
  const remaining=oldWording(a,b,words)
  return `<section id="offer-review" class="stack ${changed?'review':'goal'}">
    <div><h2>${changed?source.id===current.id?'Earlier wording returned · check both layouts':'Offer changed · review both layouts':'Shared offer'}</h2>
      ${changed?'Earlier · ':''}<a href="${link(comparison.id)}">${e(a.name)} · ${e(a.reference)}</a>
      <small> ${stamp(comparison)}</small></div>
    ${changed?`<div>Latest · <a href="${link(current.id)}">${e(b.name)} · ${e(b.reference)}</a> <small>${stamp(current)}</small></div>
      ${fields.map(k=>compareField(k,a,b,words,archived)).join('')}
      ${fields.length?'':'<p>New version with the same reference and wording.</p>'}
      ${remaining.length?`<p>Earlier wording at last save · ${e(remaining.map(label).join(', '))}</p>`:''}
      <p class="sub">Check the whole page, including paraphrases. Changing desktop also changes inherited mobile text. Custom mobile fields stay yours.</p>
      ${archived?'':`<div class="stack">
        <label class="tick"><input type="checkbox" name="review" value="${e(current.id)}">
          I checked both layouts. Link this draft to the latest offer shown above.</label>
        <small>Leave unchecked to keep reviewing. Earlier quotations and changed amounts can still trigger a warning.</small>
        <a href="#draft-save">Name and save this version</a>
      </div>`}`:
      `<details><summary>Compare the reference text</summary>
        <div class="stack">${quoted.map(k=>compareField(k,null,b,words,archived)).join('')}</div></details>`}
  </section>`
}

function linked(editor:Editor, link:Link) {
  const {siblings,current,base}=editor
  if (!current) return ''
  return `<section class="audiences"><div class="spread"><h2>Drafts for ${e(current.copy.values.name)}</h2>
    <div class="actions">${editor.kind==='page'?`<a href="${link(current.id)}">Edit shared offer</a>`:''}
      ${!current.pending && base && base.id===editor.head?.id?`<a class="button secondary" href="${link(current.id,'&audience')}">Create audience draft</a>`:''}</div></div>
    <div class="actions">${siblings.slice(0,20).map(s=>`<a href="${link(s.id)}" ${s.id===base?.id?'aria-current="page"':''}>
      ${e(s.audience)} ${s.pending?'<span class="pill amber">Compare plain edit</span>':
        current.pending || s.offerId!==current.id || s.reviewFrom?'<span class="pill amber">Review offer</span>':
        '<span class="pill">Latest offer</span>'}</a>`).join('')}
      ${siblings.length>20?'<small>Showing the 20 most recent. See Editorial drafts for older pages.</small>':''}</div>
    </section>`
}

export function briefEditor(editor:Editor,params:URLSearchParams) {
  const {kind,base,head,current,source,earlier,words}=editor
  const page=kind==='page'
  const archived=!!base && base.id!==head?.id
  const pending=archived?null:head?.pending
  const review=page && (!!current?.pending || editor.comparison?.id!==current?.id)
  const revision=params.get('revision')
  const phone=params.get('size')==='mobile'
  const link:Link=(id,extra='')=>e(withRevision(draftPath(id)+extra+(phone?'&size=mobile':''),revision))
  const list=e(withRevision('/app/drafts',revision))
  const title=page?words.audience||'New audience draft':words.name||'Draft from a brief'
  const preview=page?words:{...words,heading:words.name}
  return `<div class="brief">
    <header><div><a href="${list}">Editorial drafts</a><h1>${e(title)}</h1>
      <p>Private ${page?'draft':'offer'} · Unverified copy · No live button or public page</p></div>
      ${base?`<div class="stack"><small>${versionName(base)} · ${stamp(base)}</small>
        <div class="actions">${base.previous?`<a href="${link(base.previous)}">Previous version</a> <a href="#changes">Version changes</a>`:''}
          ${archived?`<a class="button" href="${link(head!.id)}">Open latest version</a>`:''}</div></div>`:''}</header>
    ${archived?'<p class="review">Earlier version · Open the latest version to edit.</p>':
      params.has('unchanged')?`<p role="status" class="goal">Copy unchanged. No new version was saved.${review?' The offer still needs review.':''}</p>`:
      params.has('saved')?`<p role="status" class="goal">Version saved. ${review?'This draft still needs review against the latest offer.':page?'Other drafts are unchanged.':'Create a draft for each audience. Existing drafts keep their wording.'}</p>`:''}
    ${linked(editor,link)}
    <form class="editor" method="post" action="/app/draft">
      ${hidden('editorial',kind)}${hidden('previous',base?.id)}${hidden('revision',revision)}
      ${hidden('size',phone?'mobile':'desktop')}${page?hidden('offerId',source!.id):''}
      <div class="stack">
        <div class="card stack">
          ${pending?`<section class="review stack">
            <h2>Compare the latest plain edit</h2>
            <a href="${link(pending.id)}">${e(pending.draft.title)} · ${date(pending.createdAt)} · ${e(pending.actor)}</a>
            <p class="words">${e(pending.draft.body)}</p>
            ${pending.draft.notes?`<p class="words">Notes · ${e(pending.draft.notes)}</p>`:''}
            <p>The fields and preview show the last structured version. Enter the changes you want to keep.
            Saving adds a version after the plain edit and keeps its text in history.</p>
          </section>`:''}
          ${page?reference(editor,link,archived):`<div><h2>Shared offer</h2>
            <p>Paste the exact wording from your brief. Save it once, then make a draft for each audience. Later changes leave their copy for review.</p></div>`}
          <fieldset class="stack" ${archived?'disabled':''}>
          ${page?control('audience',words):`${control('name',words)}${control('reference',words)}
            <p class="sub">Name the inline source, such as a kit card. Its text, author and save time stay with this version.</p>
            ${quoted.map(k=>control(k,words)).join('')}`}
          </fieldset>
          ${page?copyFields(words,false,archived)+copyFields(words,true,archived):''}
          ${archived?'':`<div class="stack save">
            <label>Version name · optional<input id="draft-save" name="note" maxlength="160"></label>
            ${pending?`<label class="tick"><input required type="checkbox" name="recover" value="${e(pending.id)}">
              I compared the plain edit with ${page?'both layouts':'the offer fields'} and checked the wording to keep.</label>`:''}
            ${review && !current?.pending?'<a href="#offer-review" id="review-link">Review the offer before linking this draft</a>':''}
            <div class="actions"><button type="submit">${page?'Save draft':'Save offer'}</button>
            <a href="#draft-preview">See preview</a></div></div>`}
        </div>
        <div id="changes">${changes(earlier,link,archived)}</div>
      </div>
      <aside class="card stack recap" id="draft-preview">
        ${previewFrame(draftPreview(preview,rendered(preview,true)),{phone,draft:true})}
        ${!base && !page?'<p id="empty-offer">Enter your offer to see its wording and button here.</p>':''}
        <small>${page?'Your button is a placeholder.':'The offer name stands in for the page heading. Each audience gets its own copy.'}</small>
        <div role="status" id="draft-status"></div>
      </aside>
    </form></div>`
}

export function reconcileDraft({base,head,mine,note}:Clash, data:Words) {
  const latest=head.copy.values, original=base.copy.values
  const kept:string[]=[], saved:string[]=[]
  let collisions=0
  const fields=(base.copy.kind==='offer'?offerFields:pageFields).map(k=>{
    if (mine[k]!==original[k] && latest[k]!==original[k] && mine[k]!==latest[k]) {
      collisions++
      return `<fieldset class="item stack"><legend><b>${label(k)}</b></legend>
        <p class="words">Before · ${show(k,original[k])}</p>
        <label class="tick"><input type="radio" name="${k}" value="${e(mine[k])}" required><span class="words">Your edit · ${show(k,mine[k])}</span></label>
        <label class="tick"><input type="radio" name="${k}" value="${e(latest[k])}" required><span class="words">Saved edit · ${show(k,latest[k])}</span></label></fieldset>`
    }
    if (mine[k]!==original[k]) kept.push(`<p class="words">${label(k)} · ${show(k,mine[k])}</p>`)
    else if (latest[k]!==original[k]) saved.push(`<p class="words">${label(k)} · ${show(k,latest[k])}</p>`)
    return hidden(k,mine[k]===original[k]?latest[k]:mine[k])
  }).join('')
  return `<main id="main" tabindex="-1" class="brief conflict"><header><h1>Another version was saved</h1></header>
    <form method="post" action="/app/draft" class="stack card">
      ${hidden('editorial',base.copy.kind)}${hidden('previous',head.id)}${hidden('note',note)}
      ${hidden('revision',data.revision)}${hidden('size',data.size)}
      <p>${e(latest.audience || latest.name)} · ${head.notes?versionName(head)+' · ':''}${stamp(head)}</p>
      <p>Your work is here, still unsaved. ${collisions?'Choose what to keep for each field you both changed.':'The edits fit together. Check the combined changes before saving.'}</p>
      ${kept.length?`<div><h2>Your edits to keep</h2>${kept.join('')}</div>`:''}
      ${saved.length?`<div><h2>Saved edits to keep</h2>${saved.join('')}</div>`:''}
      ${fields}
      ${data.review?'<p>Check both layouts again after combining. This save keeps the reference of the latest saved draft.</p>':''}
      <div class="actions"><button>Save combined version</button>
        <a href="${e(withRevision(draftPath(head.id)+'&size='+encodeURIComponent(data.size),data.revision))}">Discard my edits and open latest</a></div>
    </form></main>`
}
