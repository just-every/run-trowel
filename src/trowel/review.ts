import { address,e } from './fields.ts'
import { date,rows } from './shell.ts'
import { report } from './search-view.ts'
import { claimReview,diff,pictureName,shownHeading,shownTitle } from './pages/index.ts'
import { colourNotes } from './look/colour.ts'
import { conditionNotes, shownOffer } from './pages/conditions.ts'
import { history,primary,receipt,testResults,totals } from './release-view.ts'
import type { Workspace } from './workspace.ts'
import type { Detail } from './answers.ts'
import type { Revision } from './model.ts'

const link=(url:string)=>`<a rel="noreferrer" href="${e(url)}">${e(address(url))} ↗</a>`
const shown=(value:unknown)=>typeof value==='string'?address(value):value
const previewLink=(p:Revision)=>`<a href="/app/preview/${e(p.id)}" target="_blank" rel="noopener">Full preview · new tab ↗</a>`
export const route=(p:Revision,tab:string)=>'/app?revision='+encodeURIComponent(p.id)+'&amp;tab='+tab

function citations(d:Detail,url:string){
 const host=new URL(url).hostname
 let known=0,cited=0
 const samples=d.samples.map(s=>{
  if(s.kind!=='answer')return ''
  const found=s.metrics.citations?.some(c=>new URL(c.url).hostname===host)
  if(found!==undefined)known++
  if(found)cited++
  return `<p>${e(s.provider)} · ${date(s.capturedAt)} · ${found===undefined?'Citation unknown':found?'Cited':'No citation recorded'} · ${e(s.coverage.state)}</p>`
 })
 return samples.length?`<details><summary>AI answer samples · ${e(host)} · ${known?cited+' of '+known+' cited':'Citation unknown'}${samples.length>known?' · '+(samples.length-known)+' unknown':''}</summary>${samples.join('')}</details>`:''
}
function citationsByField(p:Revision,d:Detail) {
 const support=p.support
 const comparisons=claimReview(p).map(({name,label,value,quote,figures})=>{
  const source=quote?'Cited passage · “'+e(quote)+'”':quote===null?
   (name==='cta'?'Standard action label':'Company heading without a citation'):'Full quotation above'
  const matches=figures.map(({figure,claim,passages,checkService,conflict})=>
   `<li><b>${e(figure)}</b>${claim===value?'':' in “'+e(claim)+'”'}
    <br>${passages.length?'Source · '+passages.map(text=>'“'+e(text)+'”').join(' · '):'Figure missing from the evidence'}
    ${checkService?`<br><strong>Check the service</strong> · ${conflict?'“'+e(conflict)+'”':'The quotation gives more than one figure.'}`:''}</li>`).join('')
  return `<details${matches?' open':''}><summary>${label} · ${e(value)}</summary>
   ${matches?`<ul>${matches}</ul>`:''}<p>${source}</p></details>`
 }).join('')
 return `<h3>Copy and citations</h3>
 ${d.staleEvidence?'<p class="pill amber">Stale site read · Check the latest source before publishing.</p>':''}
 <p>Before reviewing tone, check each claim in the answer, search title and description. Does the source give that price or time for the same service under the same conditions?</p>
 ${support?.topic?`<p>Topic shared with the query · ${e(support.topic)}</p>`:''}
 ${comparisons}
 ${support?`<details><summary>Source record</summary>${rows({'Site read':e(support.siteReadId),'Declared site':e(support.companySite),
  'Proposed question':e(support.question),'Captured':e(p.brief.fact.capturedAt),'Revision by':e(p.actor)})}</details>`:''}`
}
function evidence(p:Revision,d:Detail){
 const o=p.observation,f=p.brief.fact
 return `<section><h3>${o.siteRead?'Company page':'Search evidence'}</h3>
 ${o.siteRead?`<p>${e(o.source)}</p><p>${e(o.coverage)}</p>`:report(o,d.position)}
 ${o.url?`<details><summary>Observed page</summary>${link(o.url)}</details>
 ${citations(d,o.url)}`:'<p>The report names no page for this search.</p>'}</section>
 <section><h3>Offer evidence</h3><blockquote>“${e(f.assertion)}”</blockquote>
 <p>${link(f.source)} · Captured ${date(f.capturedAt)}</p>
 ${conditionNotes(p).map(note=>`<p><strong>Review copy</strong> · ${e(note)}</p>`).join('')}
 ${citationsByField(p,d)}
 <details><summary>Reason for the change</summary>${e(p.rationale)}</details></section>`
}
function pageFields(p:Revision){
 return rows({Page:'/p/'+e(p.slug),Revision:e(p.id.slice(0,8)),Title:e(shownTitle(p)),Button:e(p.brief.cta),Discovery:p.copy.indexed?'Allow indexing':'Campaign only · noindex'})
}
// What visitors see of the company, and what was changed so that they can read it.
function appearance({look,ownHeading}:Revision){
 if(!look&&!ownHeading)return ''
 return `<h3>Look</h3>${ownHeading?`<p>The heading “${e(ownHeading)}” is in the company’s own words, without a source.</p>`:''}
 ${look?rows({Colour:e(look.colour??'Trowel’s green'),Logo:look.logo?e(pictureName(look.logo)):'None',Photos:look.photos.map(photo=>e(pictureName(photo))).join('<br>')||'None'}):''}
 ${colourNotes(look?.colour).map(note=>`<p>${e(note)}</p>`).join('')}`
}
function customer(p:Revision,w:Workspace){
 const b=p.brief
 return `<section><h3>Customer action</h3>${rows({Audience:e(b.audience),Channel:e(b.channel),Goal:e(b.goal),'Visitor action':e(b.cta),'Action destination':b.href==='lead'?'Request form':e(address(b.href)),...(b.href==='lead'&&w.measured?.revision===p.id&&w.totals?{'Form receipts':String(w.totals.leads)}:{})})}</section>`
}
function comparison(p:Revision,origin:string,target:string|null|undefined){
 const url=origin+'/p/'+p.slug
 return `<div class="stack">${rows({'Intended URL':e(url),'Saved canonical':target===undefined?'Unable to verify the saved canonical':target===null?'No canonical set':e(target)})}
 <b>${target?target===url?'Matches intended URL':'Differs from intended URL':''} · ${p.copy.indexed?'Indexable':'Noindex'}</b></div>`
}
export const revisionScript=`
const revision=document.querySelector('select[name=revision]')
const pending=document.querySelector('#pending')
function showChoice(){
 const choice=revision.selectedOptions[0]
 pending.textContent=choice.defaultSelected?'':'Pending · '+choice.text
}
revision.addEventListener('change',showChoice)
window.addEventListener('pageshow',showChoice)
`
function switcher(w:Workspace){
 return `<div class="toolbar"><form action="/app"><label>Revision<select name="revision" aria-describedby="pending">
 <button type="button"><selectedcontent></selectedcontent></button>
 ${w.revisions.map(r=>`<option value="${e(r.id)}" ${r.id===w.page?.id?'selected':''}>
 <span>${r.company?'Company':'Search'} · ${e(r.id.slice(0,8))}<span> · ${e(r.title)}</span></span></option>`).join('')}</select></label>
 <button class="secondary">Open</button></form><output id="pending"></output></div>`
}
const edit=(p:Revision)=>`<a class="button secondary" href="/app?edit=${e(p.id)}">Edit a copy</a>`
const title=(p:Revision)=>e(p.observation.siteRead?p.copy.heading:p.observation.query)

