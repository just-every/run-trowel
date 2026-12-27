import { returning } from '../write.ts'
import { Invalid, type Context, type Input } from '../model.ts'
import { requestKey } from './form.ts'
import { activeOwner, validVersion } from './window.ts'
import { retainedNow, withinRetention } from './retention.ts'

export const criterion = 'fit-v1'
export const definition = 'The business verified that the stated need fits the offer and the requester wants follow-up. Rule out only if either condition is known to be false. Otherwise leave unknown.'

export const coverage = 'All native inquiries by original release, including outside the split. Unknown includes expired, erased and unassessed requests. No sales or experiment attribution.'

export const latestQualification = `LEFT JOIN lead_qualifications q ON q.lead_id=r.id
  AND q.version=(SELECT MAX(version) FROM lead_qualifications WHERE lead_id=r.id)`

// Before 0056 a resend could replace the answers without consuming the reference.
// Reject it even before the first read, both when resolving an approval and at the insert.
export const carriedAssessment = "(r.resent>0 AND r.confirmed_change IS NULL AND r.answer_history='[]')"
const currentAssessment = `r.assessment_ref=? AND NOT ${carriedAssessment}`

// Renew only visible references, using the same zero marker as a disputed resend.
// Even if another reader won, reread the answers and reference together.
export async function refreshAssessments(ctx: Context, rows: {id:string,assessmentRef:string|null}[]) {
  const ids = rows.filter(row => !row.assessmentRef).map(row => row.id)
  if (!ids.length) return false
  await ctx.db.prepare(`UPDATE lead_receipts AS r SET assessment_ref='fit-' || lower(hex(randomblob(16))),confirmed_change=0
    WHERE r.id IN (SELECT value FROM json_each(?)) AND r.synthetic=0 AND r.erased_at IS NULL
      AND ${carriedAssessment} AND ${withinRetention} AND ${activeOwner}`)
    .bind(JSON.stringify(ids),ctx.now,ctx.qualificationAgent?.sponsor ?? ctx.actor).run()
  return true
}

export const decisions = ['qualified','ruled_out','unknown'] as const
export const findings = ['yes','no','unknown'] as const
export const bases = ['requester_reply','company_record','unverified'] as const

type Evidence = {
  fit: typeof findings[number]
  followUp: typeof findings[number]
  basis: typeof bases[number]
}

// The manager must make an explicit decision and attest to both findings.
// Neither the presence of a request nor anything in delivery is evidence.
export function supportsDecision(input: Input) {
  const { fit, followUp, basis } = input.evidence as Evidence
  if (basis === 'unverified' && (fit !== 'unknown' || followUp !== 'unknown')) return false
  if (fit === 'no' || followUp === 'no') return input.decision === 'ruled_out'
  if (fit === 'yes' && followUp === 'yes') return input.decision === 'qualified'
  return input.decision === 'unknown'
}

export function assessmentHead(db: D1Database, input: Input, now: string, sponsor: string) {
  return db.prepare(`SELECT r.release_id AS releaseId,
      COALESCE(q.version,0) AS version, COALESCE(q.decision,'unknown') AS decision,
      CASE WHEN q.version IS NULL OR q.reopened THEN 'none' WHEN q.agent_id IS NULL THEN 'owner' ELSE 'agent' END AS recordedBy
    FROM lead_receipts r ${latestQualification}
    WHERE r.release_id=? AND ${currentAssessment} AND r.synthetic=0 AND r.erased_at IS NULL
      AND ${withinRetention} AND ${activeOwner}`)
    .bind(input.releaseId,input.assessmentRef,now,sponsor)
    .first<{releaseId:string,version:number,decision:string,recordedBy:string}>()
}

export async function assessment(ctx: Context, input: Input) {
  if (!ctx.qualificationAgent) throw new Invalid('Qualification authority required',403)
  const row = await assessmentHead(ctx.db,input,ctx.now,ctx.qualificationAgent.sponsor)
  if (!row) throw new Invalid('Assessment unavailable. A decision or changed answers give the inquiry a new reference. Read lead.requests again and use the one it shows now.',404)
  return { criterion, definition, ...row }
}

// One compare-and-append for the signed-in owner and delegated decisions.
// Even clearing to unknown advances the head. Never rebase an approval.
async function record(ctx: Context, releaseId: string, reference: string, version: number, decision: string, evidence?: Evidence, resent = 0) {
  const agent = evidence ? ctx.qualificationAgent : undefined
  if (evidence && !agent) throw new Invalid('Qualification authority required',403)
  const saved = await returning<{version:number}>(ctx, ctx.db.prepare(`INSERT INTO lead_qualifications
      (lead_id,version,criterion,decision,recorded_at,sponsor,agent_id,operation_id,fit,follow_up,basis)
    SELECT r.id,?,?,?,?,?,?,?,?,?,?
    FROM lead_receipts r ${latestQualification}
    WHERE r.release_id=? AND ${agent ? currentAssessment : 'r.id=?'} AND r.synthetic=0 AND r.erased_at IS NULL
      AND ${withinRetention} AND COALESCE(q.version,0)=? ${agent ? '' : 'AND r.resent=?'}
      AND COALESCE(q.decision,'unknown')<>? AND ${activeOwner}
    RETURNING version`)
    .bind(version+1,criterion,decision,Date.parse(ctx.now),agent?.sponsor ?? ctx.actor,
      agent?.agentId ?? null,agent?.operationId ?? null,evidence?.fit ?? null,evidence?.followUp ?? null,evidence?.basis ?? null,
      releaseId,reference,ctx.now,version,...agent ? [] : [resent],decision,agent?.sponsor ?? ctx.actor))
  if (!saved) throw new Invalid('Request unavailable or decision unchanged. Reopen Requests before correcting.',409)
  return saved.version
}

