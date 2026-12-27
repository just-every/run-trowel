import { draftPath } from '../editorial.ts'
import { e, hidden } from '../fields.ts'
import { withRevision } from '../links.ts'
import { label, offerFields, pageFields, type Words } from './copy.ts'
import { show, stamp, versionName } from './editor.ts'
import type { Clash } from './versions.ts'

export function reconcileDraft({base,head,mine,note,compared,pendingOffer}:Clash, data:Words) {
  const latest=head.copy.values, original=base.copy.values
  const page=base.copy.kind==='page'
  const link=(id:string)=>e(withRevision(draftPath(id)+(data.size==='mobile'?'&size=mobile':''),data.revision))
  const kept:string[]=[], saved:string[]=[]
  // Keeping the original field is itself a choice when two people
  // recover a plain edit. Let the second editor see and keep either.
  const competing=compared && head.id!==base.id
  let collisions=0
  const fields=(page?pageFields:offerFields).map(k=>{
    if (mine[k]!==latest[k] && (competing || (mine[k]!==original[k] && latest[k]!==original[k]))) {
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
  const plain=(entry:NonNullable<Clash['compared']>,title:string)=>`<section class="review">
    <h2>${title}</h2><a href="${link(entry.id)}" target="_blank" rel="noopener">${e(entry.draft.title)}</a>
    <small> (new tab) · ${stamp(entry)}</small>
    <p class="words">${e(entry.draft.body)}</p>
    ${entry.draft.notes?`<p class="words">Notes · ${e(entry.draft.notes)}</p>`:''}</section>`
  return `<main id="main" tabindex="-1" class="brief conflict"><header><h1>Another version was saved</h1></header>
    <form method="post" action="/app/draft" class="stack card">
      ${hidden('editorial',base.copy.kind)}${hidden('previous',head.id)}
      ${hidden('revision',data.revision)}${hidden('size',data.size)}
      <p>Your work is here, still unsaved. ${collisions?'Choose which version of each field to keep.':'Check the combined changes before saving.'}
        The saved version stays in history.</p>
      <p><a href="${link(head.id)}" target="_blank" rel="noopener">Open saved fields in a new tab</a>
        · ${versionName(head)} · ${stamp(head)}</p>
      ${pendingOffer?`<p class="review">The shared offer now has a plain edit.
        <a href="${link(pendingOffer)}" target="_blank" rel="noopener">Compare the shared offer in a new tab</a>.
        You can save this draft without linking it to the new offer.</p>`:''}
      ${compared && compared.id!==head.pending?.id?plain(compared,'Plain edit you compared'):''}
      ${head.pending?plain(head.pending,'New plain edit to compare'):''}
      ${kept.length?`<div><h2>Your edits to keep</h2>${kept.join('')}</div>`:''}
      ${saved.length?`<div><h2>Saved edits to keep</h2>${saved.join('')}</div>`:''}
      ${fields}
      <label>Version name · optional<input name="note" maxlength="160" value="${e(note)}"></label>
      ${head.pending?`<label class="tick"><input required type="checkbox" name="recover" value="${e(head.pending.id)}">
        I compared the new plain edit with the fields to keep.</label>`:''}
      ${page?'<p>The saved offer link stays in place. Check both layouts after combining. No review is carried over to changed copy.</p>':''}
      <div class="actions"><button>Save combined version</button>
        <a href="${link(head.id)}">Discard my edits and open latest</a></div>
    </form></main>`
}
