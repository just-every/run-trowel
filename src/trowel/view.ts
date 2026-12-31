import { report } from './search-view.ts'
import { drawer,record,revisionScript } from './review.ts'
import { reviewStyle } from './review-style.ts'
import { fitProof } from './proof.ts'
import { e } from './fields.ts'
import { editAuthored,editor,hasAuthoredCopy } from './editor.ts'
import { editorScript } from './editor-script.ts'
import { openBrief } from './drafts/versions.ts'
import { briefEditor } from './drafts/editor.ts'
import { briefScript,briefStyle } from './drafts/script.ts'
import { editorStyle } from './editor-style.ts'
import { head,nav } from './shell.ts'
import { listAnswers,details,type Answers } from './answers.ts'
import { appWorkspace } from './workspace.ts'
import { companyLook,pageLook } from './look/store.ts'
import { Invalid,type Context } from './model.ts'

const count=(v:number|null)=>v==null?'—':v.toLocaleString('en-US')
function ledger(a:Answers,owner:boolean,selected?:string,observation?:string){
 const base='/app?window='+encodeURIComponent(a.window)+(a.answered?'&amp;answered=1':'')
 const list=base+'&amp;offset='+a.offset
 const filters=`<form class="filters" action="/app">
 <select name="window" aria-label="Report dates"><option value="">All dates</option>
 ${a.periods.map(v=>`<option value="${e(v)}" ${a.window===v?'selected':''}>${e(v.replace('/',' – '))}</option>`).join('')}</select>
 <button class="secondary">Apply</button>${a.answered?'<input type="hidden" name="answered" value="1">':''}</form>`
 const lines=a.matches.map(({o,revision,slug,position,live,action,outcome,waiting,counting})=>{
  const active=revision?revision===selected:observation===o.id
  const wait=owner&&waiting
  const state=wait?'Waiting for '+waiting:!revision?'Evidence only':counting?'Counting':live!==revision?'Previewed':action==='unpublish'?'Unpublished':
    outcome==='verified'?'Verified live':outcome==='unverified'?'Published · unverified':'Published'
  const url=list+(revision?'&amp;revision='+encodeURIComponent(revision)+(wait?'&amp;tab=changes':''):'&amp;observation='+encodeURIComponent(o.id))+'#details'
  return `<tr class="${active?'selected':''}"><th><a ${active?'aria-current="true"':''} href="${url}">${e(o.query||o.url||'All searches in the report')}</a><small>${o.siteRead?'Company page':e(o.source)} · <span class="date">${e(o.end)}</span></small></th>
  <td data-key="Impressions">${count(o.impressions)}</td><td data-key="Clicks">${count(o.clicks)}</td><td data-key="Avg position">${count(position)}</td>
  <td>${slug?'/p/'+e(slug)+'<small>Revision '+e(revision?.slice(0,8))+'</small>':'—'}</td><td><span class="pill ${wait||outcome==='unverified'?'amber':''}">${e(state)}</span></td></tr>`
 }).join('')
 const empty=!a.periods.length&&!a.window&&!a.answered&&!lines&&!a.offset
 return `<div class="list"><header><h1>Answers</h1>${empty?'':filters}</header>
 ${empty?'':`<div class="tabs"><a ${a.answered?'':'aria-current="page"'} href="/app?window=${encodeURIComponent(a.window)}">All searches</a>
 <a ${a.answered?'aria-current="page"':''} href="/app?answered=1&amp;window=${encodeURIComponent(a.window)}">With an answer</a></div>`}
 <div class="card table"><table><thead><tr><th>Search query</th><th>Impressions</th><th>Search clicks</th><th>Avg position</th><th>Answer</th><th>State</th></tr></thead><tbody>${lines}</tbody></table>
 ${lines?'':empty?`<div class="empty stack"><img width="92" height="138" src="/brand/mark.svg" alt=""><h2 class="hero-title">Give the search a better answer.</h2>
 <p>Record a search, add a quote from your site and preview the page.</p><a class="button" href="/app?new">Record a search</a>
 ${owner?'<a href="/agents/keys">Let your own agent do it</a><a href="/app/move">Move in from another tool</a>':''}</div>`:'<p class="item">No matching answers. <a href="/app">Clear filters</a></p>'}</div>
 <div class="spread item">${a.offset?`<a href="${base}&amp;offset=${Math.max(0,a.offset-50)}">Previous</a>`:''}${a.more?`<a href="${base}&amp;offset=${a.offset+50}">Next</a>`:''}</div></div>`
}

