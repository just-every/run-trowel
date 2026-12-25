import { e } from '../../fields.ts'
import { approvalState, type SavedApproval } from '../../../modules/agent-door/approvals.ts'
import { latestQualification } from '../qualification.ts'
import { inAgain, stopsFor, wroteAgain, type Stop } from '../stops/store.ts'
import { replyTools } from './asked.ts'
import { somebody, type Decider, type Decision } from './decider.ts'
import { requestTime } from './mail.ts'
import { disposition } from './status.ts'

interface Row {
  id:string, email:string|null, captured_at:string, resent:number, reference:string|null, disposition:string|null, started:number|null, writer:string|null, by_hand:number|null, decision:string|null, elsewhere:number
}
interface Ask { id:string, reference:string, state:string, expires:string, withdrawn:string|null, saved:string, approvals:string }
interface Asked extends Ask { mine:Decision }
/** `open` marks a request that still waits for an answer from here, `unsure` one whose answer may not have gone out. `by` is who wrote an answer, and when. */
export interface Standing { words:string, approval?:string, open?:true, unsure?:true, by?:string }

/** What became of an answer. `then` follows the sentence that says who wrote it and when. */
const mail: Record<string,Standing & {then?:string}> = {
  sending:{words:'An answer is being sent.'},
  accepted:{words:'Answered from here.',then:'The mail service took the answer. Whether it arrived is not known here.'},
  uncertain:{words:'An answer may have gone out.',then:'Do not send it again before you have checked with your mail service.',unsure:true},
  rejected:{words:'The mail service refused the answer, so it did not go out.',open:true},
  rate_limited:{words:'The mail service took no more mail just then, so the answer did not go out.',open:true},
}

/** Where each request stands for the owner, in one sentence: what went out, what waits for them and what is still open. */
export async function standings(db:D1Database, ids:string[], now:number, decides?:Decider): Promise<Standing[]> {
  if (!ids.length) return []
  const {results} = await db.prepare(`SELECT r.id,r.email,r.captured_at,r.resent,t.reference,answer.disposition,answer.started_at AS started,q.decision,
      o.display_name AS writer,answer.agent_id='' AS by_hand,
      EXISTS(SELECT 1 FROM lead_receipts o JOIN lead_replies a ON a.lead_id=o.id AND a.disposition='accepted'
        WHERE lower(o.email)=lower(r.email) AND o.id<>r.id AND o.erased_at IS NULL
          AND a.started_at>=CAST((julianday(r.captured_at)-2440587.5)*86400000 AS INTEGER)) AS elsewhere
    FROM lead_receipts r ${latestQualification}
    LEFT JOIN lead_reply_routes t ON t.lead_id=r.id
    LEFT JOIN lead_replies answer ON answer.lead_id=r.id
    LEFT JOIN oa_operators o ON o.id=answer.sponsor
    WHERE r.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<Row>()
  const {results:held} = await db.prepare(`SELECT p.id,json_extract(p.saved,'$.summary.target.id') AS reference,p.state,p.saved,p.approvals,
      json_extract(p.saved,'$.expires_at') AS expires,json_extract(p.saved,'$.withdrawn') AS withdrawn
    FROM agent_door_approvals p WHERE json_extract(p.saved,'$.tool') IN ${replyTools}
      AND json_extract(p.saved,'$.summary.target.id') IN (SELECT value FROM json_each(?)) ORDER BY p.rowid DESC`)
    .bind(JSON.stringify(results.map(row=>row.reference).filter(Boolean))).all<Ask>()
  const asks:Asked[] = await Promise.all(held.map(async ask=>({...ask,mine:await decides?.(JSON.parse(ask.saved)) ?? {decides:false,reads:false,who:somebody}})))
  const stops = await stopsFor(db,results.map(row=>row.email ?? ''))
  const found = new Map(results.map((row,i)=>[row.id,stand(row,stops[i] ?? null,asks.filter(ask=>ask.reference===row.reference),now)]))
  return ids.map(id=>found.get(id) ?? {words:''})
}

/** Who wrote the answer that went out: an owner by hand, or an agent and whoever gave the yes. */
function author(row:Row, asks:Ask[]) {
  if (row.by_hand) return `${row.writer ?? 'Somebody'} wrote it`
  const ask = asks.find(({state})=>state==='executed')
  if (!ask) return 'An agent wrote it'
  const {principal:{agent}}:SavedApproval = JSON.parse(ask.saved), people = (JSON.parse(ask.approvals) as {name:string}[]).map(({name})=>name)
  return `The agent ${agent.name} wrote it${people.length ? ` and ${people.join(' and ')} approved it` : ''}`
}

function stand(row:Row, stop:Stop|null, asks:Asked[], now:number): Standing {
  const sent = mail[disposition(row.disposition,row.started,now)]
  // Two owners read the same list, so each sees who has dealt with a person.
  if (sent?.then) {
    const by = `${author(row,asks)}, ${requestTime(new Date(row.started!).toISOString())}`
    return {...sent.unsure && {unsure:true},by,words:`${sent.words} ${by}. ${sent.then}`}
  }
  if (sent && !sent.open) return sent
  if (stop) return {words:'This person does not want to be written to. No answer goes out from here.'+
    (wroteAgain(stop,row.captured_at,row.resent) ? ' '+inAgain : '')}
  if (row.decision==='ruled_out') return {words:'Ruled out. No answer goes out from here.'}
  if (sent) return sent
  const at = (ask:Ask) => ask.withdrawn ? 'refused' : approvalState(ask.state,ask.expires,now)
  // Only somebody who may read the approval gets the link. For anybody else its page says that it does not exist.
  const link = (ask:Asked) => ask.mine.reads ? {approval:ask.id} : {}
  const waiting = asks.find(ask=>at(ask)==='pending')
  if (waiting) return {words:waiting.mine.decides ? 'An answer waits for your decision.' :
    `An answer waits for the decision of ${waiting.mine.who}. You can still answer yourself.`,...link(waiting),open:true}
  if (row.elsewhere) return {words:'An answer went to this address after this request, for another request of theirs.'}
  if (asks[0] && at(asks[0])==='rejected') return {words:'Open. An answer was declined, and none has gone out from here.',...link(asks[0]),open:true}
  return {words:'Open. No answer has gone out from here.',open:true}
}

export const standingLine = ({words,approval}:Standing) => words &&
  `<p><b>${e(words)}</b>${approval ? ` <a href="/agents/approvals/${encodeURIComponent(approval)}">See the answer</a>` : ''}</p>`
