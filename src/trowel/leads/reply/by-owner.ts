// The owner's own answer to one request, written and sent on the request's page.
// It goes through the same claim as an agent's answer. The form has the owner's yes, so nobody is asked again.
import { approvalState, type SavedApproval } from '../../../modules/agent-door/approvals.ts'
import { ToolRefusal } from '../../../modules/agent-door/index.ts'
import { concealed, Invalid, type Context } from '../../model.ts'
import { paused, stopped } from '../../outcomes/business-relay.ts'
import { digest } from '../../revisions.ts'
import { markWords } from '../elsewhere.ts'
import { requestKey } from '../form.ts'
import { inbox } from '../inbox.ts'
import { inAgain, toldWhom } from '../stops/store.ts'
import { replyTools } from './asked.ts'
import { subject } from './mail.ts'
import { sendOnce } from './send.ts'
import { selection } from './status.ts'

export const longest = 2000
/** Stands for the owner where an agent's id would be. No agent has an empty one. */
const byHand = ''

export const closing = (url: string) => 'You get this mail because you sent us a request on ' + url

/** One request with everything the owner needs to answer it, and why it cannot be answered when that is so. */
export async function openRequest(ctx: Context, releaseId: string, id: string) {
  const { publication, results: [row] } = await inbox(ctx, releaseId, 1, id)
  if (!row?.replyRef) throw new Invalid('This request was erased or has expired, so nobody can be answered.', 404)
  const { result } = await selection(ctx.db, { releaseId, replyRef: row.replyRef }, ctx.actor, ctx.answers?.mail, true)
  const hold = (await ctx.db.prepare(`SELECT ${stopped} AS stopped, ${paused} AS paused`).first<{ stopped: number; paused: number }>())!
  // One yes decides both only before the first attempt. After it the assessment comes from the request itself.
  const undecided = result.eligibility === 'not_qualified' && result.decision === 'unknown' && result.disposition === 'none'
  return { row, publication, result, undecided, blocked: blocked(result, undecided, hold, row.dealt ? markWords(row) : null), mail: { subject, closing: closing(publication.url) } }
}
export type OpenRequest = Awaited<ReturnType<typeof openRequest>>

type Result = Awaited<ReturnType<typeof selection>>['result']
function blocked({ eligibility, disposition, decision, stop, retryAfter }: Result, undecided: boolean, hold: { stopped: number; paused: number }, dealt: string | null) {
  // What already went out comes before a stop, so that nobody writes a second mail to somebody who has the first.
  const gone = disposition === 'accepted' ? 'This request has its answer. One request gets one answer from here.' :
    disposition === 'sending' ? 'An answer is being sent now.' :
    disposition === 'uncertain' ? 'An answer may have gone out. It is not sent again from here. Check with your mail service.' : null
  if (gone) return stop ? `${gone} This person told ${toldWhom(stop)} to stop.` : gone
  if (dealt) return `Dealt with elsewhere. ${dealt} No answer goes out from here.${stop ? ` This person told ${toldWhom(stop)} to stop.` : ''}`
  if (stop) return `This person told ${toldWhom(stop)} to stop, so no answer goes out from here.${stop.wroteAgain ? ' ' + inAgain : ''}`
  if (eligibility === 'already_attempted') return 'The mail service refused an answer to this request, and it cannot be tried again from here.'
  if (eligibility === 'address_unavailable') return 'The address of this request cannot be used for an answer from here.'
  if (eligibility === 'retired') return 'The page of this request is no longer published, so no answer goes out from here.'
  if (eligibility === 'erased' || eligibility === 'expired') return 'This request was erased or has expired, so nobody can be answered.'
  if (eligibility === 'not_qualified' && !undecided) return decision === 'unknown'
    ? 'Whether this request fits is open again. Record on the request that it is qualified before you answer it.' : 'You ruled this request out. Correct that on the request before you answer it.'
  if (hold.stopped) return 'Your Business has stopped Trowel, so no answer goes out from here until it starts it again.'
  if (hold.paused) return 'Trowel is paused under Agent access, so no answer goes out from here until you resume it.'
  if (eligibility === 'backoff') return `Your mail service takes this answer again from ${retryAfter?.slice(0, 16).replace('T', ' ')} UTC.`
  return null
}

/** The words an agent has put before somebody for this request, as a start for the owner's own. Only for an owner who
 * may read that approval, and only while it waits. */
