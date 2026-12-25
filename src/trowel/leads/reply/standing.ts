import { e } from '../../fields.ts'
import type { Context } from '../../model.ts'
import { approvalState, type ApprovalMark, type SavedApproval } from '../../../modules/agent-door/approvals.ts'
import { latestMark, markColumns, markWords, type Mark } from '../elsewhere.ts'
import { latestQualification } from '../qualification.ts'
import { passedOn } from '../state.ts'
import { inAgain, stopsFor, wroteAgain, type Stop } from '../stops/store.ts'
import { otherAnswer, replyTools, type OtherAnswer } from './asked.ts'
import { nobody, type Decider } from './decider.ts'
import { requestTime } from './mail.ts'
import { refused, type Evidence } from './refusal.ts'
import { stale } from './stale.ts'
import { disposition } from './status.ts'

interface Row extends Evidence, Mark {
  id:string, email:string|null, captured_at:string, resent:number, reference:string|null, started:number|null, operation:string|null, agent:string|null, writer:string|null, by_hand:number|null, decision:string|null, other:OtherAnswer|null, passed:number
}
interface Ask { id:string, reference:string, state:string, expires:string, withdrawn:string|null, saved:string, approvals:string }
/** `open` marks a request that still waits for an answer, `writable` one that the owner can answer from here, `unsure` one
 * whose answer may not have gone out. `by` is who wrote an answer, and when. */
export interface Standing { words:string, approval?:string, open?:true, writable?:true, unsure?:true, by?:string }

/** What became of an answer. `then` follows the sentence that says who wrote it and when. */
const mail: Record<string,Standing & {then?:string}> = {
  sending:{words:'An answer is being sent.'},
  accepted:{words:'Answered from here.',then:'The mail service took the answer. Whether it arrived is not known here.'},
  uncertain:{words:'An answer may have gone out.',then:'Do not send it again before you have checked with your mail service.',unsure:true},
  rejected:{words:'The mail service refused the answer, so it did not go out.',open:true},
  rate_limited:{words:'The mail service took no more mail just then, so the answer did not go out.',open:true},
}

