import { correction, stopsFor } from './stops/store.ts'
import { disposition } from './reply/status.ts'
import { standings } from './reply/standing.ts'
import { sentWith } from './reply/service.ts'
import { latestMark, markColumns, type Mark } from './elsewhere.ts'
import { colleagues } from './elsewhere-view.ts'
import { carriedAssessment, latestQualification, qualificationQuery, refreshAssessments, type QualificationCounts } from './qualification.ts'
import { field, Invalid, type Context } from '../model.ts'
import { release } from '../publishing.ts'
import { expire } from './delivery.ts'
import { confirmation, confirmationPrefix, currentAttempt, latestEvent, optedIn, status } from './state.ts'
import { checkDeadline, currentCheck } from './checks.ts'
import { activeOwner, currentWindow, generation, validVersion, type CheckWindow } from './window.ts'
import { eraseLead, expireLeads, retentionDeadline, withinRetention } from './retention.ts'

export async function inbox(ctx: Context, releaseId: string, page: number, receipt: string | null = null) {
  const publication = await release(ctx, releaseId)
  await expireLeads(ctx)
  const now = Date.parse(ctx.now)
  const pageQuery = ctx.db.prepare(`SELECT r.id,r.email,r.captured_at AS capturedAt,r.resent,${correction},r.marketing,r.question,r.telephone,r.answer_history AS history,
      t.reference AS replyRef,t.invalid,answer.disposition,answer.started_at AS replyStarted,
      answer.attempt AS replyAttempt,answer.version AS replyVersion,answer.delivery_id AS replyId,answer.provider_id AS providerId,answer.sender_ref AS senderRef,${markColumns},
      q.version,q.decision,q.reopened,q.recorded_at AS recordedAt,
      CASE WHEN NOT ${carriedAssessment} THEN r.assessment_ref END AS assessmentRef,
      q.agent_id AS agentId,q.sponsor,q.fit,q.follow_up AS followUp,q.basis,
      ${status} AS delivery, ${confirmation} AS confirmation, CASE WHEN a.event_key GLOB '${confirmationPrefix}*'
        THEN substr(a.event_key, length('${confirmationPrefix}')+1) ELSE a.id END AS attempt,
      a.started_at AS started, c.reference, c.outcome AS checked, ${checkDeadline} AS expires,
      (${currentCheck}) AS currentCheck, ${generation} AS generation,
      c.verifier, c.checked_at AS checkedAt,
      ${latestEvent} AS latest, a.actor, d.endpoint, r.delivery_id AS deliveryId, (${optedIn}) AS available
    FROM lead_receipts r ${latestQualification} ${latestMark} ${currentAttempt}
    LEFT JOIN lead_reply_routes t ON t.lead_id=r.id
    LEFT JOIN lead_replies answer ON answer.lead_id=r.id
    LEFT JOIN lead_checks c ON c.attempt=CASE WHEN a.event_key GLOB '${confirmationPrefix}*'
      THEN CAST(substr(a.event_key,length('${confirmationPrefix}')+1) AS INTEGER) ELSE a.id END
    LEFT JOIN lead_destinations d ON d.release_id=r.release_id AND d.id=r.destination_id
    WHERE r.release_id=? AND r.erased_at IS NULL AND r.synthetic=0 AND ${withinRetention}
      AND (? IS NULL OR r.id=?)
    ORDER BY r.captured_at DESC,r.id LIMIT 51 OFFSET ?`)
    .bind(now, now, ctx.requestReceiver ?? null, releaseId, ctx.now, receipt, receipt, (page-1)*50)
  type Row = Mark & {id:string,email:string,capturedAt:string,resent:number,corrected:number,marketing:number,question:string|null,telephone:string|null,delivery:string,
      replyRef:string|null,invalid:number,disposition:string|null,replyStarted:number|null,
      replyAttempt:number|null,replyVersion:number|null,replyId:string|null,providerId:string|null,senderRef:string|null,
      assessmentRef:string|null,agentId:string|null,sponsor:string|null,fit:string|null,followUp:string|null,basis:string|null,
      version:number|null,decision:'qualified'|'ruled_out'|'unknown'|null,recordedAt:number|null,history:string,reopened:number|null,
      confirmation:string|null,attempt:number|string|null,latest:number|null,started:string|null,actor:string|null,
      generation:number,currentCheck:number|null,reference:string|null,checked:string|null,expires:number|null,verifier:string|null,checkedAt:string|null,
      endpoint:string|null,deliveryId:string|null,available:number|null}
  // A correction must appear in the current row and release totals together.
  const read = () => ctx.db.batch<Row | QualificationCounts | CheckWindow | {gone:number}>([
    pageQuery,qualificationQuery(ctx,releaseId),ctx.db.prepare(currentWindow),
    ctx.db.prepare('SELECT COUNT(*) AS gone FROM lead_receipts WHERE release_id=? AND synthetic=0 AND erased_at IS NOT NULL').bind(releaseId)
  ])
  let snapshot = await read()
  if (await refreshAssessments(ctx, (snapshot[0]!.results as Row[]).slice(0,50))) snapshot = await read()
  const results = snapshot[0]!.results as Row[]
  const counts = snapshot[1]!.results[0] as QualificationCounts | undefined
  const window = snapshot[2]!.results[0] as CheckWindow
  const {gone} = snapshot[3]!.results[0] as {gone:number}
  const visible = results.slice(0,50)
  const stops = await stopsFor(ctx.db,visible.map(row=>row.email ?? ''))
  const stand = await standings(ctx,visible.map(row=>row.id),now)
  const [people,services] = await Promise.all([colleagues(ctx),Promise.all(visible.map(row=>sentWith(row,ctx.answers?.mail)))])
  const erased = receipt!==null && !visible.length && !!await ctx.db.prepare('SELECT 1 FROM lead_receipts WHERE release_id=? AND id=? AND erased_at IS NOT NULL')
    .bind(releaseId,receipt).first()
  return { counts, gone, window, now, people, publication: publication.body, more: results.length > 50, erased,
    results:visible.map((row,i)=>({...row,standing:stand[i]!,service:services[i]!,stop:stops[i] ?? null,suppressed:!!stops[i],reply:disposition(row.disposition,row.replyStarted,now)})) }
}

