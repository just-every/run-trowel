import type { StandingGuard } from '../../../modules/agent-door/index.ts'
import { concealed, Invalid, type Context, type Input } from '../../model.ts'
import { digest } from '../../revisions.ts'
import { latestMark, markColumns, markFor, type Mark } from '../elsewhere.ts'
import { latestQualification } from '../qualification.ts'
import { withinRetention } from '../retention.ts'
import { activeOwner } from '../window.ts'
import { notice } from '../form.ts'
import { asked } from './asked.ts'
import { footer, mailbox, lease, subject, type ReplyMail } from './mail.ts'
import { refused, type Evidence } from './refusal.ts'
import { blockId, findStop, toldWhom, wroteAgain } from '../stops/store.ts'

export interface ReplyAgent {
  sponsor:string
  agentId:string
  operationId:string
  key:string|null
  consent?:string
  suppress?:boolean
  /** May answer inquiries, and so reads what the visitor wrote. */
  reads?:boolean
  recover?:boolean
  mail?:ReplyMail
  /** Settings that keep this installation from answering anybody, by name. */
  missing?:string[]
  /** Set while the call runs on the owner's lasting yes. False once they took it back. */
  standing?:Readonly<StandingGuard>
  /** Who said yes to this exact call here. Empty when nobody was asked. */
  approvers?:string[]
}

export const source = `FROM lead_reply_routes t
  LEFT JOIN lead_receipts r ON r.id=t.lead_id AND r.release_id=t.release_id AND r.synthetic=0
  LEFT JOIN lead_forms f ON f.release_id=r.release_id
  LEFT JOIN tw_releases original ON original.id=f.release_id
  LEFT JOIN tw_routes route ON route.slug=original.slug
  LEFT JOIN tw_releases live ON live.id=route.current_id
  ${latestQualification}
  JOIN lead_reply_namespace n ON n.id=1`

interface Row extends Evidence, Mark {
  email:string|null, capturedAt:string|null, resent:number|null, salt:string, invalid:number, erased:number, retained:number,
  currentId:string|null, live:number, native:number, version:number, decision:string,
  started:number|null, attemptedVersion:number|null,
  callHash:string|null, senderRef:string|null
}

export function disposition(state:string|null, started:number|null, now:number) {
  return state==='sending' && started!==null && started+lease<=now ? 'uncertain' : state ?? 'none'
}

// Only the assessment is missing. Every other ground against an answer comes first in eligibility,
// and nobody is asked again about a request that was ruled out.
const undecided = (eligibility:string, state:string, decision:string) =>
  eligibility==='not_qualified' && state==='none' && decision==='unknown'

// Never put an address, provider identifier, private message or submission ID
// into a tool result, target or policy fact. Only the projection crosses MCP.
export async function selection(db:D1Database, input:Input, sponsor:string, mail?:ReplyMail, recover=false) {
  const now = Date.now()
  const row = await db.prepare(`SELECT r.email,r.captured_at AS capturedAt,r.resent,n.salt,t.invalid,t.lead_id IS NULL AS erased,
      (${withinRetention}) AS retained,route.current_id AS currentId,live.action<>'unpublish' AS live,
      f.notice=? AND original.action<>'unpublish' AS native,
      COALESCE(q.version,0) AS version, COALESCE(q.decision,'unknown') AS decision,
      a.disposition,a.started_at AS started,a.version AS attemptedVersion,a.call_hash AS callHash,
      a.delivery_id AS deliveryId,a.answer_hash AS answerHash,a.attempt,
      a.refused_status AS refusedStatus,a.retry_at AS retryAt,a.provider_id AS providerId,a.sender_ref AS senderRef,${markColumns}
    ${source} LEFT JOIN lead_replies a ON a.lead_id=r.id ${latestMark}
    WHERE t.release_id=? AND t.reference=? AND ${activeOwner}`)
    .bind(new Date(now).toISOString(),notice,input.releaseId,input.replyRef,sponsor).first<Row>()
  if (!row) throw new Invalid('Reply selection unavailable. Check the original release and request.',404)
  const email = !row.invalid && row.retained && row.native ? mailbox(row.email) : null
  const block = email && await blockId(row.salt,email)
  const stop = block ? await findStop(db,block) : null
  const state = row.retained ? disposition(row.disposition,row.started,now) : 'unavailable'
  const retry = recover && row.retained && refused(row)
  const waiting = retry && row.retryAt! > now
  const eligibility = row.erased ? 'erased' : !row.retained ? 'expired' : !email ? 'address_unavailable' :
    stop ? 'suppressed' : state!=='none' && !retry ? 'already_attempted' : row.dealt ? 'dealt_elsewhere' : !row.live ? 'retired' :
    row.decision!=='qualified' ? 'not_qualified' : waiting ? 'backoff' : !mail ? 'sender_unavailable' :
    retry && state==='rejected' ? 'correction_required' : 'eligible'
  const sender = await mail?.fingerprint
  // An answer rests on its inquiry as last sent, the assessment and the sender. Once the inquiry is qualified a newer
  // version of the page does not end it, a page that was taken down does (retired). A record that the request was dealt
  // with elsewhere ends it while it stands.
  const resting = (...page:unknown[]) => digest(JSON.stringify([input.releaseId,input.replyRef,...page,row.version,sender,
    ...(row.resent ? [{resent:row.resent}] : []),...(row.dealt ? [{elsewhere:row.markVersion}] : []),
    ...(row.deliveryId ? [row.salt,row.deliveryId,state,row.retryAt,eligibility] : [])]))
  // Whether a request fits is asked about the page as it stands. Up to v0.1.39 every status named the live release.
  // One an agent still holds counts while that release is live.
  const onPage = await resting(row.currentId)
  const precondition = undecided(eligibility,state,row.decision) ? onPage : await resting()
  const accepted = [precondition,onPage]
  const result = {
    attempt:row.retained ? row.attempt : null,
    retryAfter:retry ? new Date(row.retryAt!).toISOString() : null,
    eligibility, mayPropose:!!mail && undecided(eligibility,state,row.decision),
    precondition, version:row.retained ? row.version : 0,
    decision:row.retained ? row.decision : 'unknown', disposition:state,
    attemptedVersion:row.retained ? row.attemptedVersion : null,
    startedAt:row.retained && row.started!==null ? new Date(row.started).toISOString() : null,
    callHash:row.retained ? row.callHash : null, delivery:'unconfirmed',
    stop:stop && {...stop,wroteAgain:wroteAgain(stop,row.capturedAt!,row.resent)},
    elsewhere:row.retained && row.dealt ? markFor(row) : null,
  }
  return {row,email,block,sender,accepted,result}
}

