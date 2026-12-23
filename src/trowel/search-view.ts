import type { Observation } from './model.ts'
import { e, input, hidden } from './fields.ts'

const day = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
const count = (n:number|null)=>n==null?'Unknown':n.toLocaleString('en-US')

export function report(o:Observation,position?:number|null) {
  position ??= o.position ?? null
  const range = day.formatRange(new Date(o.start),new Date(o.end)).replace(/\s*–\s*/g,'–')
  return `<p>${e(o.source)} · ${range} · ${count(o.impressions)} impressions · ${count(o.clicks)} clicks${position==null?'':' · avg position '+count(position)}</p>
    <p class="sub">${e(o.coverage)}</p>`
}

function recorded(o:Observation, selected:boolean) {
  return `<div data-record="${e(o.id)}" ${selected?'':'hidden'}>
    <b data-query>${e(o.query)}</b>
    <p>Observed page URL · ${e(o.url||'not named by the report')}</p>
    <details><summary>Source report · read only</summary>${report(o)}</details>
  </div>`
}

export function question(records:Observation[], selected?:Observation) {
  if (selected?.siteRead) return `${hidden('observationId',selected.id)}
    <div data-record="${e(selected.id)}"><b data-query>${e(selected.query)}</b>
    <p>${e(selected.source)}</p><p>${e(selected.url)}</p><p>${e(selected.coverage)}</p>
    <small>Keep the original quotation and page address. A different source needs a new observation.</small></div>`

  const searches = records.filter(v=>!v.siteRead && v.query)
  if (selected && !searches.some(v=>v.id===selected.id)) searches.unshift(selected)
  return `${searches.length?`<label>Recorded search<select name="observationId">
      <button type="button"><selectedcontent></selectedcontent></button>
      <option value="">Add a search</option>
      ${searches.map(v=>`<option value="${e(v.id)}" ${selected?.id===v.id?'selected':''}>${e(v.source)} · ${e(v.end)} · ${e(v.id.slice(0,8))} · ${e(v.query)}</option>`).join('')}
    </select></label>
    ${searches.map(v=>recorded(v,selected?.id===v.id)).join('')}
    <button class="secondary" id="manual-choice" type="button" ${selected?'':'hidden'}>Add a search</button>`:'<b>Add a search</b>'}
    <fieldset id="manual" class="stack" aria-describedby="manual-why" ${selected?'disabled hidden':''}>
      <p class="sub" id="manual-why">What people search for becomes the heading of your page. The rest says where you saw that search, and only you and your team read it.</p>
      ${input('query','Search query')}
      ${input('url','Observed page URL',null,'url')}
      <details id="report"><summary>Source report</summary><div class="stack">
        <p class="sub">A search report or your own notes. It stands beside the counts, so that you can judge them later.</p>
        ${input('source','Report source')}
        <div class="pair">${input('start','From',null,'date')}${input('end','Through',null,'date')}</div>
        <small>Leave unavailable counts empty.</small>
        <div class="pair">${input('impressions','Impressions',null,'number',false)}
          ${input('clicks','Search clicks',null,'number',false)}</div>
        ${input('coverage','Coverage and limits')}
      </div></details>
    </fieldset>`
}

export const searchScript = `
const form=document.querySelector('form[action="/app/draft"]')
const fields=form.elements
const picker=form.querySelector('select[name=observationId]')
const manual=document.querySelector('#manual')
function choose() {
  const useRecord=!!picker.value
  manual.hidden=manual.disabled=useRecord
  document.querySelector('#manual-choice').hidden=!useRecord
  form.querySelectorAll('[data-record]').forEach(row=>row.hidden=row.dataset.record!==picker.value)
}
if (picker) {
  picker.addEventListener('change',choose)
  document.querySelector('#manual-choice').onclick=()=>{
    picker.value=''
    picker.dispatchEvent(new Event('change',{bubbles:true}))
    fields.query.focus()
  }
  choose()
}
`
