import { head,nav,date } from './shell.ts'
import { e,hidden,input } from './fields.ts'
import type { Context, Release } from './model.ts'
import { latestInquiries, latestLimit } from './leads/inbox.ts'
import { noticePanel } from './leads/notices/view.ts'
import { requestTime } from './leads/reply/mail.ts'
import { wrote } from './lead-view.ts'
import { standingLine } from './leads/reply/standing.ts'
import { answerAction } from './leads/reply/answer-view.ts'
import { commands } from './move/index.ts'
import { reviewSource, type Source } from './move/source.ts'
import { eraseImported, importedLeads, type leadCounts } from './move/leads.ts'

function screen(brand:string,title:string,content:string){
 return `${head(title+' · '+brand,'main{max-width:900px}.card p{max-width:70ch}')} ${nav(brand,true,title)}
 <main id="main"><header><h1>${title}</h1></header><article class="stack">${content}</article></main></body></html>`
}
const download=`<p><a href="/app/contacts.csv">Download all contacts (CSV)</a> · Requests from here and imported leads. Contacts from here expire after 30 days or sooner.
 Keep a copy only as long as you told people you would, and delete anyone you erase here from it too.</p>`
type Audit={capturedAt:string,startUrl:string,issues:{id:string,url:string,code:string}[],recheck?:{auditId:string,issues:{issueId:string,outcome:string}[]}}
export async function checks(ctx:Context,brand:string){
 const audits=await ctx.db.prepare(`SELECT a.receipt_json,p.receipt_json prior FROM trowel_site_audits a LEFT JOIN trowel_site_audits p ON p.id=json_extract(a.receipt_json,'$.recheck.auditId') AND p.site_id=a.site_id ORDER BY json_extract(a.receipt_json,'$.capturedAt') DESC,a.rowid DESC LIMIT 30`).all<{receipt_json:string,prior:string|null}>()
 const changes=await ctx.db.prepare(`SELECT c.public_url url,c.staged_at at,json_extract(c.plan,'$.after.revision') revision,
 json_extract(x.state,'$.phase') phase FROM tw_changes c LEFT JOIN tw_change_events x ON c.id=x.change_id AND c.seq=x.seq ORDER BY c.staged_at DESC,c.rowid DESC LIMIT 30`)
 .all<{url:string,at:string,revision:string,phase:string|null}>()
 return screen(brand,'Site checks',`<h2>Recorded crawls</h2>${audits.results.map(row=>{
 const a=JSON.parse(row.receipt_json) as Audit
 const old:Audit|null=row.prior?JSON.parse(row.prior):null
 return `<section class="item stack"><h3>${e(a.startUrl)}</h3><small>${date(a.capturedAt)}</small>
 ${a.issues.map(i=>`<p>${e(i.url)} · ${e(i.code.replaceAll('_',' '))}</p>`).join('')||'No issues found in this sample.'}
 ${a.recheck?.issues.map(i=>{
 const issue=old?.issues.find(f=>f.id===i.issueId)
 return `<p>${issue&&old?e(issue.url)+' · '+e(issue.code.replaceAll('_',' '))+' · first checked '+date(old.capturedAt):e(i.issueId)} <span class="pill">${i.outcome==='resolved'?'Resolved':e(i.outcome)}</span></p>`
 }).join('')||''}</section>`
 }).join('')||'<p>No crawls recorded. This view shows saved checks for verified sites.</p>'}
 <h2>Site changes</h2>${changes.results.map(c=>`<div class="item"><a href="/app?revision=${e(encodeURIComponent(c.revision))}&amp;tab=changes">${e(c.url)}</a> · ${e(c.phase??'staged')} · ${date(c.at)}</div>`).join('')||'<p>No changes staged.</p>'}`)
}
// Who wrote, across every page. Without it the owner opens each release to find out.
async function newest(ctx:Context){
 const list=await latestInquiries(ctx)
 return `<h2>Newest requests</h2>${list.map(row=>`<div class="spread item"><div><b>${e(row.email)}</b>${row.stopped?' <span class="pill amber">Do not contact</span>':''}<p>/p/${e(row.slug)} · ${e(requestTime(row.capturedAt))}</p>${wrote(row)}${standingLine(row.standing)}</div>
 <p class="actions">${answerAction(row,row.releaseId)}<a href="/app/leads?release=${e(encodeURIComponent(row.releaseId))}&amp;receipt=${e(encodeURIComponent(row.id))}">Open</a></p></div>`).join('')||'<p>No requests here. Contacts expire after 30 days or sooner.</p>'}
 ${list.length===latestLimit?`<p>These are the newest ${latestLimit}. The download has all of them.</p>`:''}`
}
export async function releases(ctx:Context,brand:string,requests:boolean,restore:boolean,params:URLSearchParams){
 const at="json_extract(r.body,'$.publishedAt')"
 const list=await ctx.db.prepare(`SELECT r.rowid seq,r.body,r.action,t.current_id=r.id active FROM tw_releases r LEFT JOIN tw_routes t ON r.slug=t.slug
 WHERE coalesce((${at},r.rowid)<(SELECT ${at},r.rowid FROM tw_releases r WHERE r.rowid=?),1) AND r.action!='unpublish' AND (${requests?'1':restore?"json_extract(r.body,'$.verifiedAt') IS NOT NULL AND t.current_id!=r.id":'t.current_id=r.id'})
 ORDER BY ${at} DESC,r.rowid DESC LIMIT 26`).bind(Number(params.get('before'))||null).all<{seq:number,body:string,action:string,active:number}>()
 const title=requests?'Requests':restore?'Restore a release':'Retire a page'
 return screen(brand,title,(requests?(params.has('before')?'':await noticePanel(ctx)+await newest(ctx))+download+'<h2>By page and release</h2>':'')+(list.results.slice(0,25).map(row=>{
 const r=JSON.parse(row.body) as Release
 return `<div class="spread item"><div><b>${e(new URL(r.url).pathname)}</b> · Release ${e(r.id.slice(0,8))} · Revision ${e(r.revision.slice(0,8))}${row.active?' · Current':''}<p>${date(r.publishedAt)}</p></div>
 <a href="${requests?'/app/leads?release='+e(r.id):'/app?revision='+e(r.revision)+'&amp;tab=checks#history'}">${requests?'Open requests':'Review release history'}</a></div>`
 }).join('')+(list.results.length>25?`<a href="?${restore?'restore&amp;':''}before=${list.results[24].seq}">Older releases</a>`:'')||'<p>No eligible releases.</p>'))
}