/** The newest inquiries of every page and release in one list. Each opens in its own release. */
export const latestLimit = 50
export async function latestInquiries(ctx: Context) {
  await expireLeads(ctx)
  const { results } = await ctx.db.prepare(`SELECT r.id,r.email,r.question,r.telephone,r.answer_history AS history,r.resent,r.captured_at AS capturedAt,r.release_id AS releaseId,l.slug
    FROM lead_receipts r JOIN tw_releases l ON l.id=r.release_id
    WHERE r.erased_at IS NULL AND r.synthetic=0 AND r.email IS NOT NULL AND ${withinRetention}
    ORDER BY r.captured_at DESC,r.id LIMIT ${latestLimit}`).bind(ctx.now)
    .all<{ id: string, email: string, question: string | null, telephone: string | null, history: string, resent: number, capturedAt: string, releaseId: string, slug: string }>()
  const stops = await stopsFor(ctx.db, results.map(row => row.email))
  const stand = await standings(ctx, results.map(row => row.id), Date.parse(ctx.now))
  return results.map((row, i) => ({ ...row, standing: stand[i]!, stopped: !!stops[i] }))
}

export async function reconcile(ctx: Context, form: URLSearchParams, action: 'record'|'delegate'|'withdraw') {
  const fields = ['releaseId','id','attempt','latest','generation','windowVersion',action==='withdraw'?'reference':'outcome']
  if (!form.has('generation') || !form.has('windowVersion')) throw new Invalid('Reopen Requests to check the current delegation.',409)
  if (form.size !== fields.length || fields.some(name => !form.get(name))) throw new Invalid('Check confirmation')
  const input = Object.fromEntries(form)
  const releaseId = field(input, 'releaseId', 128)
  const id = field(input, 'id', 128)
  const valid = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
  if (!validVersion(input.generation) || !validVersion(input.windowVersion) ||
      !valid(input.attempt) || !valid(input.latest) ||
      action!=='withdraw' && !['received','not_received'].includes(input.outcome)) throw new Invalid('Check processor outcome')

  // Compare both the uncertain attempt and the head of the history. An old
  // form must never decide a new retry, even on the same delivery ID.
  // Withdrawal invalidates every open decision form for this receipt.
  // Only staging depends on the displayed company setting. Changing it
  // must never block a withdrawal of the exact reference.
  const withdrawing = action==='withdraw'
  const eligible = `FROM lead_receipts r ${currentAttempt}
    JOIN lead_destinations d ON d.release_id=r.release_id AND d.id=r.destination_id
    ${action==='delegate' ? 'CROSS JOIN ('+currentWindow+') w' : ''}
    WHERE r.release_id=? AND r.id=? AND r.erased_at IS NULL AND r.delivery_id IS NOT NULL
      AND ${activeOwner} AND ${generation}=?
      AND ${withinRetention} ${withdrawing ? '' : 'AND '+optedIn}
      AND a.release_id=r.release_id AND a.id=? AND a.outcome='uncertain' AND ${latestEvent}=?
      ${action==='delegate' ? 'AND w.version=?' : ''}`
  const args = [releaseId,id,ctx.actor,Number(input.generation),ctx.now,...(withdrawing ? [] : [ctx.requestReceiver ?? null]),
    Number(input.attempt),Number(input.latest),...(action==='delegate' ? [Number(input.windowVersion)] : [])]
  const now = Date.parse(ctx.now)
  let save: D1PreparedStatement
  const batch = [expire(ctx,releaseId,id,now)]
  if (withdrawing) {
    save = ctx.db.prepare(`DELETE FROM lead_checks WHERE reference=? AND attempt IN
      (SELECT a.id ${eligible}) RETURNING attempt`).bind(input.reference,...args)
  } else if (action==='delegate') {
    // A second, contradictory check freezes both decisions until the owner
    // withdraws the check and verifies again. Never refresh an old reference.
    save = ctx.db.prepare(`INSERT INTO lead_checks
        (attempt,latest,reference,verifier,checked_at,expires_at,outcome)
      SELECT a.id,?,?,?,?,MIN(?+w.hours*3600000,${retentionDeadline}),? ${eligible}
      ON CONFLICT(attempt) DO UPDATE SET outcome='conflict'
        WHERE lead_checks.outcome<>excluded.outcome
      RETURNING attempt`).bind(Number(input.latest),'check-'+crypto.randomUUID(),ctx.actor,ctx.now,
        now,input.outcome,...args)
  } else {
    // A contradictory direct decision must also block the pending agent.
    batch.push(ctx.db.prepare(`UPDATE lead_checks SET outcome='conflict'
      WHERE outcome<>? AND attempt IN (SELECT a.id ${eligible})`).bind(input.outcome,...args))
    save = ctx.db.prepare(`INSERT INTO lead_attempts
        (release_id,lead_id,event_key,actor,started_at,expires_at,outcome)
      SELECT r.release_id,r.id,? || a.id,?,?,0,? ${eligible}
        AND NOT EXISTS (SELECT 1 FROM lead_checks c WHERE c.attempt=a.id
          AND (c.outcome<>? OR NOT (${currentCheck})))
      RETURNING id`).bind(confirmationPrefix,ctx.actor,ctx.now,input.outcome==='received'?'delivered':'rejected',
        ...args,input.outcome,now)
  }
  const results = await ctx.db.batch([...batch,save])
  if (!results.at(-1)!.results.length) throw new Invalid('Confirmation unavailable. Reopen Requests and check the latest attempt and receiver.', 409)
  return releaseId
}

export async function eraseFromInbox(ctx: Context, input: Record<string,string>) {
  const releaseId = field(input, 'releaseId', 128)
  await eraseLead(ctx, releaseId, field(input, 'id', 128))
  return releaseId
}
