import { responsivePreview } from '../editor-script.ts'
import { label, mobile, offerFields, pageFields, positionNames, sections } from './copy.ts'

// Comparisons arrive with unsaved text, before the first keystroke.
// Only the editor decides whether to take a copy out of the open tab.
export const comparisonScript = String.raw`
const form=document.querySelector('.brief form')
const fields=form.elements
const page=fields.editorial.value==='page'
const keep=document.querySelector('#keep-copy')
let changed=!!keep
if (keep) {
  const text=keep.querySelector('textarea')
  const names=page?${JSON.stringify(pageFields)}:${JSON.stringify(offerFields)}
  const labels=${JSON.stringify(Object.fromEntries([...pageFields,...offerFields].map(k=>[k,label(k)])))}
  const positions=${JSON.stringify(positionNames)}
  const collect=()=>{
    if (!keep.open) return
    const lines=names.map(name=>{
      const inputs=form.querySelectorAll('[name="'+name+'"]')
      const chosen=inputs.length===1?inputs[0]:[...inputs].find(input=>input.checked)
      const heading=labels[name]+' · '
      if (!chosen) return heading+'Undecided\n'+[...inputs].map(input=>input.labels[0].textContent).join('\n')
      const value=['position','mobilePosition'].includes(name)?positions[chosen.value]:chosen.value
      return heading+(value || (name.startsWith('mobile')?'Use desktop':'Empty'))
    })
    lines.push('Version name · '+fields.note.value)
    text.value=lines.join('\n\n')
  }
  keep.hidden=false
  keep.addEventListener('toggle',()=>{ if (keep.open) collect(); else text.value='' })
  form.addEventListener('input',collect)
  keep.querySelector('button').onclick=()=>{ collect(); text.focus(); text.select() }
}
form.addEventListener('input',()=>changed=true)
window.addEventListener('beforeunload',event=>{
  if (changed) { event.preventDefault(); event.returnValue=true }
})
form.addEventListener('submit',()=>changed=false)
window.addEventListener('pageshow',()=>{ if (keep) changed=true })
`

