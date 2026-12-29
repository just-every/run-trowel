import { qualificationSummary } from './lead-view.ts'
import { criterion, definition } from './leads/qualification.ts'
import { e } from './fields.ts'
import { action,date,rows } from './shell.ts'
import type { Workspace } from './workspace.ts'
import type { Detail } from './answers.ts'

export function receipt(w:Workspace,d:Detail,owner:boolean){
 const active=w.current,p=w.page!
 if(!active)return '<p class="sub">No releases yet. Publish to start measuring this page.</p>'
 const live=active.release,check=d.checks,off=active.action==='unpublish'
 const same=live.revision===p.id
 const verified=active.outcome==='verified'
 const reason=check?.served&&check.served!==live.revision?'Read back revision '+e(check.served.slice(0,8)):
   check?.status===null?'Read unavailable':check?'HTTP '+check.status+' · release or digest mismatch':'Awaiting read-back'
 return `<div class="receipt" data-outcome="${e(active.outcome)}" data-leads="${live.id===w.measured?.id?e(w.totals?.leads):''}">
 <b>${off?'Unpublished':same?'Published':'Another revision published'} · ${e(live.revision.slice(0,8))}</b> · ${date(live.publishedAt)}
 <div>${verified?off?'Removal verified':`<b>Verified live</b> · live page read back, exactly the version you published`:
 `<span class="pill amber">Unverified</span> ${reason}`}</div>
 ${check?`<small>Checked ${date(check.checked_at)}</small>`:''}
 ${off?'':`<a href="${e(live.url)}" rel="noreferrer">Live address ↗</a>`}
 ${owner&&((!same||off)&&!verified||same&&!off&&d.report&&!d.experiment?.finished)?action('verify','Check live revision',{releaseId:live.id},true):''}</div>`
}
export function primary(w:Workspace,d:Detail,owner:boolean,tab?:string){
 const live=w.current?.release,p=w.page!
 if(!owner)return '<small>An owner publishes and checks the live page.</small>'
 if(d.waiting)return `<div class="goal">Waiting for ${e(d.waiting.pending)} · ${e(d.waiting.step)}</div>`
 if(d.experiment?.started&&!d.experiment.finished&&d.report)return `<a href="${tab&&tab!=='results'?'/app?revision='+e(p.id)+'&amp;tab=results':''}#test">Review test</a>`
 if(live?.revision===p.id&&w.current?.action!=='unpublish'){
   return action('verify','Check live revision',{releaseId:live.id})
 }
 if(d.staleEvidence)return '<small>Check the latest site read and propose a new revision.</small>'
 return action('publish','Publish and check',{revisionId:p.id,expected:live?.id,operation:crypto.randomUUID()})
}
export function totals(w:Workspace){
 const t=w.totals,r=w.measured
 if(!t||!r)return ''
 const active=w.current?.release.id===r.id?w.current:null
 const older=w.counting?.earlier,since=w.counting?.since
 const old=older?older.visits+older.clicks+older.leads:0
 const metric=(key:keyof typeof t,label:string)=>{
  const val=t[key],note=key==='goals'&&w.goalReceiver==='none'?' aria-describedby="goal-receiver"':''
  return `<div><dt>${label}</dt><dd data-metric="${key}"${note}${val===null?' class="unreported"':''}>${val===null?'Not reported':val.toLocaleString('en-US')}</dd></div>`
 }
 return `<div class="stack"><b>/p/${e(w.page!.slug)} · ${active?'Current release':'Earlier release'} ${e(r.id.slice(0,8))} · revision ${e(r.revision.slice(0,8))}</b>
 <small>Published ${date(r.publishedAt)} · Lifetime counts for this release</small>
 <dl class="metrics" data-release="${e(r.id)}" data-current="${!!active}">
 ${metric('visits','Page views')}${metric('clicks','CTA clicks')}${metric('leads','Form receipts')}${metric('goals','Confirmed goals')}</dl>
 ${w.goalReceiver==='connected'?'':`<small id="goal-receiver">${t.goals===null?'No receiver is connected, so nobody confirms a goal here. That is not a count of zero.':'No receiver is connected now. These goals were confirmed before.'}</small>`}
 <small>Confirmed goals count signed receipts for this release, including late arrivals.${t.goals===0?' None have been recorded yet.':''} Clicks and qualified requests alone cannot confirm completion. These counts do not establish payment.</small>
 ${w.page!.brief.href==='lead'?'<small>Form receipts count measured requests. The Requests list also includes inquiries from people who declined measurement.</small>':''}
 <small>Crawlers, link previews and other machines are left out where they show it. Privacy preferences can limit coverage.</small>
 ${old?`<small>Counts from ${since?'before '+date(since):'earlier versions'} (${old.toLocaleString('en-US')} here) can include machines. Do not compare them with later ones.</small>`:''}
 ${active?.due_at?`<small>Next comparison · ${date(active.due_at)}</small>`:''}</div>`
}
export function testResults(w:Workspace,d:Detail,owner:boolean){
 const x=d.experiment,r=d.report,quality=owner && d.splitQuality
 if(!x)return ''
 const config=x.config,clicks=config.metric==='clicks',leads=config.metric==='leads'
 const arm=(id:string,label:string,counts:NonNullable<Detail['report']>['control'])=>{
  const rev='revisionId' in counts?counts.revisionId:w.history.find(h=>h.release.id===id)?.release.revision
  return `<tr><th>${label} · ${rev?'revision '+e(rev.slice(0,8)):'release '+e(id.slice(0,8))}</th><td>${counts.exposures}</td><td>${leads?counts.assignments:counts.clicks}</td><td>${counts.completions??(clicks?'Unmeasured':'Not reported')}</td></tr>`
 }
 const finished=x.finished,silent=!!r?.reasons.includes('goals_not_reported')
 const choice=d.arm
 return `<section id="test" class="test stack"><h3>${finished?'Finished':x.started?'Counting':'Prepared'} · ${e(config.goal)}</h3>
 ${r?`<table><thead><tr><th>Test</th><th>Exposures</th>${leads?'<th>Assignments</th><th>Accepted inquiries</th>':'<th>CTA clicks</th><th>Confirmed goals</th>'}</tr></thead>
 <tbody>${arm(config.controlReleaseId,'Control',r.control)}${arm(config.treatmentReleaseId,'Treatment',r.treatment)}</tbody></table>
 ${leads?`<p>${r.acceptedInquiries} accepted in total, including ${r.unattributedInquiries} unattributed.
 The rate counts each assignment with an accepted inquiry once.</p>
 ${quality && quality.report ? `<section class="stack"><h4>Split qualification · ${criterion}</h4>
 <p>Mature assignments through ${e(quality.report.cohort.cutoff)} · Decisions as of ${e(quality.asOf)}</p>
 ${[quality.report.cohort.control,quality.report.cohort.treatment].map((arm,i)=>`<div><b>${i?'Treatment':'Control'}</b>
 ${arm.qualified} qualified / ${arm.matureAssignments} mature (${arm.qualifiedRate===null?'no rate':(100*arm.qualifiedRate).toFixed(1)+'%'})
 <small>${arm.unresolved} unresolved (${arm.unresolvedUnavailable} with unavailable evidence), ${arm.ruledOut} ruled out,
 ${arm.noSubmission} without attributed submissions. ${arm.immatureAssignments} immature excluded.</small></div>`).join('')}
 <p>${e(quality.report.cohort.coverage)}</p>
 <p>Attributed submissions across all windows · ${e(quality.asOf)} · Original offer wording: ${quality.report.offerText}</p>
 ${[quality.report.control,quality.report.treatment].map((counts,i)=>`<div><b>${i?'Treatment':'Control'}</b>
 ${qualificationSummary(counts)}<small>${counts.unavailable} unknown due to unavailable evidence</small></div>`).join('')}
 <details><summary>How to read these counts</summary><p>${e(quality.report.coverage)}</p>
 <p>${e(quality.report.interpretation)}</p></details></section>` : ''}
 ${owner && d.qualifications.length===2 ? `<section><h4>Release qualification · ${criterion}</h4>
 <p><b>Qualified</b> means: ${definition}</p>
 ${d.qualifications.map((counts,i)=>`<a href="/app/leads?release=${e(counts.releaseId)}">${i?'Treatment':'Control'} · release ${e(counts.releaseId.slice(0,8))}</a>
 ${qualificationSummary(counts)}`).join('')}
 <small>All inquiries on each release, including outside this test and without measurement.
 Unknown includes erased and expired requests. These counts do not affect the test decision or establish sales.</small></section>` : ''}`:''}
 <p>Minimum sample ${r.reasons.includes('minimum_sample')?'not reached':'reached'} · ${r.minimumSamplePerArm} per arm.
 ${r.decision==='inconclusive'?'Inconclusive.':''} ${e(r.goalCoverage??'')} ${r.reasons.includes('interval_includes_parity')?'The interval includes parity.':''}
 ${r.imbalance.flagged?'Imbalance detected.':''}</p><small>Counts only. No causal claim.</small>
 <p>Assignment window · ${r.assignmentWindowSeconds} seconds. ${r.interval?'95% interval for the difference in '+(clicks?'click':leads?'accepted inquiry':'confirmed goal')+' rates · '+r.interval.lower.toFixed(3)+' to '+r.interval.upper.toFixed(3):silent?'No interval because goals may be missing.':'No interval until both arms have mature assignments.'}</p>
 <details><summary>Test design and coverage</summary><p>${e(config.hypothesis)}</p><p>${e(r.coverage)}</p></details>`:
 `<p>${x.started?'Report unavailable.':'Test has not started.'}</p>`}
 ${finished?.superseded?'Superseded by another release.':finished?`<b>Kept revision ${e(finished.revision.slice(0,8))} · ${date(finished.at)}</b>`:
 owner&&choice&&r&&x.started?.expected?action('finish','Finish test and publish revision '+e(w.page!.id.slice(0,8)),{id:x.id,releaseId:choice,expected:x.started.expected}):''}</section>`
}
export function history(w:Workspace,owner:boolean){
 const live=w.current?.release
 return `<section id="history"><h2>Release history</h2>${w.history.map(({release:r,action:kind,outcome})=>{
 const current=r.id===live?.id
 const controls={expected:live?.id,operation:crypto.randomUUID()}
 return `<div class="item"><b>${date(r.publishedAt)} · ${e(kind)} ${current?'· Current':''}</b>
 <p>Release ${e(r.id.slice(0,8))} · Revision ${e(r.revision.slice(0,8))} · ${e(outcome??'unchecked')}</p>
 <details><summary>Artifact and actor</summary>${rows({Release:e(r.id),Address:e(r.url),Digest:'<code>'+e(r.digest)+'</code>',Actor:e(r.actor),
 'First verified':r.verifiedAt?date(r.verifiedAt):'No verification'})}</details>
 <div class="actions"><a href="/app?revision=${e(r.revision)}">View revision</a>
 ${kind!=='unpublish'?`<a href="/app?revision=${e(r.revision)}&amp;tab=results&amp;release=${e(r.id)}">Release results</a>`:''}
 ${owner&&kind!=='unpublish'?`<a href="/app/leads?release=${e(r.id)}">Release requests</a>`:''}
 ${owner&&live&&kind!=='unpublish'?current?action('unpublish','Unpublish',controls,true):
 r.verifiedAt?action('rollback','Restore and check',{...controls,releaseId:r.id},true):'':''}</div></div>`
 }).join('')||'<p class="item">No releases yet.</p>'}</section>`
}
