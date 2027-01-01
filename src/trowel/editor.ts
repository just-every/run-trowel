import { address, area, e, hidden, input } from './fields.ts'
import { withRevision } from './links.ts'
import { visitorPreview } from './pages/render.ts'
import { framing } from './pages/index.ts'
import { conditionNotes } from './pages/conditions.ts'
import { citedFields } from './pages/support.ts'
import { question } from './search-view.ts'
import { askLimits, suggested, type RequestForm } from './leads/asks.ts'
import type { Workspace } from './workspace.ts'
import type { Revision } from './model.ts'
import { headingLimit } from './look/heading.ts'
import type { Look } from './look/store.ts'

// The words are the owner's. An unticked box or an empty sentence leaves the field out.
function formFields(form:RequestForm={}) {
  const ask=(name:'question'|'telephone',title:string,label:string)=>
    `<div class="stack"><label class="tick"><input type="checkbox" name="${name}Asked" value="on" ${form[name]?'checked':''}>${title}</label>
    <label>${label}<input name="${name}Words" maxlength="${askLimits[name]}" value="${e(form[name]??suggested[name])}"></label></div>`
  return `<fieldset class="stack"><legend>What else can visitors tell you? Both are optional for them.</legend>
    ${ask('question','Let them write a question','Words above the field')}
    ${ask('telephone','Let them leave a telephone number','What you use the number for · visitors read this beside it')}
    <label>What happens next · one sentence above the button and on the thank-you page, or empty<input name="nextWords" maxlength="${askLimits.next}" value="${e(form.next)}"></label>
    </fieldset>`
}

/** The form fields as the editor sent them. An empty object takes all of them off the page. */
export function readFormFields(data:Record<string,string>):RequestForm {
  const next=data.nextWords?.trim()
  return {...(data.questionAsked==='on' && {question:data.questionWords}),
    ...(data.telephoneAsked==='on' && {telephone:data.telephoneWords}), ...(next && {next})}
}

// The page answers the question either way. This is only what visitors read first.
const headingField=(value:string|undefined,question='')=>
  `<div class="stack"><label>Heading in your own words · or empty for the page heading<input name="ownHeading" maxlength="${headingLimit}" value="${e(value)}" placeholder="${e(question)}" aria-describedby="heading-rule"></label>
    <small id="heading-rule">Visitors read it at the top and in the browser tab, unless the page has a title of its own. Greet, name or invite. Use the sourced copy for a number, price, time, offer or promise.</small></div>`
const rationaleUse='A note for you and your team. It stays with this version.'
const lookLink=(owner:boolean)=>owner?'<a href="/app/look">Colour, logo and photos</a>':''

// Keep the question composer for pages it can reproduce. A short answer
// or an independent search description would be lost in that editor.
export function hasAuthoredCopy({support,copy,brief,observation}:Revision) {
  const assertion=brief.fact.assertion
  const question=observation.query.replace(/\?+$/,'').trimEnd()+'?'
  return !!support || brief.cta!==(brief.href==='lead'?'Send request':'Learn more') ||
    brief.offer!==assertion || copy.answer!==assertion || copy.description!==assertion ||
    copy.title!==copy.heading || !Object.values(framing).some(prefix=>copy.heading===prefix+question)
}

export function editAuthored(page:Revision,owner=true) {
  const {brief,copy}=page
  const inputs=citedFields(page).map(({name,label,value,limit,quote})=>
    `<div><label>${label}<textarea required name="${name}" maxlength="${limit}">${e(value)}</textarea></label>
    ${page.support?`<details><summary>Citation</summary>${e(quote??'Standard action label')}</details>`:''}</div>`).join('')
  return `<header><h1>Edit a copy</h1><a href="/app?revision=${e(page.id)}">Back to revision</a></header>
    <form class="editor" action="/app/draft" method="post">
      ${hidden('previous',page.id)}
      <div class="card stack">${headingField(page.ownHeading,copy.heading)}${inputs}
        ${brief.href==='lead'?formFields(page.form):''}
        ${area('rationale','Why change this page?',page.rationale,false,rationaleUse)}
        <button>Save and preview</button>
      </div>
      <aside class="card stack recap"><h2>${e(page.observation.query)}</h2>
        <p>/p/${e(page.slug)} · ${copy.indexed?'Indexable':'Noindex'} · ${e(address(brief.href))}</p>
        <blockquote>${e(brief.fact.assertion)}</blockquote>
        <p>${e(brief.fact.source)} · ${e(brief.fact.capturedAt)}</p>
        ${conditionNotes(page).map(note=>`<p>${e(note)}</p>`).join('')}
        <p>Write in your own words. Check each figure against ${page.support?'the citation for that field':'the quotation'}.
        After saving, open Evidence to compare each service, price and time in the answer and search text before reviewing tone.
        Ask your agent for a new proposal to change evidence or campaign settings.</p>
        <p>Saving keeps the public page unchanged.</p>${lookLink(owner)}
      </aside>
    </form>`
}

const addressNeeds='Enter a page address with letters from a to z or numbers.'
/** Without its script the editor cannot show the address a page gets. This asks before anything is saved. */
export function addressForm(data:Record<string,string>,slug:string) {
  const {slug:typed,...rest}=data
  return `<header><h1>Check the page address</h1></header>
    <form class="card stack" action="/app/draft" method="post">
      <p>${slug?`“${e(typed)}” becomes ${e(slug)}, because an address holds only small letters, numbers and hyphens, 80 at most.`:addressNeeds} Nothing is saved yet.</p>
      ${Object.entries(rest).map(([name,value])=>hidden(e(name),value)).join('')}
      ${input('slug','Page address under /p/',slug)}
      <div><button>Save and preview</button></div>
    </form>`
}