export const briefScript = comparisonScript + String.raw`
const one=selector=>form.querySelector(selector)
const phoneFields=${JSON.stringify(Object.fromEntries(sections.map(k=>[k,mobile(k)])))}
const value=key=>fields.namedItem(key)?.value.trim() || ''
const copy=(key,phone)=>(phone && value(phoneFields[key])) || value(!page && key==='heading'?'name':key)
${responsivePreview}
function paintPage(doc) {
  // A resize can see <main> before the two layouts have finished
  // parsing. The frame's load event paints both with the latest fields.
  if (doc.readyState==='loading') return
  for (const layout of ['desktop','phone']) {
    const block=doc.querySelector('.message.'+layout)
    const phone=layout==='phone'
    doc.querySelectorAll('.'+layout+' [data-copy]').forEach(node=>{
      const text=copy(node.dataset.copy,phone)
      if (node.textContent!==text) node.textContent=text
      node.hidden=!text
    })
    doc.querySelector('.action.'+layout).hidden=!copy('cta',phone)
    const section=block.querySelector('section')
    const offer=block.querySelector('.offer')
    section.hidden=!copy('sectionTitle',phone) && !copy('section',phone)
    const first=copy('position',phone)==='before'
    if (first && offer.previousElementSibling!==section) offer.before(section)
    if (!first && offer.nextElementSibling!==section) offer.after(section)
  }
}
function panels() {
  const phone=preview.classList.contains('mobile')
  fields.size.value=phone?'mobile':'desktop'
  const empty=one('#empty-offer')
  if (empty) {
    empty.hidden=!!(value('name') || value('claim') || value('terms') || value('cta'))
    preview.hidden=!empty.hidden
  }
  if (page) {
    const link=one('#review-link')
    if (link) link.textContent=fields.review.checked?'Both layouts checked · see offer':'Saving without a check · review the offer'
    form.querySelectorAll('[data-local]').forEach(node=>{
      const key=node.dataset.local, text=value(key)
      const {latest,earlier}=node.closest('.local').dataset
      node.textContent=!text && key.startsWith('mobile')?'Follows desktop':
        text===latest?'Matches the reference':text && text===earlier?'Matches earlier wording':text || 'Empty'
    })
    one('#desktop-copy').hidden=phone
    one('#phone-copy').hidden=!phone
    form.querySelectorAll('[data-inherits]').forEach(note=>{
      const key=note.dataset.inherits, input=fields[phoneFields[key]]
      const desktop=key==='position'?fields.position.selectedOptions[0].text:value(key)
      if (key!=='position') input.placeholder=desktop
      const custom=!!input.value.trim()
      note.textContent=custom?'Mobile only':'Follows desktop'+(desktop?'':' · empty')
      note.nextElementSibling.hidden=!custom
    })
  }
}
function keepWidth() {
  panels()
  const mobile=fields.size.value==='mobile'
  function adjust(url) {
    if (mobile) url.searchParams.set('size','mobile')
    else url.searchParams.delete('size')
    return url
  }
  document.querySelectorAll('.brief a[href*="brief="]').forEach(link=>link.href=adjust(new URL(link.href)))
  if (!keep) history.replaceState(null,'',adjust(new URL(location.href)))
}
sizes.forEach(button=>button.addEventListener('click',keepWidth))
form.querySelectorAll('[data-switch]').forEach(button=>button.onclick=()=>{
  sizes[one('#desktop-copy').hidden?0:1].click()
  fields[one('#desktop-copy').hidden?'mobileHeading':'heading'].focus()
})
function update() {
  panels()
  paintPreview()
}
form.addEventListener('input',event=>{
  const input=event.target
  input.setCustomValidity(input.required && !input.value.trim()?'Enter some text.':'')
  const copyChanged=page && !['review','recover','note'].includes(input.name)
  if (copyChanged && fields.review) fields.review.checked=false
  one('#draft-status').textContent=fields.compareOffer?'Unsaved edits · resolve the shared offer first':!copyChanged?'Unsaved edits':fields.review?
    'Unsaved edits · check both layouts again':'Save changes, then check both layouts.'
  update()
})
form.querySelectorAll('[data-focus]').forEach(button=>button.onclick=()=>{
  sizes[1].click()
  fields[button.dataset.focus].focus()
})
form.querySelectorAll('[data-put]').forEach(button=>button.onclick=()=>{
  const key=button.dataset.put, input=fields[key]
  if (page && key!=='audience') sizes[key.startsWith('mobile')?1:0].click()
  input.value=button.value
  input.dispatchEvent(new Event('input',{bubbles:true}))
  input.focus()
  if (!page) one('#draft-status').textContent='Field updated. Save to keep this version.'
})
form.addEventListener('invalid',event=>{
  if(event.target.closest('#desktop-copy')) sizes[0].click()
},true)
window.addEventListener('pageshow',update)
update()
`

export const briefStyle=`
.brief header h1{margin:7px 0}
.brief .words{white-space:pre-wrap;line-height:1.6;margin-block:5px}
.brief .review{padding:16px;background:#fff7e7;border:1px solid #ecc477;border-radius:12px}
.brief .audiences{margin:18px 0}
.brief .audiences .actions{margin-top:8px}
.brief .audiences a[aria-current]{background:var(--mint);padding:6px 10px;border-radius:7px}
.brief .editor{margin-top:20px}
.brief .history{margin-top:4px}
.brief .history button,.brief [data-put]{font-size:14px;padding:7px 11px;min-height:38px}
.brief .save,.brief [id$="-copy"]{border-top:1px solid var(--line);padding-top:18px}
.brief .tick input{flex:none}
.brief label+.spread{margin-top:5px}
.brief mark{background:#ffe09b;color:inherit;font-weight:680}
.brief .local{background:white;border-radius:9px;padding:10px 12px}
.brief .local .actions{margin-top:10px}
.brief fieldset[disabled] [data-put]{display:none}
.brief [data-inherits]{flex:1;min-width:0}
.brief textarea{min-height:82px}
.brief .sample-page{max-height:calc(100vh - 205px);overflow:auto}
.brief #draft-status:empty{display:none}
.brief.conflict{max-width:820px}
@media(max-width:820px){
 .brief .recap{grid-row:1}
 .brief .sample-page{max-height:55vh}
}
`
