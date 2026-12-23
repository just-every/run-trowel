import { ToolRefusal } from '../../../modules/agent-door/index.ts'
import type { Answer, RelayLimit } from '../stops/relay.ts'

const unspent = 'Nothing was sent and the inquiry keeps its one answer. '
const words: Record<Exclude<Answer['standing'],'allowed'|'relay_limited'>,[code:string, message:string, next:string]> = {
  opted_out: ['recipient_opted_out',
    'This person told another of the company’s tools to stop. The company’s mail relay holds their opt-out, so nothing was sent.',
    'This is final. Do not write to this person again from any tool. trowel.lead.reply_status shows the stop.'],
  outside_mail_off: ['outside_mail_off',
    'The company has not switched on mail to people outside the company at its mail relay, so nothing was sent.',
    unspent+'Ask the owner to switch it on, then call again with fresh reply_status values and a new key.'],
  recipient_invalid: ['recipient_invalid',
    'The company’s mail relay cannot use this person’s address, so nothing was sent.',
    'Refer the inquiry to the owner. Do not supply another address.'],
  relay_refused_sender: ['relay_refused_sender',
    'The company’s mail relay no longer accepts this installation’s key, so nothing was sent.',
    unspent+'Ask the owner to check the mail connection, then call again with fresh reply_status values and a new key.'],
  relay_unanswered: ['relay_unanswered',
    'The company’s mail relay did not say whether this person may be written to, so nothing was sent.',
    unspent+'Call again later with fresh reply_status values and a new key. No answer is not permission.'],
}

/** Whose limit it was decides which other work waits too. */
const waits: Record<RelayLimit,string> = {
  person: 'Hold only the mail to this person.',
  opted_out: 'Hold only codes and confirmations to people who opted out.',
  tool: 'Hold every reply from this installation until then.',
  email_domain: 'Hold only sign-ups at this email domain.',
  company: 'Hold every reply until then. All the company’s tools share this limit.',
  owner: 'Hold every reply until then. All the owner’s companies share this limit.',
  platform: 'Hold every reply until then. Everyone at the relay shares this limit.',
}

/** Why the relay's answer keeps this reply here. Thrown before anything is claimed. `capturedAt` is when the inquiry came in. */
export function held(answer:Answer, capturedAt:string) {
  if (answer.standing==='relay_limited') {
    const {limit,delay} = answer, seconds = Math.ceil(delay/1000)
    return new ToolRefusal('relay_limited',
      `The company’s mail relay takes no more questions for now, so nothing was sent. Limit: ${limit ?? 'not named'}. Wait ${seconds || 60} seconds.`,
      {next:unspent+'Wait that long, then call again with fresh reply_status values and a new key.'+(limit ? ' '+waits[limit] : '')})
  }
  if (answer.standing==='opted_out' && answer.optedOutAt!==null) {
    const [code,,next] = words.opted_out, again = Date.parse(capturedAt)>answer.optedOutAt
    return new ToolRefusal(code,`This person told another of the company’s tools to stop on ${new Date(answer.optedOutAt).toISOString().slice(0,10)}. The company’s mail relay holds their opt-out, so nothing was sent.${
      again ? ' They wrote in again since. Tell the owner, who decides whether to answer from their own mailbox.' : ''}`,
      {next:again ? 'Send this person nothing else from any tool. trowel.lead.reply_status shows the stop.' : next})
  }
  const [code,message,next] = words[answer.standing as keyof typeof words]
  return new ToolRefusal(code,message,{next})
}