function step(n:number, title:string, panel:string, summary='') {
  return `<section class="step">
    <h2><button type="button" aria-controls="step-${n}" aria-expanded="${n===1}">
      <i>0${n}</i>${title}</button></h2>
    <div class="stack panel" id="step-${n}" ${n===1?'':'hidden'}>${panel}</div>
    ${summary}
  </section>`
}

// A private draft has text and a disabled placeholder only. Keep the
// existing question composer's example form and links out of the tab order.
export function previewFrame(html:string,{phone=false,draft=false}={}) {
  return `<div class="spread"><b>Page preview</b><div class="sizes"><button type="button" class="secondary" aria-pressed="${!phone}">Desktop</button><button type="button" class="secondary" aria-pressed="${phone}">Mobile</button></div></div>
    <div class="sample-page${phone?' mobile':''}" ${draft?'tabindex="0" role="region" aria-label="Page preview"':''}>
      <iframe ${draft?'':'inert'} sandbox="allow-same-origin" tabindex="-1" title="Visitor preview" srcdoc="${e(html)}"></iframe></div>`
}

export function editor(w:Workspace, origin:string, fresh:boolean,source?:Workspace['observations'][number],look?:Look,owner=true) {
  const p=fresh?null:w.page, o=p?.observation??source, b=p?.brief, c=p?.copy
  const link=b && b.href!=='lead'
  const direct=o?.query.replace(/\?+$/,'').trimEnd()+'?'
  const framing=c?.heading===direct?'direct':c?.heading.startsWith('Looking for ')?'looking':
    c?.heading.startsWith('What should I know about ')?'about':'direct'
  const first=`
    ${question(w.observations,o)}

    <div class="next">
      <a href="${e(withRevision('/app/drafts',w.page?.id))}">Open editorial drafts</a>
      <button type="button" data-next>Continue to source report</button>
    </div>`
  const second=`
    <label>Visitor question<select name="framing">
      <option value="direct">${o?.siteRead?'Proposed question':'Search query as a question'}</option>
      <option value="looking" ${framing==='looking'?'selected':''}>Looking for …?</option>
      <option value="about" ${framing==='about'?'selected':''}>What should I know about …?</option>
    </select></label>
    ${headingField(p?.ownHeading)}
    ${area('assertion','Answer · exact offer from your source',b?.fact.assertion,!!o?.siteRead,'Visitors read it under the heading, word for word.')}
    ${input('factSource','First-party source URL',b?.fact.source,'url',true,!!o?.siteRead,'The page of your website that says so. It stays in your records.')}
    ${area('rationale','Why change this page?',p?.rationale,false,rationaleUse)}
    ${input('slug','Page address under /p/',p?.slug,'text',true,!!p,'The last part of the address that visitors open.')}
    <p id="address-change" hidden></p>
    <span role="alert" id="address-error" hidden>${addressNeeds}</span>
    <label>Discovery<select name="indexed"><option value="yes">Allow indexing</option>
      <option value="no" ${c?.indexed===false?'selected':''}>Campaign only · noindex</option>
    </select></label>`
  const preview=`<div id="composition" class="stack" hidden>
    ${previewFrame(visitorPreview(look))}${lookLink(owner)}
    <div id="proposed" data-base="${e(origin)}/p/">
      <b>Proposed URL</b> <span></span><br><small>Saving will use this address as the canonical.</small>
    </div><p id="no-address">No page URL or canonical yet</p>
    <b id="discovery"></b>

  </div>`
  const third=`<fieldset class="actions">
      <label><input type="radio" name="actionType" value="link" ${link?'checked':''}>Link</label>
      <label><input type="radio" name="actionType" value="form" ${link?'':'checked'}>Request form</label>
    </fieldset>
    <div id="link">${input('href','HTTPS destination',link?b.href:'','url',true,false,'The page that the button “Learn more” opens.')}</div>
    <div id="request">${hidden('href','lead')}Email and consent · Send request <small>Destination: lead</small>${formFields(p?.form)}</div>
    <div class="intent" role="group" aria-describedby="intent-why"><p class="sub" id="intent-why">Who the page is for, where they come from and what you want them to do. Only you and your team read this, beside the results.</p>
      ${input('audience','Audience',b?.audience)}${input('channel','Channel',b?.channel)}
      ${input('goal','Goal',b?.goal)}</div>
    <p id="saved-address" hidden>Page address · <b></b></p>
    <div class="actions"><button type="submit">Save and preview</button>
      <small>Saving keeps the public page unchanged.</small></div>`
  return `<header><h1>${p?o?.siteRead?'Revise the answer':'Edit a copy':'What did visitors search for?'}</h1>
    <div class="actions">${fresh?`<a class="button secondary" href="${e(withRevision('/app?brief',w.page?.id))}">Draft from a brief without a search report</a>`:''}
    ${w.page?`<a href="${e(withRevision('/app',w.page.id))}">Back to pages</a>`:''}</div></header>
    <ol class="progress"><li>Question</li><li>Answer &amp; address</li><li>Visitor action</li></ol>
    <form class="editor" method="post" action="/app/draft" novalidate>
      ${hidden('previous',p?.id)}
      <div class="card steps">
      ${step(1,'Question',first,'<div class="recap" id="chosen" hidden></div>')}
      ${step(2,'Answer &amp; address',second+'<button type="button" data-next>Continue to visitor action</button>')}
      ${step(3,'Visitor action',third)}
      </div>
      <aside class="card recap"><div id="empty-preview"><b>Page preview</b><p>No page URL or canonical yet</p></div>${preview}</aside>
    </form>`
}
