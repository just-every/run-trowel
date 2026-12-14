import { area, e, hidden, input } from './fields.ts'
import { withRevision } from './links.ts'
import { question } from './search-view.ts'
import type { Workspace } from './workspace.ts'

function step(n:number, title:string, panel:string, summary='') {
  return `<section class="step">
    <h2><button type="button" aria-controls="step-${n}" aria-expanded="${n===1}">
      <i>0${n}</i>${title}</button></h2>
    <div class="stack panel" id="step-${n}" ${n===1?'':'hidden'}>${panel}</div>
    ${summary}
  </section>`
}

export function editor(w:Workspace, origin:string, fresh:boolean) {
  const p=fresh?null:w.page, o=p?.observation, b=p?.brief, c=p?.copy
  const link=b && b.href!=='lead'
  const direct=o?.query.replace(/\?+$/,'').trimEnd()+'?'
  const framing=c?.heading===direct?'direct':c?.heading.startsWith('Looking for ')?'looking':
    c?.heading.startsWith('What should I know about ')?'about':'direct'
  const first=`
    ${question(w.observations,o)}
    <div id="empty-preview"><b>Page preview</b> <span>No page URL or canonical yet</span></div>
    <div class="next">
      <a href="${e(withRevision('/app/drafts',w.page?.id))}">Without a source · Editorial drafts</a>
      <button type="button" data-next>Continue to source report</button>
    </div>`
  const second=`
    <label>Visitor question<select name="framing">
      <option value="direct">${o?.siteRead?'Proposed question':'Search query as a question'}</option>
      <option value="looking" ${framing==='looking'?'selected':''}>Looking for …?</option>
      <option value="about" ${framing==='about'?'selected':''}>What should I know about …?</option>
    </select></label>
    ${area('assertion','Answer · exact offer from your source',b?.fact.assertion,!!o?.siteRead)}
    ${input('factSource','First-party source URL',b?.fact.source,'url',true,!!o?.siteRead)}
    ${area('rationale','Why change this page?',p?.rationale)}
    ${input('slug','Page address under /p/',p?.slug,'text',true,!!p)}
    <span role="alert" id="address-error" hidden>Enter a page address.</span>
    <label>Discovery<select name="indexed"><option value="yes">Allow indexing</option>
      <option value="no" ${c?.indexed===false?'selected':''}>Campaign only · noindex</option>
    </select></label>`
  const preview=`<div id="composition" class="recap" hidden>
    <b>Page preview</b>
    <p id="title" class="serif"></p><p id="answer"></p>
    <div id="proposed" data-base="${e(origin)}/p/">
      <b>Proposed URL</b> <span></span><br><small>Saving will use this address as the canonical.</small>
    </div><p id="no-address">No page URL or canonical yet</p>
    <b id="discovery"></b>
    <button type="button" data-next>Continue to visitor action</button>
  </div>`
  const third=`<fieldset class="actions">
      <label><input type="radio" name="actionType" value="link" ${link?'checked':''}>Link</label>
      <label><input type="radio" name="actionType" value="form" ${link?'':'checked'}>Request form</label>
    </fieldset>
    <div id="link">${input('href','HTTPS destination',link?b.href:'','url')}<small>Learn more</small></div>
    <div id="request">${hidden('href','lead')}Email and consent · Send request</div>
    <div class="intent">${input('audience','Audience',b?.audience)}${input('channel','Channel',b?.channel)}
      ${input('goal','Goal',b?.goal)}</div>
    <div class="actions"><button type="submit">Save and preview</button>
      <small>Saving keeps the public page unchanged.</small></div>`
  return `<header><h1>${p?'Edit a copy':'What did visitors search for?'}</h1>
    ${w.page?`<a href="${e(withRevision('/app',w.page.id))}">Back to pages</a>`:''}</header>
    <form class="editor" method="post" action="/app/draft" novalidate>
      ${hidden('previous',p?.id)}
      ${step(1,'Question',first,'<div class="recap" id="chosen" hidden></div>')}
      ${step(2,'Answer &amp; address',second,preview)}
      ${step(3,'Visitor action',third)}
    </form>`
}
