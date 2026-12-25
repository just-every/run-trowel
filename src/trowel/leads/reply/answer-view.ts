import { head, nav } from '../../shell.ts'
import { e, hidden } from '../../fields.ts'
import { wrote } from '../../lead-view.ts'
import { Invalid, type Context } from '../../model.ts'
import { requestTime } from './mail.ts'
import { answerByOwner, longest, openRequest, proposedText, readText, type OpenRequest } from './by-owner.ts'

const link = (path: string, releaseId: string, id: string) =>
  `${path}?release=${encodeURIComponent(releaseId)}&receipt=${encodeURIComponent(id)}`
export const answerLink = (releaseId: string, id: string) => link('/app/answer', releaseId, id)
const requestLink = (releaseId: string, id: string) => link('/app/leads', releaseId, id)

/** Where the owner can still write, the link to it. An answer that went out or a stop closes it. */
export function answerAction(row: { id: string; standing: { words: string }; stop?: unknown; stopped?: boolean }, releaseId: string) {
  const open = !row.stop && !row.stopped && /^(Open|An answer waits|An answer went to this address|The mail service (refused|took no more))/.test(row.standing.words)
  return open ? `<a class="button" href="${e(answerLink(releaseId, row.id))}">Answer</a>` : ''
}

const fields = (open: OpenRequest, text?: string) => hidden('releaseId', open.publication.id) + hidden('id', open.row.id) +
  (text === undefined ? '' : hidden('text', text))

function write(ctx: Context, open: OpenRequest, text: string, prepared: boolean) {
  return `${prepared ? '<p><b>An agent has prepared the words below.</b> Change them as you like. What you send goes out as your answer.</p>' : ''}<p>One request gets one answer from here. If they write back, their mail goes to ${ctx.answers?.from ? e(ctx.answers.from) : 'your company’s support address in Run Edit Run, the service that sends this mail. If none is saved there, it goes to the owner of the company’s account'}. It does not show in Trowel.</p>
    <form action="/app/answer" method="post" class="stack">${fields(open)}
    <label>Your answer<textarea name="text" required maxlength="${longest}" rows="9" autofocus>${e(text)}</textarea></label>
    <small>Up to ${longest} characters, plain text. Nothing is sent yet. You read the whole mail first.</small>
    <p class="actions"><button name="step" value="read">Read the mail</button></p></form>`
}

function review(ctx: Context, open: OpenRequest, text: string) {
  const { row, result, undecided, mail } = open
  return `<h2>The mail</h2>
    <dl class="rows"><dt>From</dt><dd>${ctx.answers?.from ? e(ctx.answers.from) : 'Your company’s domain, as set in Run Edit Run'}</dd><dt>To</dt><dd>${e(row.email)}</dd><dt>Subject</dt><dd>${e(mail.subject)}</dd></dl>
    <blockquote class="mail">${e(text)}\n\n${e(mail.closing)}</blockquote>
    ${ctx.answers?.from ? '' : '<p>Run Edit Run adds its own footer below, with a link to unsubscribe.</p>'}
    <p>One request gets one answer from here, so read it to the end. Trowel keeps no copy of it. ${undecided ? 'Sending it also records this request as Qualified, whatever you answer. If it does not fit what you offer, correct that on the request afterwards.' : ''}</p>
    <form action="/app/answer" method="post" class="actions">${fields(open, text)}${hidden('version', result.version)}${hidden('precondition', result.precondition)}${hidden('key', crypto.randomUUID())}
      <button name="step" value="send">Send this answer</button><button name="step" value="write" class="secondary">Change it</button></form>`
}

function withoutMail(ctx: Context, open: OpenRequest) {
  const missing = ctx.answers?.missing ?? []
  return `<p><b>No answer can leave from here yet.</b> Trowel sends through your company’s mail service, and this copy has none that it can use.</p>
    ${missing.length ? `<p>Still to set: ${missing.map(name => `<code>${e(name)}</code>`).join(', ')}. The <a href="https://github.com/just-every/run-trowel/blob/main/OPERATIONS.md#answer-a-request-yourself">operations guide</a> says how.</p>` : ''}
    <p>Until then, <a href="mailto:${e(encodeURIComponent(open.row.email).replace('%40', '@'))}?subject=${encodeURIComponent(open.mail.subject)}">write from your own mailbox</a>. Trowel does not learn of that answer.</p>`
}

function screen(ctx: Context, open: OpenRequest, brand: string, text: string, step: 'write' | 'read', message?: string, prepared = false) {
  const { row, publication, blocked } = open
  const body = blocked ? `<p><b>${e(blocked)}</b></p>${row.standing.by ? `<p>${e(row.standing.by)}.</p>` : ''}${text ? `<p>Nothing was sent just now.</p><details><summary>Your text</summary><blockquote class="mail">${e(text)}</blockquote></details>` : ''}` :
    !ctx.answers?.mail ? withoutMail(ctx, open) : step === 'read' ? review(ctx, open, text) : write(ctx, open, text, prepared)
  return `${head('Answer · ' + brand, 'main{max-width:900px}.mail{white-space:pre-line;overflow-wrap:anywhere;border:1px solid var(--line);border-radius:10px;padding:16px;background:#f8fcfa}')}${nav(brand, true, 'Requests', publication.revision)}
    <main id="main"><header><div><a href="${e(requestLink(publication.id, row.id))}">Back to the request</a><h1>Answer</h1></div></header>
    <article class="stack">${message && message !== blocked ? `<p class="goal" role="alert"><b>${e(message)}</b></p>` : ''}
    <section class="stack"><h2>Who asked</h2><p><b>${e(row.email)}</b><br>${e(requestTime(row.capturedAt))} on ${e(publication.url)}</p>
    ${row.question || row.telephone ? wrote(row) : '<p>They left their email address only.</p>'}</section>
    ${body}</article></main></body></html>`
}

type Screen = { html: string; status: number } | { location: string }

export async function answerPage(ctx: Context, brand: string, releaseId: string, id: string): Promise<Screen> {
  const open = await openRequest(ctx, releaseId, id)
  const prepared = open.blocked ? '' : await proposedText(ctx, open.row.replyRef!)
  return { html: screen(ctx, open, brand, prepared, 'write', undefined, !!prepared), status: 200 }
}

/** Write, read, send. The text travels in the form, so nothing about it is stored before it goes out. */
export async function answerForm(ctx: Context, brand: string, form: Record<string, string>): Promise<Screen> {
  const open = await openRequest(ctx, form.releaseId ?? '', form.id ?? '')
  const typed = String(form.text ?? '')
  let text: string
  try { text = readText(typed) } catch (error) {
    if (!(error instanceof Invalid)) throw error
    return { html: screen(ctx, open, brand, typed, 'write', error.message), status: 400 }
  }
  if (form.step === 'write') return { html: screen(ctx, open, brand, text, 'write'), status: 200 }
  if (form.step !== 'send') return { html: screen(ctx, open, brand, text, 'read'), status: 200 }
  const result = await answerByOwner(ctx, open, form, text)
  if (result.done) return { location: requestLink(open.publication.id, open.row.id) }
  // Nothing went out. What stands now may differ from what the form knew.
  return { html: screen(ctx, await openRequest(ctx, open.publication.id, open.row.id), brand, text, 'write', result.message), status: 409 }
}
