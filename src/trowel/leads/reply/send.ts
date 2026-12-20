import { Invalid, type Context, type Input } from '../../model.ts'
import { digest } from '../../revisions.ts'
import { notice } from '../form.ts'
import { retainedNow } from '../retention.ts'
import { activeOwner } from '../window.ts'
import { commitOnce } from './checkpoint.ts'
import { lease } from './mail.ts'
import { prepared, source } from './status.ts'

// Domain verification can take time. Require the door's still-running admission
// at the same policy revision in the claim, including an approved execution.
const admitted = `EXISTS (
  SELECT 1 FROM agent_door_audit log
  JOIN agent_door_state s ON s.id=1
  JOIN agent_door_agents g ON g.id=log.agent AND g.sponsor=json_extract(log.row,'$.sponsor.id')
  JOIN bs_settings b ON b.singleton=1
  WHERE log.agent=? AND g.sponsor=? AND g.revoked=0 AND b.stopped=0 AND s.local_paused=0
    AND json_extract(log.row,'$.operation_id')=? AND json_extract(log.row,'$.outcome')='running'
    AND json_extract(log.row,'$.tool')='trowel.lead.reply'
    AND json_extract(log.row,'$.resource.id')=t.reference
    AND json_extract(log.row,'$.revision')=json_extract(s.envelope,'$.revision')
    AND json_extract(s.envelope,'$.paused')=0 AND json_extract(s.envelope,'$.exp')>unixepoch('subsec')
    AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=g.id)
    AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?)
) `

export async function reply(ctx:Context, input:Input) {
  const agent = ctx.replyAgent
  if (!agent?.key || !agent.consent) throw new Invalid('Delegated reply authority required',403)
  const {sponsor,agentId,operationId,mail} = agent
  const {row,email,sender,block} = await prepared(ctx.db,input,sponsor,mail)
  if (!mail || !sender || !await mail.verified()) return {disposition:'sender_unavailable',delivery:'unconfirmed'}
  if (!email || !block) throw new Invalid('Address unavailable',409)

  const hash = await digest(agent.key)
  const now = Date.now(), id = crypto.randomUUID()
  // One durable claim per original receipt across keys, assessment edits,
  // restarts, sponsor changes and timeouts. A lease expiry never unlocks it.
  const claim = ctx.db.prepare(`INSERT INTO lead_replies
      (lead_id,version,operation_id,sponsor,agent_id,call_hash,started_at,delivery_id,sender_ref,disposition)
    SELECT r.id,q.version,?,?,?,?,?,?,?,'sending' ${source}
    WHERE t.release_id=? AND t.reference=? AND t.invalid=0 AND r.email=? AND r.erased_at IS NULL
      AND f.notice=? AND original.action<>'unpublish' AND live.action<>'unpublish' AND route.current_id=?
      AND q.criterion='fit-v1' AND q.version=? AND q.decision='qualified' AND ${retainedNow}
      AND n.salt=? AND NOT EXISTS (SELECT 1 FROM lead_reply_suppressions WHERE digest=?)
      AND ${activeOwner} AND ${admitted}
    ON CONFLICT DO NOTHING`)
    .bind(operationId,sponsor,agentId,hash,now,id,sender,input.releaseId,input.replyRef,email,notice,row.currentId,
      input.version,row.salt,block,sponsor,agentId,sponsor,operationId,agent.consent)
  await commitOnce(ctx.db,claim,'Reply authority or request changed. Check lead.reply_status.')

  const outcome = Date.now()-now < lease/2 ? await mail.send(id,email,input.text as string)
    : {disposition:'uncertain',providerId:null}
  const saved = await ctx.db.prepare(`UPDATE lead_replies SET disposition=?, provider_id=?
    WHERE delivery_id=? AND disposition='sending' AND started_at>? RETURNING disposition`)
    .bind(outcome.disposition,outcome.providerId,id,Date.now()-lease).first<string>('disposition')
  return {disposition:saved ?? 'uncertain',delivery:'unconfirmed'}
}