export async function view(ctx:Context,params:URLSearchParams,brand:string,owner:boolean,nonce:string){
 const filters=new URLSearchParams()
 for(const key of ['window','answered','offset'])if(params.has(key))filters.set(key,params.get(key)!)
 const trail=filters.size?'&amp;'+e(filters.toString()):''
 const id=params.get('edit')||params.get('revision')||undefined
 const brief=params.has('brief')
 const editing=brief||params.has('new')||params.has('edit')
 const tab=params.get('tab')
 const list=editing||tab?null:await listAnswers(ctx,params)
 const first=list?.matches[0]
 const closed=params.has('closed')
 const obs=params.get('observation')||(!id&&!first?.revision?first?.o.id:null)
 const selected=id||(!obs?first?.revision:undefined)||undefined
 const w=brief?null:await appWorkspace(ctx,selected,{releaseId:tab==='results'?params.get('release'):null})
 let body='',script=''
 if(w===null){
  body=briefEditor(await openBrief(ctx,params),params)
  script=briefScript
 }else if(editing&&!params.has('new')&&w.page&&hasAuthoredCopy(w.page)){
  body=editAuthored(w.page,owner)
 }else if(editing){
  if(params.has('source')){
   const saved=await ctx.db.prepare('SELECT body FROM tw_observations WHERE id=?').bind(params.get('source')).first<string>('body')
   if(!saved)throw new Invalid('Unknown search',404)
   const search=JSON.parse(saved)
   if(!search.query||search.siteRead)throw new Invalid('Choose a recorded search')
   w.observations=[search,...w.observations.filter(o=>o.id!==search.id)]
  }
  body=editor(w,ctx.origin,params.has('new'),params.has('source')?w.observations[0]:undefined,
   pageLook(await companyLook(ctx.db),undefined,params.has('new')?null:w.page),owner)
  script=editorScript
 }else if(tab&&w.page){
  if(!['evidence','changes','checks','results'].includes(tab))throw new Invalid('Unknown record view',404)
  body=record(w,await details(ctx,w,owner),owner,ctx.origin,tab,trail)
  script=revisionScript+(tab==='changes'?fitProof:'')
 }else if(list){
  const close='/app?closed&amp;window='+encodeURIComponent(list.window)+'&amp;offset='+list.offset+(list.answered?'&amp;answered=1':'')
  let panel=''
  if(!closed&&selected&&w.page){
   panel=drawer(w,await details(ctx,w,owner),owner,ctx.origin,close,trail)
   script=revisionScript
  }else if(!closed&&obs){
   const row=list.matches.find(m=>m.o.id===obs)
   if(!row)throw new Invalid('Unknown search',404)
   const o=row.o
   panel=`<aside id="details" class="card stack"><div class="spread"><h2>Search evidence</h2><a class="x" href="${close}" aria-label="Close details" data-tip="Close details">×</a></div>
    <h3>${e(o.query||o.url||'All searches in the report')}</h3>${o.siteRead?'<p>'+e(o.source)+'</p><p>'+e(o.coverage)+'</p>':report(o,row.position)}
    <p>Observed page · ${e(o.url||'not named by the report')}</p>
    ${o.siteRead||!o.query?'':`<a class="button" href="/app?new&amp;source=${e(o.id)}">Draft an answer</a>`}</aside>`
  }
  body=`<div class="${panel?(id||params.has('observation')?'answers chosen':'answers'):''}">${ledger(list,owner,closed?undefined:selected,closed?undefined:obs||undefined)}${panel}</div>`
 }else throw new Invalid('Page unavailable',404)
 const waits=list&&owner&&await ctx.db.prepare(`SELECT 1 FROM agent_door_approvals WHERE state='pending'
  AND datetime(json_extract(saved,'$.expires_at'))>datetime(?) LIMIT 1`).bind(ctx.now).first()
 if(waits)body='<p class="item">A request from an agent waits for an answer. <a href="/agents">Open Agent access</a></p>'+body
 return `${head(brand+' · Search and landing pages',brief?editorStyle+briefStyle:editing?editorStyle:reviewStyle)}
 ${nav(brand,owner,brief?'Editorial drafts':!editing&&tab==='results'?'Results':'Answers',selected)}<main id="main" tabindex="-1">${body}</main>
 <script nonce="${nonce}">${script}</script></body></html>`
}