type MovePlan={planId:string,kind:'source',review:ReturnType<typeof reviewSource>}|{planId:string,kind:'leads',review:ReturnType<typeof leadCounts>}
// The owner's own lookup. A match shows where and when somebody wrote before the move.
async function lookup(ctx:Context,email:string){
 const found=await importedLeads(ctx,email)
 return `<h2>${e(email)}</h2>${found.map(row=>`<div class="item"><b>${e(row.name??'No name in the file')}</b><p>${e(row.campaign)} · submitted ${e(row.submitted??'at an unknown time')} · from ${e(row.namespace)}, imported ${date(row.imported)}</p></div>`).join('')||'<p>No imported lead has this address. Requests received here are under Requests.</p>'}
 ${found.length?`<form method="post" action="/app/move?leads">${hidden('erase',email)}<button class="secondary">Erase this person from imported leads</button></form>
 <small>This cannot be undone. No later file brings this address back.</small>`:''}`
}
export async function moveIn(ctx:Context,brand:string,leads:boolean,data?:Record<string,string>){
 const title=leads?'Import exports':'Move in from another tool'
 const path='/app/move'+(leads?'?leads':'')
 const plans=await ctx.db.prepare('SELECT campaign,kind,applied_at FROM tw_move_plans WHERE applied_at IS NOT NULL ORDER BY applied_at DESC LIMIT 10')
 .all<{campaign:string,kind:string,applied_at:string}>()
 const recent=plans.results.map(p=>`<p>${e(p.campaign)} · ${e(p.kind)} · ${date(p.applied_at)}</p>`).join('')
 const find=leads?`<form method="post" class="stack" action="${path}"><h2>Find an imported lead</h2>${input('find','Email address',data?.find,'email')}<button class="secondary">Find</button></form>`:''
 if(leads&&data?.erase)return screen(brand,title,`<p>${await eraseImported(ctx,data.erase)} imported records erased.</p>${find}`)
 if(leads&&data?.find)return screen(brand,title,await lookup(ctx,data.find)+find)
 if(!data)return screen(brand,title,`${find}${leads?download+'<h2>Import a file</h2>':''}<p>${leads?'Stage a lead CSV separately from native requests. No messages will be sent.':'Bring your own HTML capture. Review the extracted copy before staging. No account connection or publication.'}</p>
 <form method="post" class="stack" action="${path}">${input('campaign','Campaign')}
 ${leads?`${input('namespace','Source namespace')}<div class="pair">${input('sourceId','Source ID column',null,'text',false)}${input('email','Email column')}</div>
 <div class="pair">${input('createdAt','Submitted time column',null,'text',false)}${input('name','Name column',null,'text',false)}</div>
 <small>Without an ID column, email and submitted time identify each lead.</small>`:
 `${input('provider','Old product')}${input('url','Original HTTPS URL',null,'url')}<div class="pair">${input('targetPath','Target path')}${input('variant','Variant')}</div>`}
 <label>${leads?'Lead CSV':'Captured HTML'}<textarea name="capture" maxlength="480000" required></textarea></label>
 <small>${leads?'Paste the whole file, header line included.':'One page at a time. Your agent can bring many at once.'}</small>
 <button>Review import</button></form>${recent?'<h2>Recently staged</h2>'+recent:''}`)
 const {campaign,planId,capture,sourceId,email,name,createdAt,namespace,provider,url,variant,targetPath}=data
 if(planId){
  const result=await commands['page.import_apply'](ctx,{campaign,planId,csv:capture}) as {kind:string,staged?:number}
  return screen(brand,'Import staged',`<p>${e(campaign)} · ${result.kind==='leads'?e(result.staged)+' new lead records':'Page capture staged'}. Nothing published.</p>
  <a href="${path}">Review another export</a><a href="/app?new">Start a separate sourced page</a>`)
 }
 const source:Source={provider,pages:[{url,variant,targetPath,html:capture,screenshots:{desktop:null,mobile:null}}],assets:[],history:[],goals:[]}
 const plan=await commands['page.import_plan'](ctx,{campaign,...(leads?{kind:'leads',leads:{csv:capture,namespace,mapping:{sourceId:sourceId||null,email,name:name||null,createdAt:createdAt||null}}}:{kind:'source',source})}) as MovePlan
 const summary=plan.kind==='leads'?`<p>${plan.review.total} rows · ${plan.review.eligible} eligible · ${plan.review.duplicates} duplicates · ${plan.review.rejectedCount} rejected${plan.review.erased?` · ${plan.review.erased} erased earlier and left out`:''}</p>
 ${plan.review.rejected.map(r=>`<p>Row ${r.row} · ${e(r.reason)}</p>`).join('')}`:
 plan.review.pages.map(p=>`<p>${e(p.url)} → ${e(p.targetPath)} · ${e(p.variant)}</p><h3>Captured copy</h3>${p.copy.map(line=>`<p>${e(line.text)}</p>`).join('')}
 <h3>Check before rebuilding</h3>${[...p.gaps,...plan.review.gaps].map(g=>`<p>${e(g)}</p>`).join('')}`).join('')
 return screen(brand,'Review import',`<h2>${e(campaign)}</h2>${summary}
 <form method="post" action="${path}" class="actions">${hidden('campaign',campaign)}${hidden('planId',plan.planId)}${leads?hidden('capture',capture):''}
 <button>Stage import</button><a href="${path}">Start over</a></form>`)
}