export async function proposedText(ctx: Context, replyRef: string) {
  const row = await ctx.db.prepare(`SELECT saved,approvals FROM agent_door_approvals
    WHERE state='pending' AND json_extract(saved,'$.tool') IN ${replyTools} AND json_extract(saved,'$.summary.target.id')=?
      AND json_extract(saved,'$.withdrawn') IS NULL ORDER BY rowid DESC LIMIT 1`).bind(replyRef).first<{ saved: string; approvals: string }>()
  if (!row) return ''
  const saved: SavedApproval = JSON.parse(row.saved)
  if (approvalState('pending', saved.expires_at, Date.now()) !== 'pending' || !(await ctx.decides?.(saved, JSON.parse(row.approvals)))?.reads) return ''
  return String(saved.args?.text ?? '')
}

export function readText(value: unknown) {
  const text = String(value ?? '').replaceAll('\r\n', '\n').trim()
  if (!text) throw new Invalid('Write the answer first.')
  if (text.length > longest) throw new Invalid(`The answer has ${text.length} characters. At most ${longest} fit.`)
  if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text) || concealed(text)) {
    throw new Invalid('The answer holds characters that nobody can see. Write that part again by hand.')
  }
  return text
}

const unsent: Record<string, string> = {
  outside_mail_off: 'Nothing was sent. Switch on Mail to customers and prospects in Run Edit Run first, under Settings > Domain.',
  domain_unsigned: 'Nothing was sent. Your company’s domain is not set up for mail yet. Finish that in Run Edit Run under Settings > Domain.',
  relay_refused_sender: 'Nothing was sent. The mail service no longer accepts the saved key. Set a new one.',
  reply_address_forbidden: 'Nothing was sent. The mail service does not accept the address that replies would go to. Save a support address in Run Edit Run.',
  recipient_opted_out: 'Nothing was sent. This person told another of your company’s tools to stop.',
  recipient_invalid: 'Nothing was sent. The mail service cannot use this person’s address.',
  relay_unanswered: 'Nothing was sent. The mail service did not say whether this person may be written to. Try again later.',
  relay_limited: 'Nothing was sent. The mail service takes no more questions just now. Try again later.',
  opted_out: 'Nothing was sent. This person told another of your company’s tools to stop.',
}

export type Answered = { done: true } | { done: false; message: string }

/** Sends what the owner has just read. The key belongs to that one reading, so a second click sends nothing. */
export async function answerByOwner(ctx: Context, open: OpenRequest, form: Record<string, string>, text: string): Promise<Answered> {
  const { row, result, undecided, mail: { closing } } = open
  const { key } = form
  if (!requestKey.test(key ?? '')) throw new Invalid('Open the request again and send the answer from there.')
  const hash = await digest(key!)
  if (result.callHash === hash && ['accepted', 'sending', 'uncertain'].includes(result.disposition)) return { done: true }
  if (open.blocked) return { done: false, message: open.blocked }
  const mail = ctx.answers?.mail
  if (!mail) return { done: false, message: 'No mail service is set up here, so nothing was sent.' }
  if (form.version !== String(result.version) || form.precondition !== result.precondition) {
    return { done: false, message: 'This request changed while you wrote. Nothing was sent. Read it again, then send your answer.' }
  }
  let sent: Awaited<ReturnType<typeof sendOnce>>
  try {
    sent = await sendOnce(ctx, { releaseId: open.publication.id, replyRef: row.replyRef, version: result.version, precondition: result.precondition, text }, {
      sponsor: ctx.actor, agentId: byHand, operationId: 'owner-' + key, key: key!, mail, recover: true, proposed: undecided,
      decides: () => ctx.actor, gate: { sql: `NOT ${stopped} AND NOT ${paused}`, values: [] }, closing })
  } catch (error) {
    if (error instanceof ToolRefusal) return { done: false, message: unsent[error.code] ?? 'Nothing was sent. Try again later.' }
    if (!(error instanceof Invalid) || error.status !== 409) throw error
    // Somebody was faster, or the same text was refused before. Say what stands now.
    const now = await openRequest(ctx, open.publication.id, row.id)
    if (now.result.callHash === hash && now.result.disposition !== 'rejected') return { done: true }
    return { done: false, message: now.blocked ?? (now.result.disposition === 'rejected'
      ? 'Your mail service refused this same text. Nothing was sent. Change it before you send it again.'
      : 'This request changed while you wrote. Nothing was sent. Read it again, then send your answer.') }
  }
  if (sent.disposition === 'accepted' || sent.disposition === 'uncertain') return { done: true }
  const reason = 'reason' in sent && sent.reason ? unsent[sent.reason] : undefined
  return { done: false, message: reason ?? (sent.disposition === 'rate_limited' ? 'Your mail service takes no more mail just now. Nothing was sent. Keep your text and try again later.' :
    sent.disposition === 'rejected' ? 'Your mail service refused the answer, so it did not go out. Change the text or check the sender address, then send it again.' :
    'Your mail service is not ready to send, so nothing was sent. Check that its domain is verified.') }
}
