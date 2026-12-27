import { e } from '../../fields.ts'
import { wrote } from '../../lead-view.ts'
import { dealtWith } from '../elsewhere.ts'
import { latestQualification } from '../qualification.ts'
import { stopsFor, toldWhom, type Stop } from '../stops/store.ts'
import { withinRetention } from '../retention.ts'
import { replyTools } from './asked.ts'
import { requestTime, type ReplyMail } from './mail.ts'
import { stale } from './stale.ts'

interface Row {
  approval:string, state:string, saved:string, release:string, url:string|null, lead:string|null, email:string|null, capturedAt:string, decision:string|null,
  question:string|null, telephone:string|null, history:string, resent:number, others:number, answered:number, unsure:number, also:string, went:'accepted'|'uncertain'|'sending'|null
  dealt:number, elsewhere:number
}
interface Other { at:string, question:string|null, telephone:string|null }

const answersOf = (states:string) => `(SELECT count(*) FROM held o JOIN lead_replies a ON a.lead_id=o.id AND a.disposition IN (${states})
  WHERE lower(o.email)=lower(r.email) AND o.id<>r.id)`

/** Who sent a request and what they wrote, for the approval page of an answer to it. The approval itself is readable
 * outside this installation, so it holds none of this. It is read here, when the signed-in owner opens the page. */
async function people(db:D1Database, approval:string, now:string, mail?:ReplyMail) {
  const {results} = await db.prepare(`WITH held AS (SELECT r.id,r.release_id,r.email,r.captured_at,r.question,r.telephone,r.answer_history,r.resent,q.decision,${dealtWith} AS dealt
      FROM lead_receipts r ${latestQualification} WHERE r.synthetic=0 AND r.erased_at IS NULL AND ${withinRetention})
    SELECT p.id AS approval,p.state,p.saved,t.release_id AS release,r.id AS lead,r.email,r.captured_at AS capturedAt,r.decision,r.dealt,own.disposition AS went,
      (SELECT count(*) FROM held o WHERE lower(o.email)=lower(r.email) AND o.id<>r.id AND o.dealt) AS elsewhere,
      r.question,r.telephone,r.answer_history AS history,r.resent,json_extract(page.body,'$.url') AS url,
      (SELECT count(*) FROM held o WHERE lower(o.email)=lower(r.email) AND o.id<>r.id) AS others,
      ${answersOf("'accepted'")} AS answered,${answersOf("'uncertain','sending'")} AS unsure,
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
  const [stops,ended] = await Promise.all([stopsFor(db,results.map(row=>row.email ?? '')),
    stale(db,results.filter(row=>row.state==='pending' && row.lead).map(row=>({id:row.approval,saved:row.saved})),mail)])
  return new Map(results.map((row,i)=>[row.approval,{...row,stop:row.email ? stops[i]! : null,ended:ended.has(row.approval)}]))
}
type Asked = Row & {stop:Stop|null,ended:boolean}

/** Why a yes to an answer that still waits would send nothing. */
function noUse({state,went,stop,decision,dealt,ended}:Asked) {
  if (state!=='pending') return ''
  return went==='accepted' ? 'This request already has an answer.' : went ? 'An answer to this request may have gone out already.' :
    dealt ? 'Somebody has dealt with this request elsewhere.' : stop ? `They told ${toldWhom(stop)} to stop.` : decision==='ruled_out' ? 'This request was ruled out.' :
    ended ? 'What this answer rests on has changed since it was written.' : ''
}

/** What became of the other requests from this address. */
function beside({others,answered,unsure,elsewhere}:Asked) {
  const of = (count:number) => count===1 ? 'one of them' : count+' of them'
  return [answered && `An answer already went to ${of(answered)}.`,unsure && `An answer may have gone out to ${of(unsure)}.`,
    elsewhere && `Somebody dealt with ${of(elsewhere)} elsewhere.`].filter(Boolean).join(' ') ||
    (others===1 ? 'It was not answered from here.' : 'None of them was answered from here.')
}

function said(row:Asked) {
  const {state,release,url,lead,email,capturedAt,question,telephone,others,also,stop} = row
  if (!lead || !email) return `<div class="notice" data-request-person><p>The contact of this request is erased or has expired.${state==='pending' ? ' A yes sends nothing.' : ''}</p></div>`
  const more = others ? `<p><b>${others===1 ? 'One other request came' : others+' other requests came'} from this address.</b> ${beside(row)}</p>${
    (JSON.parse(also) as Other[]).map(row=>`<p>They also wrote, ${e(requestTime(row.at))}:</p>${wrote(row,'class="words"')}`).join('')}` : ''
  const why = noUse(row), stopped = stop ? `They told ${toldWhom(stop)} to stop.` : ''
  return `<div class="notice" data-request-person><h2>Who asked</h2><p class="target">${e(email)}</p>
    <p>Sent ${e(requestTime(capturedAt))}${url ? ' on '+e(url) : ''}</p>
    ${question || telephone || row.history !== '[]' ? wrote(row,'class="words"') : '<p>They left their email address only.</p>'}
    ${why ? `<p><b>${e(why)} A yes sends nothing.</b> Decline this one, so that it no longer waits.</p>` :
      state==='pending' ? '<p>If you decline because it does not fit or needs no answer, record it in Requests as ruled out too. Until then it stays open there.</p>' : ''}
    ${more}${stopped && stopped!==why ? `<p><b>${e(stopped)}</b></p>` : ''}
    <p class="meta">Only you see this. It is not part of the approval. It stays in <a href="/app/leads?release=${e(encodeURIComponent(release))}&amp;receipt=${e(lead)}">Requests</a> after your decision, until you erase it there or it expires.</p></div>`
}

/** Puts the person above each answer on the page: the one it is about and the ones it offers to tick beside it. */
export async function showPeople(db:D1Database, response:Response, approval:string, now:string, mail?:ReplyMail) {
  const found = await people(db,approval,now,mail)
  if (!found.size) return response
  let current = approval
  return new HTMLRewriter()
    .on('input[data-also]',{element(box) { current = /\/approvals\/([^/]+)\//.exec(box.getAttribute('data-also')!)?.[1] ?? '' }})
    .on('[data-approval-summary]',{element(summary) {
      const row = found.get(current)
      if (row) summary.before(said(row),{html:true})
    }}).transform(response)
}
