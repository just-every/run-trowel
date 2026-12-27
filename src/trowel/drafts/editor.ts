import { e, hidden } from '../fields.ts'
import { draftPath, type LayoutReview } from '../editorial.ts'
import { previewFrame } from '../editor.ts'
import { withRevision } from '../links.ts'
import { draftPreview } from '../pages/render.ts'
import { date } from '../shell.ts'
import { label, limit, mobile, offerFields, pageFields, positionNames, quoted, rendered, required, type Words } from './copy.ts'
import { oldWording, type Clash, type Editor, type Version } from './versions.ts'

export const stamp = (v:Pick<Version,'createdAt'|'actor'|'id'>) => `${date(v.createdAt)} · ${e(v.actor)} · ${e(v.id.slice(-8))}`
export const versionName = (v:Version) => e(v.notes || v.copy.values.audience || v.copy.values.name)
export const show = (key:string,value:string) => e((key==='position' || key===mobile('position')?positionNames[value]:value)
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

export function plainEdit(entry:NonNullable<Clash['compared']>, link:Link) {
  return `<a href="${link(entry.id)}" target="_blank" rel="noopener">${e(entry.draft.title)}</a>
    <small> (new tab) · ${stamp(entry)}</small>
    <p class="words">${e(entry.draft.body)}</p>
    ${entry.draft.notes?`<p class="words">Notes · ${e(entry.draft.notes)}</p>`:''}`
}

export const keepCopy=`<div class="stack">
  <p>Keep this tab open. Going Back, reloading or closing it can lose your unsaved work.</p>
  <details hidden id="keep-copy"><summary>Copy your work for later</summary>
    <label>Copy this text to a private note before leaving. You can enter it again by hand.
      <textarea readonly rows="8" autocomplete="off"></textarea></label>
    <button class="secondary" type="button">Select text</button>
  </details></div>`

function changes(earlier:Version[], link:Link, archived:boolean) {
  const touched=new Set<string>()
  const rows=earlier.slice(0,-1).map((next,i)=>{
    const old=earlier[i+1], a=old.copy.values, b=next.copy.values
    const source=old.copy.kind==='page' && next.copy.kind==='page' && old.copy.offerId!==next.copy.offerId?
      `<p>Offer used · <a href="${link(old.copy.offerId)}">Previous</a> → <a href="${link(next.copy.offerId)}">${next.copy.checked===true?'Reviewed version':'Linked version'}</a></p>`:''
    const check=next.copy.kind==='page' && next.copy.checked===true?
      `<p>Both layouts checked against <a href="${link(next.copy.offerId)}">this offer</a>.</p>`:''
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
      ${source}${check}${edits || (source || check?'':'<p>Copy unchanged.</p>')}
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

function lastReview({checked,words,base}:Editor, link:Link) {
  if (!base) return ''
  if (!checked || checked.copy.kind!=='page') return '<p>No layout check recorded for this copy.</p>'
  const changed=pageFields.filter(k=>words[k]!==checked.copy.values[k])
  return `<div><p>Both layouts last checked · <a href="${link(checked.id)}">${versionName(checked)}</a>
    against <a href="${link(checked.copy.offerId)}">this offer</a> <small>${stamp(checked)}</small></p>
    ${changed.length?`<p><b>Changed since that check</b> · ${changed.map(label).join(', ')}</p>`:''}</div>`
}

function reference(editor:Editor, link:Link, archived:boolean) {
  const {source,current,comparison,words,review,checked,base}=editor
  if (!source || !current || !comparison) return ''
  if (current.pending && !base) return `<section class="review stack" id="offer-review">
    <div><h2>Plain edit to the shared offer</h2>${plainEdit(current.pending,link)}</div>
    <div><h3>Offer you started with</h3>
      <a href="${link(source.id)}" target="_blank" rel="noopener">${e(source.copy.values.name)} · ${e(source.copy.values.reference)} (new tab)</a>
      <small>${stamp(source)}</small></div>
    ${quoted.map(k=>compareField(k,null,source.copy.values,words,true)).join('')}
  </section>`
  if (current.pending) return `<section class="review" id="offer-review">
    <h2>Shared offer has a plain edit</h2>
    <p><a href="${link(current.id)}">Compare and save the shared offer</a> before reviewing either layout.
    ${archived?'':'You can still save work in progress.'}</p></section>`
  const a=comparison.copy.values, b=current.copy.values
  const changed=comparison.id!==current.id
  const fields=offerFields.filter(k=>a[k]!==b[k])
  const compared=base?fields:offerFields.filter(k=>fields.includes(k) || quoted.some(q=>q===k))
  const remaining=oldWording(a,b,words)
  const heading=changed?source.id===current.id?'Earlier wording returned · check both layouts':'Offer changed · review both layouts':
    review?'Check both layouts against the shared offer':'Shared offer'
  const quotedFields=changed?'':quoted.map(k=>compareField(k,null,b,words,archived)).join('')
  const canCheck=!archived && (review || (base && !checked))
  const open=editor.unsaved?' target="_blank" rel="noopener"':''
  return `<section id="offer-review" class="stack ${review?'review':'goal'}">
    <div><h2>${heading}</h2>
      ${changed?'Earlier · ':''}<a href="${link(comparison.id)}"${open}>${e(a.name)} · ${e(a.reference)}</a>
      <small> ${stamp(comparison)}</small></div>
    ${changed?`<div>Latest · <a href="${link(current.id)}"${open}>${e(b.name)} · ${e(b.reference)}</a> <small>${stamp(current)}</small></div>`:''}
    ${lastReview(editor,link)}
    ${changed?`${fields.length?'':'<p>New version with the same reference and wording.</p>'}
      ${compared.map(k=>compareField(k,a,b,words,archived)).join('')}
      ${remaining.length?`<p>Earlier wording ${base?'at last save':'in your edit'} · ${e(remaining.map(label).join(', '))}</p>`:''}`:
      review?quotedFields:`<details><summary>Compare the reference text</summary><div class="stack">${quotedFields}</div></details>`}
    ${canCheck?`<div class="stack">
      <p class="sub">Read the whole page, including paraphrases and both buttons. Custom mobile fields stay yours.</p>
      <label class="tick"><input type="checkbox" name="review" value="${e(current.id)}">
        I checked both layouts against the offer shown above.</label>
      <small>${!base && changed?'Leave unchecked to save with the earlier offer link and keep reviewing.':'Leave unchecked to keep reviewing.'}
        Earlier quotations and changed amounts can still trigger a warning.</small>
      <a href="#draft-save">Name and save this version</a>
    </div>`:''}
  </section>`
}

export const reviewBadge = (review:LayoutReview) => review==='open'?'<span class="pill amber">Review offer</span>':
  review==='linked'?'<span class="pill amber">Latest offer · layouts unchecked</span>':
  '<span class="pill">Latest offer · layouts checked</span>'

function linked(editor:Editor, link:Link) {
  const {siblings,current,base}=editor
  if (!current) return ''
  return `<section class="audiences"><div class="spread"><h2>Drafts for ${e(current.copy.values.name)}</h2>
    <div class="actions">${editor.kind==='page'?`<a href="${link(current.id)}">Edit shared offer</a>`:''}
      ${!current.pending && base && base.id===editor.head?.id?`<a class="button secondary" href="${link(current.id,'&audience')}">Create audience draft</a>`:''}</div></div>
    <div class="actions">${siblings.slice(0,20).map(s=>`<a href="${link(s.id)}" ${s.id===base?.id?'aria-current="page"':''}>
      ${e(s.audience)} ${s.pending?'<span class="pill amber">Compare plain edit</span>':
        reviewBadge(current.pending || s.offerId!==current.id?'open':s.review)}</a>`).join('')}
      ${siblings.length>20?'<small>Showing the 20 most recent. See Editorial drafts for older pages.</small>':''}</div>
    </section>`
}

export function briefEditor(editor:Editor,params:URLSearchParams) {
  const {kind,base,head,current,source,earlier,words,unsaved}=editor
  const page=kind==='page'
  const archived=!!base && base.id!==head?.id
  const pending=base && !archived?head?.pending:null
  const blocked=unsaved && current?.pending
  const review=page && editor.review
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
    ${unsaved?`<section class="review stack" id="unsaved">
      <h2>Audience draft not saved</h2>
      ${blocked?`<p>The shared offer has a plain edit. Compare and save the offer first, then come back here.
        Checking again keeps your words here without saving the audience.</p>
        <div class="actions"><a href="${link(current.id)}" target="_blank" rel="noopener">Compare the shared offer in a new tab</a>
          <button type="submit" form="audience-draft">Check offer again</button></div>`:
        `<p>The shared offer changed. <a href="#offer-review">Compare your wording with the latest offer</a>,
        check Desktop and Mobile, then choose Save draft. Your fields still contain your edits.</p>`}
      ${keepCopy}
    </section>`:linked(editor,link)}
    <form class="editor" method="post" action="/app/draft" ${unsaved?'id="audience-draft" autocomplete="off"':''}>
      ${hidden('editorial',kind)}${hidden('previous',base?.id)}${hidden('revision',revision)}
      ${hidden('size',phone?'mobile':'desktop')}${page?hidden('offerId',source!.id):''}
      ${blocked?hidden('compareOffer','1'):''}
      <div class="stack">
        <div class="card stack">
          ${pending?`<section class="review stack">
            <h2>Compare the latest plain edit</h2>
            <div>${plainEdit(pending,link)}</div>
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
            <label>Version name · optional<input id="draft-save" name="note" maxlength="160" value="${e(unsaved?.note)}"></label>
            ${pending?`<label class="tick"><input required type="checkbox" name="recover" value="${e(pending.id)}">
              I compared the plain edit with ${page?'both layouts':'the offer fields'} and checked the wording to keep.</label>`:''}
            ${review && !current?.pending?'<a href="#offer-review" id="review-link">Check both layouts against the offer</a>':''}
            <div class="actions">${blocked?'<a href="#unsaved">Resolve the shared offer first</a>':
              `<button type="submit" ${page && !base?`name="finish" value="${e(current!.id)}"`:''}>${page?'Save draft':'Save offer'}</button>`}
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
