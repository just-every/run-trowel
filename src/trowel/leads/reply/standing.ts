import { approvalState } from '../../../modules/agent-door/approvals.ts'
import { latestQualification } from '../qualification.ts'
import { stopsFor } from '../stops/store.ts'
import { replyTools } from './asked.ts'
import { disposition } from './status.ts'

interface Row {
  id:string, email:string|null, reference:string|null, disposition:string|null, started:number|null, decision:string|null, elsewhere:number
}
interface Ask { id:string, reference:string, state:string, expires:string, withdrawn:string|null }
export interface Standing { words:string, approval?:string }

const mail: Record<string,string> = {
  sending:'An answer is being sent.',
  accepted:'Answered from here. The mail service took the answer. Whether it arrived is not known here.',
  uncertain:'An answer may have gone out. Do not send it again before you have checked with your mail service.',
  rejected:'The mail service refused the answer, so it did not go out.',
  rate_limited:'The mail service took no more mail just then, so the answer did not go out.',
}

/** Where each request stands for the owner, in one sentence: what went out, what waits for them and what is still open. */
export async function standings(db:D1Database, ids:string[], now:number): Promise<Standing[]> {
  if (!ids.length) return []
  const {results} = await db.prepare(`SELECT r.id,r.email,t.reference,answer.disposition,answer.started_at AS started,q.decision,
      EXISTS(SELECT 1 FROM lead_receipts o JOIN lead_replies a ON a.lead_id=o.id AND a.disposition='accepted'
        WHERE lower(o.email)=lower(r.email) AND o.id<>r.id AND o.erased_at IS NULL
          AND a.started_at>=CAST((julianday(r.captured_at)-2440587.5)*86400000 AS INTEGER)) AS elsewhere
    FROM lead_receipts r ${latestQualification}
    LEFT JOIN lead_reply_routes t ON t.lead_id=r.id
    LEFT JOIN lead_replies answer ON answer.lead_id=r.id
    WHERE r.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<Row>()
  const {results:asks} = await db.prepare(`SELECT p.id,json_extract(p.saved,'$.summary.target.id') AS reference,p.state,
      json_extract(p.saved,'$.expires_at') AS expires,json_extract(p.saved,'$.withdrawn') AS withdrawn
    FROM agent_door_approvals p WHERE json_extract(p.saved,'$.tool') IN ${replyTools}
      AND json_extract(p.saved,'$.summary.target.id') IN (SELECT value FROM json_each(?)) ORDER BY p.rowid DESC`)
    .bind(JSON.stringify(results.map(row=>row.reference).filter(Boolean))).all<Ask>()
  const stops = await stopsFor(db,results.map(row=>row.email ?? ''))
  const found = new Map(results.map((row,i)=>[row.id,stand(row,!!stops[i],asks.filter(ask=>ask.reference===row.reference),now)]))
  return ids.map(id=>found.get(id) ?? {words:''})
}

function stand(row:Row, stopped:boolean, asks:Ask[], now:number): Standing {
  const state = disposition(row.disposition,row.started,now)
  if (mail[state]) return {words:mail[state]}
  if (stopped) return {words:'This person does not want to be written to. No answer goes out from here.'}
  if (row.decision==='ruled_out') return {words:'Ruled out. No answer goes out from here.'}
  const at = (ask:Ask) => ask.withdrawn ? 'refused' : approvalState(ask.state,ask.expires,now)
  const waiting = asks.find(ask=>at(ask)==='pending')
  if (waiting) return {words:'An answer waits for your decision.',approval:waiting.id}
  if (row.elsewhere) return {words:'An answer went to this address after this request, for another request of theirs.'}
  if (asks[0] && at(asks[0])==='rejected') return {words:'Open. An answer was declined, and none has gone out from here.',approval:asks[0].id}
  return {words:'Open. No answer has gone out from here.'}
}

export const standingLine = ({words,approval}:Standing) => words &&
  `<p><b>${words}</b>${approval ? ` <a href="/agents/approvals/${encodeURIComponent(approval)}">See the answer</a>` : ''}</p>`