export async function replyStatus(ctx:Context, input:Input) {
  if (!ctx.replyAgent) throw new Invalid('Reply authority required',403)
  const {sponsor,mail} = ctx.replyAgent
  const {row,email,sender,accepted,result} = await selection(ctx.db,input,sponsor,mail,ctx.replyAgent.recover)
  if (input.checkDelivery===true && mail && email && result.disposition==='accepted' &&
      sender===row.senderRef && row.providerId) {
    result.delivery = await mail.delivery(row.providerId,email)
  }
  // Said whatever the eligibility is, so that nobody qualifies an inquiry first and then learns that nothing can leave.
  // The owner can read the whole mail before anybody sends it: these words stand around the answer.
  const approval = await asked(ctx.db,String(input.replyRef),accepted,ctx.replyAgent.agentId,ctx.origin,Date.now())
  // One question at a time: while the owner has an answer in front of them that a yes would send, nobody proposes another.
  const open = approval?.state==='running' || approval?.state==='waiting' && !approval.outdated
  return {...result,mayPropose:result.mayPropose && !open,approval,sender:{via:mail?.via ?? null,missing:ctx.replyAgent.missing ?? []},mail:{subject,closing:footer}}
}

/** With `proposed`, the owner decides with the answer itself whether the request fits. */
export async function prepared(db:D1Database, input:Input, sponsor:string, mail?:ReplyMail, recover=false, proposed=false) {
  const selected = await selection(db,input,sponsor,mail,recover)
  const {result,row,sender,accepted} = selected
  if (result.stop) {
    throw new Invalid('This person told '+toldWhom(result.stop)+' to stop'+
      (result.stop.stoppedAt ? ' on '+result.stop.stoppedAt.slice(0,10) : '')+', so nothing goes to them from here.'+
      (result.stop.wroteAgain ? ' They wrote in again since. Tell the owner, who decides whether to answer from their own mailbox.' : ''),409)
  }
  if (result.eligibility==='dealt_elsewhere') {
    throw new Invalid('Somebody at the company dealt with this request elsewhere, so nothing goes to this person from here. If that is wrong, an owner takes it back in Requests.',409)
  }
  if (concealed(String(input.text))) throw new Invalid('Remove the invisible characters from the answer')
  const answer = await digest(JSON.stringify([row.salt,input.replyRef,String(input.text).trim().replace(/\s+/g,' ')]))
  const current = input.version===result.version && accepted.includes(String(input.precondition))
  const open = undecided(result.eligibility,result.disposition,result.decision)
  if (current && proposed && result.eligibility==='not_qualified' && !open) {
    throw new Invalid('This request was ruled out, so nobody is asked about an answer. Only the owner changes that, in Requests.',409)
  }
  if (current && proposed && ['eligible','sender_unavailable'].includes(result.eligibility)) {
    throw new Invalid('This request is already qualified. Use trowel.lead.reply.',409)
  }
  if (current && !proposed && open) {
    throw new Invalid('Nobody has decided yet whether this request fits. trowel.lead.propose_reply asks the owner that and shows them your answer in one step.',409)
  }
  if (!current || !(proposed ? open : ['eligible','correction_required','sender_unavailable'].includes(result.eligibility)) ||
      result.disposition==='rejected' && row.answerHash===answer && row.senderRef===sender) {
    throw new Invalid('Reply unavailable, already attempted or superseded. Check lead.reply_status.',409)
  }
  return {...selected,answer}
}
