import { headingClaims, headingRefusal } from './look/heading.ts'
import { addressSteps } from './pages/address.ts'
import { framing, titleLimit } from './pages/index.ts'
import { searchScript } from './search-view.ts'

export const responsivePreview = String.raw`
const preview=one('.sample-page')
const frame=preview.querySelector('iframe')
function paintPreview() {
  const doc=frame.contentDocument
  if (!doc?.querySelector('main') || !preview.clientWidth) return
  paintPage(doc)
  const width=preview.classList.contains('mobile')?390:1000
  frame.style.width=width+'px'
  frame.style.zoom=String(Math.min(1,preview.clientWidth/width))
  frame.style.height=Math.ceil(doc.body.getBoundingClientRect().height)+2+'px'
}
frame.addEventListener('load',paintPreview)
new ResizeObserver(paintPreview).observe(preview)
const sizes=one('.sizes').querySelectorAll('button')
sizes.forEach((button,i)=>button.onclick=()=>{
  preview.classList.toggle('mobile',i===1)
  paintPreview()
  sizes.forEach(other=>other.setAttribute('aria-pressed',String(other===button)))
})
`

export const editorScript = searchScript + String.raw`
const one=selector=>form.querySelector(selector)
const steps=[...form.querySelectorAll('.step')]
const report=one('#report')
const recorded=()=>one('[data-record]:not([hidden])')
const slug=fields.slug
const addressSteps=[${addressSteps.map(([from,to])=>`[${from},'${to}']`).join(',')}]
const pageAddress=words=>addressSteps.reduce((text,[from,to])=>text.replace(from,to),words.normalize('NFKD').toLowerCase())
let typed=slug.value
const prefixes=${JSON.stringify(framing)}
const limit=${titleLimit}
const error=document.createElement('span')
error.id='question-error'
error.setAttribute('role','alert')
function clearQuestionError() {
  const field=one('[aria-describedby=question-error]')
  if (field) {
    field.removeAttribute('aria-invalid')
    field.removeAttribute('aria-describedby')
    error.remove()
  }
}
function composition() {
  const record=recorded()
  const query=(record?record.querySelector('[data-query]').textContent:fields.query.value).trim()
  const topic=query.replace(/\?+$/,'').trimEnd()
  const title=query?prefixes[fields.framing.value]+topic+'?':''
  return {record,query,topic,title}
}
function checkQuestion() {
  const {record,topic,title}=composition()
  const invalid=!topic || /<\s*[!/?a-z]/i.test(topic)
  if (!invalid && title.length<=limit) return true
  const shorter=!invalid && topic.length+1<=limit
  const target=shorter?fields.framing:record?picker:fields.query
  const change=shorter?'Choose a shorter visitor question.':record?'Choose another recorded search or add a search.':
    invalid?'Enter a plain text search query before the question mark.':'Shorten the search query.'
  clearQuestionError()
  openStep(shorter?1:0,false)
  error.textContent=(invalid?'':'The visitor question is '+title.length+' characters. The limit is '+limit+', including the question mark. ')+change
  target.closest('label').after(error)
  target.setAttribute('aria-invalid','true')
  target.setAttribute('aria-describedby',error.id)
  target.focus()
  target.scrollIntoView({block:'center'})
  return false
}
const claims=[${headingClaims.join(',')}]
function checkHeading() {
  const field=fields.ownHeading
  const claim=claims.map(pattern=>field.value.match(pattern)).filter(Boolean).sort((a,b)=>a.index-b.index)[0]?.[0]
  field.setCustomValidity(claim?${JSON.stringify(headingRefusal('{word}'))}.replace('{word}',()=>claim):'')
}
let current=0
function openStep(index, focus=true) {
  current=index
  steps.forEach((step,i)=>{
    step.querySelector('button').setAttribute('aria-expanded',String(i===current))
    step.querySelector('.panel').hidden=i!==current
  })
  update()
  if (focus) {
    const step=steps[current]
    step.scrollIntoView({block:'start'})
    const target=step.querySelector('input:enabled:not([type=hidden],[type=radio]:not(:checked)),select,textarea,summary,[data-next]')
    target?.focus({preventScroll:true})
  }
}
${responsivePreview}
function paintPage(doc) {
  const link=fields.actionType.value==='link'
  doc.querySelector('h1').textContent=fields.ownHeading.value.trim() || composition().title
  doc.querySelector('.answer').textContent=fields.assertion.value.trim()
  doc.querySelector('.action').hidden=link
  doc.querySelector('.action--link').hidden=!link
  const question=doc.querySelector('[data-ask=question]'), telephone=doc.querySelector('[data-ask=telephone]')
  question.hidden=!fields.questionAsked.checked
  question.querySelector('span').firstChild.data=fields.questionWords.value.trim()+' '
  telephone.hidden=!fields.telephoneAsked.checked
  telephone.querySelector('p').textContent=fields.telephoneWords.value.trim()
}
function update() {
  checkHeading()
  const {record,query,title}=composition()
  const chosen=one('#chosen')
  chosen.hidden=!current || !query
  if (!chosen.hidden && (!record || chosen.dataset.id!==record.dataset.record)) {
    chosen.dataset.id=record?.dataset.record || ''
    if (record) {
      chosen.replaceChildren(...[...record.children].map(node=>node.cloneNode(true)))
    } else {
      chosen.textContent=[query,fields.url.value,fields.source.value].filter(Boolean).join(' · ')
    }
  }
  one('#empty-preview').hidden=!!query
  one('#step-1 [data-next]').textContent=record || report.open?'Continue to answer & address':'Continue to source report'
  one('#composition').hidden=!query
  document.querySelectorAll('.progress li').forEach((li,i)=>li.classList.toggle('selected',i===current))
  paintPreview()
  const address=pageAddress(slug.value), change=one('#address-change')
  one('#proposed').hidden=one('#saved-address').hidden=!address
  one('#no-address').hidden=!!address
  one('#proposed span').textContent=one('#saved-address b').textContent=one('#proposed').dataset.base+address
  change.hidden=!address || typed===address
  change.textContent='“'+typed+'” becomes '+address
  one('#discovery').textContent=fields.indexed.selectedOptions[0].text
  const link=fields.actionType.value==='link'
  one('#link').hidden=one('#link input').disabled=!link
  one('#request').hidden=one('#request input').disabled=link
  for (const name of ['question','telephone']) {
    fields[name+'Words'].required=!link && fields[name+'Asked'].checked
    fields[name+'Words'].closest('label').hidden=!fields[name+'Asked'].checked
  }
  form.querySelectorAll('[type=url]').forEach(field=>{
    const readout=field.parentElement.nextElementSibling
    readout.hidden=field.scrollWidth<=field.clientWidth
    readout.textContent=field.value
  })
}
// The field takes the address it stands for as soon as it is left. What was typed stays beside it.
function settleAddress() {
  slug.value=pageAddress(slug.value) || slug.value
}
function validate(container) {
  settleAddress()
  if (fields.end) fields.end.min=fields.start.value
  const invalid=container.querySelector('input:invalid,textarea:invalid,select:invalid')
  if (!invalid) return !container.contains(fields.framing) || checkQuestion()
  if (invalid.closest('#report')) report.open=true
  openStep(steps.indexOf(invalid.closest('.step')),false)
  if (invalid===slug) {
    one('#address-error').hidden=false
    slug.setAttribute('aria-invalid','true')
    slug.setAttribute('aria-describedby','address-error slug-why')
    slug.focus()
  } else invalid.reportValidity()
  return false
}
slug.oninput=()=>{
  typed=slug.value
  one('#address-error').hidden=true
  slug.removeAttribute('aria-invalid')
  slug.setAttribute('aria-describedby','slug-why address-change')
}
slug.onchange=settleAddress
steps.forEach((step,i)=>step.querySelector('button').onclick=()=>openStep(i))
function advance() {
  if (!current && !recorded() && !report.open) {
    if (fields.query.reportValidity() && fields.url.reportValidity()) {
      report.open=true
      fields.source.focus()
    }
  } else if (validate(steps[current])) openStep(current+1)
}
form.querySelectorAll('[data-next]').forEach(button=>button.onclick=advance)
form.onsubmit=event=>{
  if (current!==2) { event.preventDefault(); advance() }
  else if (!validate(form)) event.preventDefault()
}
function onEdit(event) {
  if ([fields.query,picker,fields.framing].includes(event.target)) clearQuestionError()
  update()
}
form.addEventListener('input',onEdit)
form.addEventListener('change',onEdit)
report?.addEventListener('toggle',update)
window.addEventListener('resize',update)
window.addEventListener('pageshow',()=>{if(picker)choose();update()})
openStep(0,false)
`