/** The owner's own decision, made by saying yes to an answer that asked for it. No agent and no evidence stand beside
 * it, as with one made in Requests. It writes nothing once anybody has decided or answered. */
export function approvedFit(db: D1Database, releaseId: string, replyRef: string, version: number, owner: string, now: number) {
  return db.prepare(`INSERT INTO lead_qualifications(lead_id,version,criterion,decision,recorded_at,sponsor)
    SELECT r.id,?,?,'qualified',?,? FROM lead_reply_routes t
    JOIN lead_receipts r ON r.id=t.lead_id AND r.release_id=t.release_id ${latestQualification}
    WHERE t.release_id=? AND t.reference=? AND r.synthetic=0 AND r.erased_at IS NULL AND ${retainedNow}
      AND COALESCE(q.version,0)=? AND COALESCE(q.decision,'unknown')='unknown' AND ${activeOwner}
      AND NOT EXISTS (SELECT 1 FROM lead_replies WHERE lead_id=r.id)`)
    .bind(version+1,criterion,now,owner,releaseId,replyRef,version,owner)
}

export async function qualifyByAgent(ctx: Context, input: Input) {
  if (input.criterion !== criterion || !supportsDecision(input)) throw new Invalid('Check fit-v1 evidence')
  const version = await record(ctx,input.releaseId as string,input.assessmentRef as string,
    input.version as number,input.decision as string,input.evidence as Evidence)
  // A replay is a historical acknowledgement. Only a fresh read shows current state.
  return { status:'recorded', version }
}

export async function qualify(ctx: Context, form: URLSearchParams) {
  const fields = ['releaseId','id','version','criterion','decision']
  if (form.has('resent')) fields.push('resent')
  const resent = form.get('resent') ?? '0'
  const { releaseId, id, version, decision } = Object.fromEntries(form)
  if (form.size !== fields.length || fields.some(key => !form.get(key)) ||
      !requestKey.test(releaseId) || !/^[a-f0-9]{64}$/.test(id) ||
      !validVersion(version) || !validVersion(resent) || form.get('criterion') !== criterion ||
      !decisions.some(value=>value===decision)) throw new Invalid('Check qualification')

  await record(ctx,releaseId,id,Number(version),decision,undefined,Number(resent))
  return releaseId
}

export interface QualificationCounts {
  releaseId: string
  total: number
  qualified: number
  ruledOut: number
  unknown: number
}

// Count all accepted native inquiries, even after contact erasure. Only
// retained evidence under this definition can move a receipt out of unknown.
export function qualificationQuery(ctx: Context, id: string) {
  return ctx.db.prepare(`
    WITH decisions AS (
      SELECT f.release_id, r.id, CASE WHEN r.erased_at IS NULL AND ${withinRetention}
        AND q.criterion=? THEN q.decision END AS decision
      FROM lead_forms f LEFT JOIN lead_receipts r ON r.release_id=f.release_id AND r.synthetic=0
      ${latestQualification}
      WHERE f.release_id=?
    )
    SELECT release_id AS releaseId, COUNT(id) AS total,
      COUNT(CASE WHEN decision='qualified' THEN 1 END) AS qualified,
      COUNT(CASE WHEN decision='ruled_out' THEN 1 END) AS ruledOut,
      COUNT(id)-COUNT(CASE WHEN decision IN ('qualified','ruled_out') THEN 1 END) AS unknown
    FROM decisions GROUP BY release_id`).bind(ctx.now,criterion,id)
}

export async function qualificationCounts(ctx: Context, releaseId: string, compare?: string) {
  const ids = compare === undefined ? [releaseId] : [releaseId,compare]
  const rows = await ctx.db.batch<QualificationCounts>(ids.map(id => qualificationQuery(ctx,id)))
  return rows.flatMap(row => row.results)
}

export async function qualification(ctx: Context, input: Input) {
  const { releaseId, compareReleaseId } = input
  if (typeof releaseId !== 'string' || !requestKey.test(releaseId) ||
      compareReleaseId !== undefined && (typeof compareReleaseId !== 'string' ||
        !requestKey.test(compareReleaseId) || compareReleaseId === releaseId)) throw new Invalid('Select distinct releases')
  const releases = await qualificationCounts(ctx,releaseId,compareReleaseId)
  if (releases.length !== (compareReleaseId ? 2 : 1)) throw new Invalid('Request form unavailable',404)
  // The agent door knows a row by its id. Without one, totals that moved would end an approved read.
  return { criterion, definition, releases: releases.map(row => ({ id: row.releaseId, ...row })), coverage }
}
