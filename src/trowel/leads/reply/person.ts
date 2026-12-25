import { e } from '../../fields.ts'
import { wrote } from '../../lead-view.ts'
import { stopsFor, toldWhom } from '../stops/store.ts'
import { withinRetention } from '../retention.ts'
import { replyTools } from './asked.ts'
import { requestTime } from './mail.ts'

interface Row {
  approval:string, state:string, release:string, url:string|null, lead:string|null, email:string|null, capturedAt:string,
  question:string|null, telephone:string|null, others:number, answered:number, also:string, went:'accepted'|'uncertain'|'sending'|null
}
interface Other { at:string, question:string|null, telephone:string|null }

/** Who sent a request and what they wrote, for the approval page of an answer to it. The approval itself is readable
 * outside this installation, so it holds none of this. It is read here, when the signed-in owner opens the page. */
async function people(db:D1Database, approval:string, now:string) {
  const {results} = await db.prepare(`WITH held AS (SELECT r.id,r.release_id,r.email,r.captured_at,r.question,r.telephone FROM lead_receipts r
      WHERE r.synthetic=0 AND r.erased_at IS NULL AND ${withinRetention})
    SELECT p.id AS approval,p.state,t.release_id AS release,r.id AS lead,r.email,r.captured_at AS capturedAt,own.disposition AS went,
      r.question,r.telephone,json_extract(page.body,'$.url') AS url,
      (SELECT count(*) FROM held o WHERE lower(o.email)=lower(r.email) AND o.id<>r.id) AS others,
      (SELECT count(*) FROM held o JOIN lead_replies a ON a.lead_id=o.id AND a.disposition IN ('accepted','uncertain','sending')
        WHERE lower(o.email)=lower(r.email) AND o.id<>r.id) AS answered,
      (SELECT json_group_array(json_object('at',captured_at,'question',question,'telephone',telephone)) FROM
        (SELECT o.captured_at,o.question,o.telephone FROM held o WHERE lower(o.email)=lower(r.email) AND o.id<>r.id
          AND (o.question IS NOT NULL OR o.telephone IS NOT NULL) ORDER BY o.captured_at DESC LIMIT 5)) AS also
    FROM agent_door_approvals p
    JOIN lead_reply_routes t ON t.reference=json_extract(p.saved,'$.summary.target.id')
    LEFT JOIN tw_releases page ON page.id=t.release_id
    LEFT JOIN held r ON r.id=t.lead_id AND r.release_id=t.release_id
    LEFT JOIN lead_replies own ON own.lead_id=r.id AND own.disposition IN ('accepted','uncertain','sending')
    WHERE (p.id=? OR p.state='pending') AND json_extract(p.saved,'$.tool') IN ${replyTools}
    ORDER BY p.id<>?,p.rowid DESC LIMIT 100`).bind(now,approval,approval).all<Row>()
  const stops = await stopsFor(db,results.map(row=>row.email ?? ''))
  return new Map(results.map((row,i)=>[row.approval,{...row,stop:row.email ? stops[i]! : null}]))
}

function said({state,release,url,lead,email,capturedAt,question,telephone,others,answered,also,went,stop}:Row & {stop:Parameters<typeof toldWhom>[0]|null}) {
  if (!lead || !email) return `<div class="notice" data-request-person><p>The contact of this request is erased or has expired.${state==='pending' ? ' A yes sends nothing.' : ''}</p></div>`
  const more = others ? `<p><b>${others===1 ? 'One other request came' : others+' other requests came'} from this address.</b> ${
    answered ? 'An answer already went to '+(answered===1 ? 'one of them.' : answered+' of them.') : (others===1 ? 'It was not answered from here.' : 'None of them was answered from here.')}</p>${
    (JSON.parse(also) as Other[]).map(row=>`<p>They also wrote, ${e(requestTime(row.at))}:</p>${wrote(row,'class="words"')}`).join('')}` : ''
  return `<div class="notice" data-request-person><h2>Who asked</h2><p class="target">${e(email)}</p>
    <p>Sent ${e(requestTime(capturedAt))}${url ? ' on '+e(url) : ''}</p>
    ${question || telephone ? wrote({question,telephone},'class="words"') : '<p>They left their email address only.</p>'}
    ${state==='pending' && went ? `<p><b>${went==='accepted' ? 'This request already has an answer, sent from Requests.' : 'An answer to this request may have gone out already.'} A yes sends nothing.</b> Decline this one, so that it no longer waits.</p>` : ''}
    ${more}${stop ? `<p><b>They told ${e(toldWhom(stop))} to stop. A yes sends nothing.</b></p>` : ''}
    <p class="meta">Only you see this. It is not part of the approval. It stays in <a href="/app/leads?release=${e(encodeURIComponent(release))}&amp;receipt=${e(lead)}">Requests</a> after your decision, until you erase it there or it expires.</p></div>`
}

/** Puts the person above each answer on the page: the one it is about and the ones it offers to tick beside it. */
export async function showPeople(db:D1Database, response:Response, approval:string, now:string) {
  const found = await people(db,approval,now)
  if (!found.size) return response
  let current = approval
  return new HTMLRewriter()
    .on('input[data-also]',{element(box) { current = /\/approvals\/([^/]+)\//.exec(box.getAttribute('data-also')!)?.[1] ?? '' }})
    .on('[data-approval-summary]',{element(summary) {
      const row = found.get(current)
      if (row) summary.before(said(row),{html:true})
    }}).transform(response)
}
