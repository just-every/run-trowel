import { action } from '../../shell.ts'
import { e } from '../../fields.ts'
import type { Context } from '../../model.ts'
import { noticeState } from './index.ts'

const requests = (count: number) => count === 1 ? '1 request' : count + ' requests'

/** Who hears of a new request, on the Requests screen. Each person decides for themselves. */
export async function noticePanel(ctx: Context) {
  const { state, reason, off, people, waiting, uncertain, missing } = await noticeState(ctx, ctx.actor)
  const others = people - (off ? 0 : 1)
  const words = reason === 'no-mail-service'
    ? `<p><b>Nobody is told when a request arrives.</b> No mail service is set up here, so look at this list yourself. Your agent can read the same list and tell you.</p>
      <p>To get a mail, set ${missing.map(name => `<code>${e(name)}</code>`).join(', ')}. The <a href="https://github.com/just-every/run-trowel/blob/main/OPERATIONS.md">operations guide</a> says how.</p>`
    : off ? `<p><b>You get no mail when a request arrives.</b> ${others ? (others === 1 ? 'One other owner is' : others + ' other owners are') + ' told.' : 'Nobody else is told either.'}</p>`
    : `<p><b>You get a mail when a request arrives.</b> It has a link and leaves out who asked and what they wrote. Requests that come within ten minutes of a mail go together in the next one.</p>`
  const hold = state !== 'held' || off ? '' : reason === 'business-stopped' ? '<p>Your Business has stopped Trowel, so no mail goes now. What waits is told in one mail afterwards.</p>' :
    reason === 'agents-paused' ? '<p>Agents are paused, so no mail goes now. What waits is told in one mail after you <a href="/agents">resume them</a>.</p>' :
    '<p>Your mail service refused the last mail. Trowel tries again by itself, later each time. Check the sender address and the key.</p>'
  return `<section id="mail" class="goal stack">${words}${hold}
    ${!off && waiting ? `<p>${requests(waiting)} not yet told to you by mail.</p>` : ''}
    ${!off && uncertain ? `<p>A mail about ${requests(uncertain)} may not have gone out. It is not sent again. The ${uncertain === 1 ? 'request is' : 'requests are'} in the list below.</p>` : ''}
    ${reason === 'no-mail-service' ? '' : action('notices', off ? 'Mail me when a request arrives' : 'Stop these mails', { mail: off ? 'on' : 'off' }, true)}</section>`
}
