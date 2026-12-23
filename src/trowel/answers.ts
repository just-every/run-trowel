import { experimentQualification } from './experiments/qualification.ts'
import { qualificationCounts } from './leads/qualification.ts'
import { Invalid,type Context,type Observation } from './model.ts'
import type { Evidence } from './observations/evidence.ts'
import { findExperiment } from './experiments/store.ts'
import { localReport } from './experiments/report.ts'
import { revision, staleEvidence } from './revisions.ts'
import type { Workspace } from './workspace.ts'

type Match={body:string,revision:string|null,slug:string|null,position:number|null,live:string|null,action:string|null,outcome:string|null,counting:number,waiting:string|null}
export async function listAnswers(ctx:Context,params:URLSearchParams){
 const window=params.get('window')||'',answered=params.has('answered')
 const offset=Number(params.get('offset')||0)
 if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)throw new Invalid('Invalid offset')
 const periods=await ctx.db.prepare(`SELECT DISTINCT json_extract(body,'$.start')||'/'||json_extract(body,'$.end') period
   FROM tw_observations WHERE json_type(body,'$.siteRead') IS NULL ORDER BY period DESC LIMIT 100`).all<{period:string}>()
 const {results}=await ctx.db.prepare(`WITH ranked AS (
   SELECT id,slug,json_extract(body,'$.observation.id') obs,
    row_number() OVER(PARTITION BY json_extract(body,'$.observation.id'),slug ORDER BY json_extract(body,'$.createdAt') DESC,rowid DESC) n
   FROM tw_revisions
 )
 SELECT o.body,r.id revision,r.slug,json_extract(ev.body,'$.metrics.averagePosition') position,
   json_extract(l.body,'$.revision') live,l.action,
   EXISTS(SELECT 1 FROM tw_experiments x JOIN tw_releases z
     ON z.id IN (json_extract(x.config,'$.controlReleaseId'),json_extract(x.config,'$.treatmentReleaseId'))
     WHERE x.started IS NOT NULL AND x.finished IS NULL AND json_extract(z.body,'$.revision')=r.id) counting,
   (SELECT outcome FROM tw_checks WHERE release_id=l.id ORDER BY julianday(checked_at) DESC,id DESC LIMIT 1) outcome,
   (SELECT json_extract(x.state,'$.route.waitingFor') FROM tw_changes c JOIN tw_change_events x ON x.change_id=c.id AND x.seq=c.seq
    WHERE json_extract(c.plan,'$.after.revision')=r.id AND json_extract(x.state,'$.phase')='reserved' AND c.active=1 LIMIT 1) waiting
 FROM tw_observations o LEFT JOIN ranked r ON r.obs=o.id AND
   (r.n=1 OR r.id=?4 OR r.id=(SELECT json_extract(cur.body,'$.revision') FROM tw_routes rt
     JOIN tw_releases cur ON cur.id=rt.current_id WHERE rt.slug=r.slug))
 LEFT JOIN tw_search_evidence ev ON ev.id=o.id
 LEFT JOIN tw_routes t ON t.slug=r.slug LEFT JOIN tw_releases l ON l.id=t.current_id
 WHERE (?1='' OR (json_type(o.body,'$.siteRead') IS NULL AND json_extract(o.body,'$.start')||'/'||json_extract(o.body,'$.end')=?1))
 AND (?2=0 OR r.id IS NOT NULL)
 ORDER BY o.rowid DESC,r.slug,(r.id=json_extract(l.body,'$.revision')) DESC,r.n LIMIT 51 OFFSET ?3`).bind(window,Number(answered),offset,params.get('revision')).all<Match>()
 return {window,answered,offset,more:results.length>50,periods:periods.results.map(r=>r.period),
   matches:results.slice(0,50).map(({body,...row})=>({...row,o:JSON.parse(body) as Observation}))}
}
export type Answers=Awaited<ReturnType<typeof listAnswers>>

export async function details(ctx:Context,w:Workspace,owner:boolean){
 const page=w.page!
 const previous=page.previous?(await revision(ctx,page.previous)).body:null
 const position=await ctx.db.prepare("SELECT json_extract(body,'$.metrics.averagePosition') position FROM tw_search_evidence WHERE id=?")
   .bind(page.observation.id).first<number>('position')
 const samples=await ctx.db.prepare(`SELECT a.body FROM tw_search_evidence a JOIN tw_search_evidence o ON a.site=o.site
 WHERE o.id=? AND json_extract(a.body,'$.kind')='answer'
 AND json_extract(a.body,'$.scope.query')=json_extract(o.body,'$.scope.query')
 ORDER BY a.captured DESC LIMIT 12`).bind(page.observation.id).all<{body:string}>()
 const checks=w.current?await ctx.db.prepare(`SELECT checked_at,status,digest,
   (SELECT json_extract(body,'$.revision') FROM tw_releases WHERE slug=?1 AND json_extract(body,'$.digest')=tw_checks.digest ORDER BY json_extract(body,'$.publishedAt') DESC,rowid DESC LIMIT 1) served
   FROM tw_checks WHERE release_id=?2 ORDER BY julianday(checked_at) DESC,id DESC LIMIT 1`).bind(page.slug,w.current.release.id)
   .first<{checked_at:string,status:number|null,digest:string|null,served:string|null}>():null
 const test=await ctx.db.prepare(`SELECT x.id,r.id arm FROM tw_experiments x JOIN tw_releases r
 ON r.id IN (json_extract(x.config,'$.controlReleaseId'),json_extract(x.config,'$.treatmentReleaseId'))
 WHERE json_extract(r.body,'$.revision')=? ORDER BY x.finished IS NULL DESC,json_extract(x.prepared,'$.at') DESC,x.rowid DESC LIMIT 1`).bind(page.id).first<{id:string,arm:string}>()
 const experiment=test?await findExperiment(ctx,test.id):null
 const measurement=experiment?.config.measurement
 const report=experiment?.started&&measurement?.source==='local'?await localReport(ctx,experiment.id,measurement.assignmentWindowSeconds,measurement.minimumSamplePerArm, experiment.config.metric, measurement.treatmentPercent, !!experiment.finished):null
 const qualifications=owner && experiment?.config.metric==='leads' ?
  await qualificationCounts(ctx,experiment.config.controlReleaseId,experiment.config.treatmentReleaseId) : []
 const splitQuality=owner && experiment?.started && experiment.config.metric==='leads' ?
  await experimentQualification(ctx,{id:experiment.id}) : null
 const waiting=owner?await ctx.db.prepare(`SELECT json_extract(x.state,'$.route.waitingFor') pending,json_extract(x.state,'$.route.step') step
  FROM tw_changes c JOIN tw_change_events x ON x.change_id=c.id AND x.seq=c.seq
  WHERE json_extract(c.plan,'$.after.revision')=? AND json_extract(x.state,'$.phase')='reserved' AND c.active=1 LIMIT 1`)
  .bind(page.id).first<{pending:string,step:string}>():null
 return {splitQuality,qualifications,previous,position,checks,experiment,arm:test?.arm,report,waiting,staleEvidence:await staleEvidence(ctx,page),
  samples:samples.results.map(s=>JSON.parse(s.body) as Evidence)}
}
export type Detail=Awaited<ReturnType<typeof details>>