/** Where each request stands for the owner, in one sentence: what went out, what waits for them and what is still open. */
export async function standings({db,decides,answers}:Pick<Context,'db'|'decides'|'answers'>, ids:string[], now:number): Promise<Standing[]> {
  if (!ids.length) return []
  const {results} = await db.prepare(`SELECT r.id,r.email,r.captured_at,r.resent,t.reference,answer.disposition,answer.started_at AS started,answer.operation_id AS operation,q.decision,
      answer.provider_id AS providerId,answer.refused_status AS refusedStatus,answer.retry_at AS retryAt,answer.answer_hash AS answerHash,answer.delivery_id AS deliveryId,answer.attempt,
      o.display_name AS writer,(SELECT name FROM agent_door_agents WHERE id=answer.agent_id) AS agent,answer.agent_id='' AS by_hand,
      ${otherAnswer} AS other,${passedOn} AS passed,${markColumns}
    FROM lead_receipts r ${latestQualification} ${latestMark}
    LEFT JOIN lead_reply_routes t ON t.lead_id=r.id
    LEFT JOIN lead_replies answer ON answer.lead_id=r.id
    LEFT JOIN oa_operators o ON o.id=answer.sponsor
    WHERE r.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<Row>()
  const {results:held} = await db.prepare(`SELECT p.id,json_extract(p.saved,'$.summary.target.id') AS reference,p.state,p.saved,p.approvals,
      json_extract(p.saved,'$.expires_at') AS expires,json_extract(p.saved,'$.withdrawn') AS withdrawn
    FROM agent_door_approvals p WHERE json_extract(p.saved,'$.tool') IN ${replyTools}
      AND json_extract(p.saved,'$.summary.target.id') IN (SELECT value FROM json_each(?)) ORDER BY p.rowid DESC`)
    .bind(JSON.stringify(results.map(row=>row.reference).filter(Boolean))).all<Ask>()
  const [stops,ended] = await Promise.all([stopsFor(db,results.map(row=>row.email ?? '')),
    stale(db,held.filter(ask=>at(ask,now)==='pending'),answers?.forAgents)])
  const mine = async (ask:Ask) => await decides?.(JSON.parse(ask.saved),JSON.parse(ask.approvals)) ?? nobody
  const found = new Map(await Promise.all(results.map(async (row,i)=>
    [row.id,await stand(row,stops[i] ?? null,held.filter(ask=>ask.reference===row.reference),ended,now,mine)] as const)))
  return ids.map(id=>found.get(id) ?? {words:''})
}

const at = (ask:Ask, now:number) => ask.withdrawn ? 'refused' : approvalState(ask.state,ask.expires,now)

/** Who wrote the answer that went out: an owner by hand, or an agent and whoever gave the yes. */
function author(row:Row, asks:Ask[]) {
  if (row.by_hand) return `${row.writer ?? 'Somebody'} wrote it`
  // Only the approval this very answer went out on. Another one can have failed before, or a rule needed none.
  const yes = asks.find(({saved})=>{ const {principal,decision_id}:SavedApproval = JSON.parse(saved); return (principal.operationId ?? decision_id)===row.operation })
  const people = new Map((JSON.parse(yes?.approvals ?? '[]') as ApprovalMark[]).map(mark=>[mark.person,mark.name]))
  return `${row.agent ? 'The agent '+row.agent : 'An agent'} wrote it${people.size ? ` and ${[...people.values()].join(' and ')} approved it` : ''}`
}

const still = {open:true,writable:true} as const

async function stand(row:Row, stop:Stop|null, asks:Ask[], ended:Set<string>, now:number, mine:(ask:Ask)=>ReturnType<Decider>): Promise<Standing> {
  const state = disposition(row.disposition,row.started,now), sent = mail[state]
  // Not an answer that went out from here, and never shown as one.
  if (row.dealt && state!=='accepted' && state!=='sending') return {words:`Dealt with elsewhere. ${markWords(row)}`+
    (state==='uncertain' ? ' An answer from here may have gone out as well.' : '')+
    (stop ? ' This person does not want to be written to.' : '')}
  // Two owners read the same list, so each sees who has dealt with a person.
  if (sent?.then) {
    const by = `${author(row,asks)}, ${requestTime(new Date(row.started!).toISOString())}`
    return {...sent.unsure && {unsure:true},by,words:`${sent.words} ${by}. ${sent.then}`}
  }
  if (sent && !sent.open) return sent
  if (stop) return {words:'This person does not want to be written to. No answer goes out from here.'+
    (wroteAgain(stop,row.captured_at,row.resent) ? ' '+inAgain : '')}
  if (row.decision==='ruled_out') return {words:'Ruled out. No answer goes out from here.'}
  // Only somebody who may read the approval gets the link. For anybody else its page says that it does not exist.
  const link = async (ask:Ask) => (await mine(ask)).reads ? {approval:ask.id} : {}
  const waiting = asks.find(ask=>at(ask,now)==='pending')
  if (waiting) {
    const {decides,who} = await mine(waiting), whose = decides ? 'your decision' : 'the decision of '+who
    return {words:(sent ? sent.words+' ' : '')+(ended.has(waiting.id)
      ? `Open. An answer waits for ${whose}, but what it rests on has changed since, so a yes sends nothing. Decline it, so that it no longer waits.`
      : `${sent ? 'Another' : 'An'} answer waits for ${whose}.`),...await link(waiting),...still}
  }
  if (sent) return refused(row) ? {...sent,...still} : {...sent,words:sent.words+' It cannot be sent again from here.'}
  if (row.passed) return {words:'Passed on to another company, which confirmed receipt. No answer has gone out from here.',writable:true}
  if (row.other==='dealt_elsewhere') return {words:'Open. Somebody dealt with another request from this address elsewhere. If that settled this one too, open the request and record it there as well.',...still}
  // The other answer may not have been about this request, so it stays open until somebody says so.
  if (row.other) return {words:`Open. An answer ${row.other==='accepted' ? 'went' : 'may have gone'} to this address after this request, for another request of theirs. If that settled this one too, open the request and record it as dealt with elsewhere.`,...still}
  if (row.how) return {words:`Open. ${markWords(row)} The form came again since with something else, and no answer to that has gone out from here.`,...still}
  if (asks[0] && at(asks[0],now)==='rejected') return {words:'Open. An answer was declined, and none has gone out from here.',...await link(asks[0]),...still}
  return {words:'Open. No answer has gone out from here.',...still}
}

export const standingLine = ({words,approval}:Standing) => words &&
  `<p><b>${e(words)}</b>${approval ? ` <a href="/agents/approvals/${encodeURIComponent(approval)}">See the answer</a>` : ''}</p>`
