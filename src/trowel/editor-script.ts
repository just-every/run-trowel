import { searchScript } from './search-view.ts'

export const editorScript = searchScript + String.raw`
const one=selector=>form.querySelector(selector)
const steps=[...form.querySelectorAll('.step')]
const report=one('#report')
const recorded=()=>one('[data-record]:not([hidden])')
const slug=fields.slug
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
function update() {
  const record=recorded()
  const query=record?record.querySelector('[data-query]').textContent:fields.query.value.trim()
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
  one('#empty-preview').hidden=!!slug.value
  one('#step-1 [data-next]').textContent=record || report.open?'Continue to answer & address':'Continue to source report'
  one('#composition').hidden=current===0 && !slug.value
  one('#composition button').hidden=current!==1
  const prefix={direct:'',looking:'Looking for ',about:'What should I know about '}[fields.framing.value]
  one('#title').textContent=query?prefix+query.replace(/\?+$/,'').trimEnd()+'?':''
  one('#answer').textContent=fields.assertion.value.trim()
  one('#proposed').hidden=!slug.value || !slug.validity.valid
  one('#no-address').hidden=!one('#proposed').hidden
  one('#proposed span').textContent=one('#proposed').dataset.base+slug.value
  one('#discovery').textContent=fields.indexed.selectedOptions[0].text
  const link=fields.actionType.value==='link'
  one('#link').hidden=one('#link input').disabled=!link
  one('#request').hidden=one('#request input').disabled=link
  form.querySelectorAll('[type=url]').forEach(field=>{
    const readout=field.parentElement.nextElementSibling
    readout.hidden=field.scrollWidth<=field.clientWidth
    readout.textContent=field.value
  })
}
function validate(container) {
  if (fields.end) fields.end.min=fields.start.value
  const invalid=container.querySelector('input:invalid,textarea:invalid,select:invalid')
  if (!invalid) return true
  if (invalid.closest('#report')) report.open=true
  openStep(steps.indexOf(invalid.closest('.step')),false)
  if (invalid===slug && !slug.value) {
    one('#address-error').hidden=false
    slug.setAttribute('aria-invalid','true')
    slug.setAttribute('aria-describedby','address-error')
    slug.focus()
  } else invalid.reportValidity()
  return false
}
slug.oninput=()=>{
  one('#address-error').hidden=true
  slug.removeAttribute('aria-invalid')
}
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
form.addEventListener('input',update)
form.addEventListener('change',update)
report?.addEventListener('toggle',update)
window.addEventListener('resize',update)
window.addEventListener('pageshow',()=>{if(picker)choose();update()})
openStep(0,false)
`
