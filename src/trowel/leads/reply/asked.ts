import { approvalState } from '../../../modules/agent-door/approvals.ts'
import { otherDealtWith } from '../elsewhere.ts'

/** Lets an agent try again after the mail service refused an answer. */
export const recoveryScope = 'trowel:lead:recover'

export const askedStates = ['waiting', 'declined', 'running', 'approved', 'refused', 'expired', 'uncertain'] as const

const states: Record<string, typeof askedStates[number]> = {
  pending:'waiting', rejected:'declined', executing:'running', executed:'approved',
  refused:'refused', expired:'expired', uncertain:'uncertain',
}
/** The tools whose approval page holds an answer to one inquiry. */
export const replyTools = "('trowel.lead.reply','trowel.lead.propose_reply')"
export type OtherAnswer = 'accepted' | 'uncertain' | 'dealt_elsewhere'
/** What the person behind request `r` got since it came, for another request of theirs. Null when that is nothing known here. */
export const otherAnswer = `(SELECT CASE WHEN MAX(a.disposition='accepted') THEN 'accepted' WHEN MAX(a.disposition IN ('sending','uncertain')) THEN 'uncertain'
    WHEN ${otherDealtWith} THEN 'dealt_elsewhere' END
  FROM lead_receipts o JOIN lead_replies a ON a.lead_id=o.id WHERE lower(o.email)=lower(r.email) AND o.id<>r.id AND o.erased_at IS NULL
    AND a.started_at>=CAST((julianday(r.captured_at)-2440587.5)*86400000 AS INTEGER))`
const iso = (value:string|null) => value===null || Number.isNaN(Date.parse(value)) ? null : new Date(value).toISOString()

interface Row {
  id:string, state:string, expires:string, asked:string|null, agent:string|null, withdrawn:string|null,
  precondition:string|null, text:string|null, declinedAt:string|null, reason:string|null, code:string|null
}

/** Which of these requests have an answer in front of the owner. */
export async function proposedFor(db:D1Database, references:string[], now:number) {
  const {results} = await db.prepare(`SELECT json_extract(p.saved,'$.summary.target.id') AS reference,p.state,json_extract(p.saved,'$.expires_at') AS expires
    FROM agent_door_approvals p WHERE p.state='pending' AND json_extract(p.saved,'$.withdrawn') IS NULL AND json_extract(p.saved,'$.tool') IN ${replyTools}
      AND json_extract(p.saved,'$.summary.target.id') IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(references)).all<{reference:string,state:string,expires:string}>()
  return new Set(results.filter(row=>approvalState(row.state,row.expires,now)==='pending').map(row=>row.reference))
}

/** The answer a person was asked about for this inquiry, or null when nobody was. One that waits comes before
 * older ones. The reason of a no is that person's text, so only the agent that asked reads it. */
export async function asked(db:D1Database, replyRef:string, accepted:string[], agentId:string, origin:string, now:number) {
  const {results} = await db.prepare(`SELECT p.id,p.state,json_extract(p.saved,'$.expires_at') AS expires,log.at AS asked,
      json_extract(p.saved,'$.principal.agent.id') AS agent,json_extract(p.saved,'$.withdrawn') AS withdrawn,
      json_extract(p.saved,'$.args.precondition') AS precondition,json_extract(p.saved,'$.args.text') AS text,
      json_extract(p.saved,'$.declined.at') AS declinedAt,json_extract(p.saved,'$.declined.reason') AS reason,
      json_extract(p.result,'$.code') AS code
    FROM agent_door_approvals p LEFT JOIN agent_door_audit log ON log.id=json_extract(p.saved,'$.decision_id')
    WHERE json_extract(p.saved,'$.tool') IN ${replyTools} AND json_extract(p.saved,'$.summary.target.id')=?
    ORDER BY p.rowid DESC LIMIT 50`).bind(replyRef).all<Row>()
  const all = results.map(row=>({...row,
    state:row.state==='pending' && row.withdrawn ? 'refused' as const : states[approvalState(row.state,row.expires,now)] ?? 'uncertain' as const}))
  const row = all.find(row=>row.state==='waiting') ?? all[0]
  if (!row) return null
  const {state} = row, yours = row.agent===agentId
  return {
    state, yours, url:origin+'/agents/approvals/'+row.id, askedAt:iso(row.asked), expiresAt:iso(row.expires),
    ...(state==='waiting' && {outdated:!accepted.includes(String(row.precondition)),...(row.text!==null && {text:row.text})}),
    ...(state==='declined' && {declinedAt:iso(row.declinedAt),...(yours && row.reason && {reason:row.reason})}),
    ...(state==='refused' && {code:row.code ?? row.withdrawn ?? 'refused'}),
  }
}