function selected(w:Workspace,d:Detail){
 const p=w.page!,current=w.current
 const stage=d.waiting?'Waiting':d.experiment?.started&&!d.experiment.finished?'Counting':
 current?.release.revision!==p.id?w.measured?'Published earlier':'Previewed':current.action==='unpublish'?'Unpublished':
 current.outcome==='verified'?'Verified live':current.outcome==='unverified'?'Published · unverified':'Published'
 return `<small>/p/${e(p.slug)} · Revision ${e(p.id.slice(0,8))} · ${stage}</small>`
}
export function drawer(w:Workspace,d:Detail,owner:boolean,origin:string,close:string,trail:string){
 const p=w.page!
 return `<aside class="drawer card" id="details"><div class="spread"><h2>${title(p)}</h2><a href="${close}" class="x" aria-label="Close details" data-tip="Close details">×</a></div>
 ${selected(w,d)}<div class="actions">${primary(w,d,owner)}<a href="${route(p,'changes')}${trail}">Open record</a>${edit(p)}<a href="#history">Release history</a></div>
 ${evidence(p,d)}
 <section><div class="spread"><h3>Page revision</h3>${previewLink(p)}</div>
 <div class="mini"><b>${e(shownHeading(p))}</b>${shownOffer(p)?'<strong>'+e(p.brief.offer)+'</strong>':''}<p>${e(p.copy.answer)}</p><span>${e(p.brief.cta)}</span></div>
 ${receipt(w,d,owner)}
 ${testResults(w,d,owner)}
 ${totals(w)}
 <details><summary>Page details and canonical</summary>${pageFields(p)}${comparison(p,origin,w.canonical)}</details></section>
 ${customer(p,w)}
 ${switcher(w)}${history(w,owner)}</aside>`
}
// Typed by what the comparison returns, so that no change stands without a name.
const fieldLabels:Record<ReturnType<typeof diff>['changes'][number]['field'],string>={
 slug:'Page address','observation.id':'Search record','observation.url':'Observed page',
 'brief.audience':'Audience','brief.channel':'Channel','brief.offer':'Offer',
 'brief.fact.assertion':'Source quote','brief.fact.source':'First-party source URL',
 'brief.fact.capturedAt':'Captured','brief.goal':'Goal','brief.cta':'Button','brief.href':'Destination',
 'form.question':'Question the form asks','form.telephone':'What the form says beside the telephone number',
 'form.next':'What the form says happens next',
 ownHeading:'Heading in the company’s own words',tabTitle:'Heading as the browser tab title','look.colour':'Colour','look.logo':'Logo','look.photos':'Photos',
 requestReceiver:'Optional request sharing with',omitGoalReference:'Leave out the goal reference',
 'copy.title':'Title','copy.heading':'Heading','copy.answer':'Answer','copy.description':'Description',
 'support.siteReadId':'Site read','support.topic':'Topic shared with the query',
 'support.citations.heading':'Heading citation','support.citations.offer':'Offer citation',
 'support.citations.answer':'Answer citation','support.citations.title':'Title citation',
 'support.citations.description':'Description citation','support.citations.cta':'Button citation',
 'copy.indexed':'Allow indexing',rationale:'Reason for the change'
}
export function record(w:Workspace,d:Detail,owner:boolean,origin:string,tab:string,trail:string){
 const p=w.page!,changes=diff(d.previous,p).changes
 const labels=['Evidence','Changes','Checks','Results']
 const tabs=labels.map(label=>{
  const name=label.toLowerCase(),active=tab===name
  // Restore can publish this revision again. Keep the publication whose counts are on screen.
  const release=active&&name==='results'&&w.measured?'&amp;release='+encodeURIComponent(w.measured.id):''
  return `<a href="${route(p,name)}${release}${trail}" ${active?'aria-current="page"':''}>${label}</a>`
 }).join('')
 const content=tab==='evidence'?evidence(p,d)+customer(p,w):
 tab==='checks'?comparison(p,origin,w.canonical)+history(w,owner):
 tab==='results'?customer(p,w)+totals(w)+testResults(w,d,owner)+(w.totals?'':'<p>No publication to measure for this revision.</p>'):
 `<div class="spread"><h2>Page revision</h2>${previewLink(p)}</div>
 <iframe sandbox title="Saved page preview" src="/app/preview/${e(p.id)}"></iframe><div id="layout" hidden>${e(w.html)}</div>
 ${pageFields(p)}${appearance(p)}<h3>Reason for the change</h3><p>${e(p.rationale)}</p>
 ${d.previous?changes.map(c=>`<div><b>${e(fieldLabels[c.field])}</b><del>${e(shown(c.before))}</del><ins>${e(shown(c.after))}</ins></div>`).join(''):''}`
 return `<header><div><a href="/app?revision=${e(p.id)}${trail}">← Answers</a><h1>${title(p)}</h1></div>${switcher(w)}</header>
 <div class="tabs">${tabs}</div><div class="record"><article class="stack">${content}</article>
 <aside class="card stack"><h2>Checks</h2>${receipt(w,d,owner)}
 ${selected(w,d)}<div class="actions">${primary(w,d,owner,tab)}${edit(p)}</div>
 <a href="${route(p,'checks')}${trail}#history">Release history</a>
 ${tab==='changes'?evidence(p,d):''}</aside></div>`
}
