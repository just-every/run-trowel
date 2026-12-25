import { action } from '../../shell.ts'
import { e } from '../../fields.ts'
import type { Context } from '../../model.ts'
import { requestTime } from '../reply/mail.ts'
import { noticeState, perhapsUntold, toldBeside } from './index.ts'

const requests = (count: number) => count === 1 ? '1 request' : count + ' requests'

/** Who hears of a new request, on the Requests screen. Each person decides for themselves. */
export async function noticePanel(ctx: Context) {
  const [{ state, reason, off, waiting, uncertain, missing }, everybody, told, unsure] = await Promise.all([
    noticeState(ctx, ctx.actor), noticeState(ctx), toldBeside(ctx.db, ctx.actor), perhapsUntold(ctx.db, ctx.actor)])
  const others = told.map(e)
  const names = others.length > 1 ? others.slice(0, -1).join(', ') + ' and ' + others.at(-1) : others[0]
  const words = reason === 'no-mail-service'
    ? `<p><b>Nobody is told when a request arrives.</b> No mail service is set up here, so look at this list yourself. Your agent can read the same list and tell you.</p>
      <p>${missing.some(name => name.startsWith('AUTH_LOCAL')) ? 'A private copy with local sign-in sends no mail at all. A hosted one can.' :
        `To get a mail, set ${missing.map(name => `<code>${e(name)}</code>`).join(', ')}.`} The <a href="https://github.com/just-every/run-trowel/blob/main/OPERATIONS.md">operations guide</a> says how.</p>`
    : off ? `<p><b>You get no mail when a request arrives.</b> ${names ? `${names} ${others.length > 1 ? 'get' : 'gets'} one.` : 'Nobody else is told either, so look at this list yourself.'}</p>`
    : `<p><b>You get a mail when a request arrives.</b> It has a link and leaves out who asked and what they wrote. Requests that come within ten minutes of a mail go together in the next one. ${names ? `${names} ${others.length > 1 ? 'get' : 'gets'} one too.` : 'Nobody else gets one.'}</p>`
  // Somebody who wants no mail still relies on the one who gets it.
  const held = off ? everybody : { state, reason }
  const hold = held.state !== 'held' ? '' : held.reason === 'business-stopped' ? '<p>Your Business has stopped Trowel, so no mail goes now. What waits is told in one mail afterwards.</p>' :
    held.reason === 'agents-paused' ? '<p>Agents are paused, so no mail goes now. What waits is told in one mail after you <a href="/agents">resume them</a>.</p>' :
    '<p>Your mail service refused the last mail. Trowel tries again by itself, later each time. Check the sender address and the key.</p>'
  return `<section id="mail" class="goal stack">${words}${hold}
    ${!off && waiting ? `<p>${requests(waiting)} not yet told to you by mail.</p>` : ''}
    ${!off && uncertain ? `<p>A mail about ${requests(uncertain)} may not have gone out. It is not sent again. Open ${uncertain === 1 ? 'the request' : 'the requests'}: ${unsure.map(row =>
      `<a href="/app/leads?release=${e(encodeURIComponent(row.release))}&amp;receipt=${e(encodeURIComponent(row.id))}">${e(requestTime(row.at))}</a>`).join(', ')}${uncertain > unsure.length ? ' and older ones in the list below' : ''}.</p>` : ''}
    ${reason === 'no-mail-service' ? '' : action('notices', off ? 'Mail me when a request arrives' : 'Stop these mails', { mail: off ? 'on' : 'off' }, true)}</section>`
}
