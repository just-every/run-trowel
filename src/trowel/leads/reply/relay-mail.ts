import type { Bindings } from '../../../auth.server.ts'
import { createMailSender } from '../../../modules/mail/index.mjs'
import { digest } from '../../revisions.ts'
import { optedOutCode, optOutRelay, relayBody, relayLimit } from '../stops/relay.ts'
import { reconsider } from './refusal.ts'
import { requestKey } from '../form.ts'
import { footer, mailbox, replyMail, subject, type ReplyMail, type Sent, type Unsent } from './mail.ts'

// Refusals the relay's contract says sent nothing and that are about the
// company, not the answer. The answer stays a draft that can go later.
function unsent(status:number, code:unknown, reason:unknown): Unsent|null {
  if (status===401) return 'relay_refused_sender'
  if (status===403 && code==='business_mail_recipient_forbidden' && reason==='outside_mail_off') return 'outside_mail_off'
  if (status===403 && code==='business_mail_reply_address_forbidden') return 'reply_address_forbidden'
  if (status===409 && code==='business_mail_domain_unsigned') return 'domain_unsigned'
  return null
}

/** What still keeps replies off, by the name of the setting and never its value. Empty when a sender is configured. */
export function replyGaps(env:Bindings & {TROWEL_REPLY_DOMAIN_ID?:string}): string[] {
  if (relayMail(env) ?? replyMail(env)) return []
  const {MAIL_PROVIDER:provider,MAIL_RELAY_URL:relayUrl} = env, relay = provider==='rer'
  const gaps = [
    env.RER_DEMO==='1' && 'This is a demo copy',
    env.AUTH_LOCAL!=='false' && 'AUTH_LOCAL: a private copy with local sign-in sends no replies',
    !relay && provider!=='resend' && 'MAIL_PROVIDER: resend or rer',
    !env.MAIL_API_KEY && 'MAIL_API_KEY',
    !mailbox(env.MAIL_FROM) && 'MAIL_FROM: one bare address with its domain in lower case',
    relay && (!relayUrl || relayUrl.includes('/managed-mail/domain/')) && 'MAIL_RELAY_URL: the one ending /api/managed-mail/send',
    relay && !env.AUTH_ORIGIN.startsWith('https://') && 'AUTH_ORIGIN: a public HTTPS address',
    provider==='resend' && !requestKey.test(env.TROWEL_REPLY_DOMAIN_ID ?? '') && 'TROWEL_REPLY_DOMAIN_ID: the ID of the verified Resend domain',
  ].filter(gap => gap !== false)
  return gaps.length ? gaps : ['MAIL_API_KEY or MAIL_RELAY_URL: the mail sender does not accept the saved value']
}

/**
 * An answer to an enquiry goes to a prospect or customer, so by the relay's
 * contract it is outside mail: the company's one-time switch, its domain, the
 * relay's own unsubscribe footer and every opt-out apply. It is never list mail,
 * sign-in mail or a receipt.
 */
export function relayMail(env:Bindings): ReplyMail|undefined {
  const {MAIL_API_KEY:apiKey,MAIL_RELAY_URL:relayUrl} = env
  const from = mailbox(env.MAIL_FROM), relay = optOutRelay(env)
  if (env.AUTH_LOCAL!=='false' || !relay || !from || !env.AUTH_ORIGIN.startsWith('https://')) return
  const config = {provider:'rer',mode:'production',apiKey,relayUrl} as const
  return {
    via:'Run Edit Run mail relay',
    fingerprint:digest(JSON.stringify(['rer',relayUrl])),
    ready:to=>relay.standing(to),
    async send(deliveryId,to,text,closing=footer): Promise<Sent> {
      try {
        let refusal = {status:0,delay:null as string|null,code:undefined as unknown,reason:undefined as unknown,limit:undefined as unknown}
        const sender = createMailSender(config,{timeoutMilliseconds:10000,async fetch(url,init) {
          const response = await fetch(url,init)
          if (response.status>=400) {
            const body = await relayBody(response.clone())
            refusal = {status:response.status,delay:response.headers.get('Retry-After'),code:body?.code,reason:body?.reason,limit:body?.limit}
          }
          return response
        }})
        const result = await sender.send({deliveryId,messageKey:'reply:'+deliveryId,from,to:[to],subject,text:text+'\n\n'+closing,
          // A hosted app's mail without this field counts as sign-in mail and would reach people who
          // opted out. The relay replaces the value with its own one-click link.
          headers:{'List-Unsubscribe':'<'+env.AUTH_ORIGIN+'/>'}})
        if (result.status==='accepted' && result.providerMessageId) return {disposition:'accepted',providerId:result.providerMessageId}
        const {status,delay,code,reason} = refusal, limit = status===429 ? relayLimit(refusal.limit) : undefined
        const held = unsent(status,code,reason)
        if (held) return {disposition:'not_sent',providerId:null,reason:held}
        if (result.status==='rate_limited' && status===429 ||
            result.status==='rejected' && status>=400 && status<500 && ![408,409,429].includes(status)) {
          return {disposition:result.status,providerId:null,refusedStatus:status,retryAt:reconsider(status,delay,Date.now()),
            ...(limit && {limit}), ...(status===403 && code===optedOutCode && {reason:'opted_out' as const})}
        }
      } catch { /* A lost response may hide an accepted mail. */ }
      return {disposition:'uncertain',providerId:null}
    },
    async delivery(id) {
      const sent = (await relay.outcomes([id])).get(id)
      if (sent?.outcome==='handed_on') return 'handed_on'
      if (sent?.outcome==='refused') return sent.reason===optedOutCode ? 'suppressed' : 'refused'
      return 'unconfirmed'
    },
  }
}
