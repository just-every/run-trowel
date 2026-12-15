import { head,nav,date } from './shell.ts'
import { e,hidden,input } from './fields.ts'
import type { Context, Release } from './model.ts'
import { commands } from './move/index.ts'
import { reviewSource, type Source } from './move/source.ts'
import type { leadCounts } from './move/leads.ts'

function screen(brand:string,title:string,content:string){
 return `${head(title+' · '+brand,'main{max-width:900px}.card p{max-width:70ch}')} ${nav(brand,true,title)}
 <main id="main"><header><h1>${title}</h1></header><article class="stack">${content}</article></main></body></html>`
}
type Audit={capturedAt:string,startUrl:string,issues:{id:string,url:string,code:string}[],recheck?:{auditId:string,issues:{issueId:string,outcome:string}[]}}
export async function checks(ctx:Context,brand:string){
 const audits=await ctx.db.prepare(`SELECT a.receipt_json,p.receipt_json prior FROM trowel_site_audits a LEFT JOIN trowel_site_audits p ON p.id=json_extract(a.receipt_json,'$.recheck.auditId') AND p.site_id=a.site_id ORDER BY a.rowid DESC LIMIT 30`).all<{receipt_json:string,prior:string|null}>()
 const changes=await ctx.db.prepare(`SELECT c.public_url url,c.staged_at at,json_extract(c.plan,'$.after.revision') revision,
 json_extract(x.state,'$.phase') phase FROM tw_changes c LEFT JOIN tw_change_events x ON c.id=x.change_id AND c.seq=x.seq ORDER BY c.rowid DESC LIMIT 30`)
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
export async function releases(ctx:Context,brand:string,requests:boolean,restore:boolean,params:URLSearchParams){
 const before=Number(params.get('before'))||Number.MAX_SAFE_INTEGER
 const list=await ctx.db.prepare(`SELECT r.rowid seq,r.body,r.action,t.current_id=r.id active FROM tw_releases r LEFT JOIN tw_routes t ON r.slug=t.slug
 WHERE r.rowid<? AND r.action!='unpublish' AND (${requests?'1':restore?"json_extract(r.body,'$.verifiedAt') IS NOT NULL AND t.current_id!=r.id":'t.current_id=r.id'})
 ORDER BY r.rowid DESC LIMIT 26`).bind(before).all<{seq:number,body:string,action:string,active:number}>()
 const title=requests?'Requests':restore?'Restore a release':'Retire a page'
 return screen(brand,title,list.results.slice(0,25).map(row=>{
 const r=JSON.parse(row.body) as Release
 return `<div class="spread item"><div><b>${e(new URL(r.url).pathname)}</b> · Release ${e(r.id.slice(0,8))} · Revision ${e(r.revision.slice(0,8))}${row.active?' · Current':''}<p>${date(r.publishedAt)}</p></div>
 <a href="${requests?'/app/leads?release='+e(r.id):'/app?revision='+e(r.revision)+'&amp;tab=checks#history'}">${requests?'Open requests':'Review release history'}</a></div>`
 }).join('')+(list.results.length>25?`<a href="?${restore?'restore&amp;':''}before=${list.results[24].seq}">Older releases</a>`:'')||'<p>No eligible releases.</p>')
}

type MovePlan={planId:string,kind:'source',review:ReturnType<typeof reviewSource>}|{planId:string,kind:'leads',review:ReturnType<typeof leadCounts>}
export async function moveIn(ctx:Context,brand:string,leads:boolean,data?:Record<string,string>){
 const title=leads?'Import exports':'Move in from Unbounce'
 const path='/app/move'+(leads?'?leads':'')
 const plans=await ctx.db.prepare('SELECT campaign,kind,applied_at FROM tw_move_plans WHERE applied_at IS NOT NULL ORDER BY applied_at DESC LIMIT 10')
 .all<{campaign:string,kind:string,applied_at:string}>()
 const recent=plans.results.map(p=>`<p>${e(p.campaign)} · ${e(p.kind)} · ${date(p.applied_at)}</p>`).join('')
 if(!data)return screen(brand,title,`<p>${leads?'Stage a lead CSV separately from native requests. No messages will be sent.':'Bring your own HTML capture. Review the extracted copy before staging. No account connection or publication.'}</p>
 <form method="post" class="stack" action="${path}">${input('campaign','Campaign')}
 ${leads?`${input('namespace','Source namespace')}<div class="pair">${input('sourceId','Source ID column')}${input('email','Email column')}</div>`:
 `${input('url','Original HTTPS URL',null,'url')}<div class="pair">${input('targetPath','Target path')}${input('variant','Variant')}</div>`}
 <label>${leads?'Lead CSV':'Captured HTML'}<textarea name="capture" maxlength="18000" required></textarea></label>
 <small>Small exports only. Keep the encoded form under 64 KB.</small>
 <button>Review import</button></form>${recent?'<h2>Recently staged</h2>'+recent:''}`)
 const {campaign,planId,capture,sourceId,email,namespace,url,variant,targetPath}=data
 if(planId){
  const result=await commands['page.import_apply'](ctx,{campaign,planId,csv:capture}) as {kind:string,staged?:number}
  return screen(brand,'Import staged',`<p>${e(campaign)} · ${result.kind==='leads'?e(result.staged)+' new lead records':'Page capture staged'}. Nothing published.</p>
  <a href="${path}">Review another export</a><a href="/app?new">Start a separate sourced page</a>`)
 }
 const source:Source={provider:'unbounce',pages:[{url,variant,targetPath,html:capture,screenshots:{desktop:null,mobile:null}}],assets:[],history:[],goals:[]}
 const plan=await commands['page.import_plan'](ctx,{campaign,...(leads?{kind:'leads',leads:{csv:capture,namespace,mapping:{sourceId,email}}}:{kind:'source',source})}) as MovePlan
 const summary=plan.kind==='leads'?`<p>${plan.review.total} rows · ${plan.review.eligible} eligible · ${plan.review.duplicates} duplicates · ${plan.review.rejectedCount} rejected</p>
 ${plan.review.rejected.map(r=>`<p>Row ${r.row} · ${e(r.reason)}</p>`).join('')}`:
 plan.review.pages.map(p=>`<p>${e(p.url)} → ${e(p.targetPath)} · ${e(p.variant)}</p><h3>Captured copy</h3>${p.copy.map(line=>`<p>${e(line.text)}</p>`).join('')}
 <h3>Check before rebuilding</h3>${[...p.gaps,...plan.review.gaps].map(g=>`<p>${e(g)}</p>`).join('')}`).join('')
 return screen(brand,'Review import',`<h2>${e(campaign)}</h2>${summary}
 <form method="post" action="${path}" class="actions">${hidden('campaign',campaign)}${hidden('planId',plan.planId)}${leads?hidden('capture',capture):''}
 <button>Stage import</button><a href="${path}">Start over</a></form>`)
}
