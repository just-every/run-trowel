import type { Bindings } from '../../../auth.server.ts'
import { createMailSender } from '../../../modules/mail/index.mjs'
import { digest } from '../../revisions.ts'
import { noticeSetup } from '../notices/mail.ts'
import { dispatch, mailbox, replyMail, resendDelivery, subject, footer, type ReplyMail } from './mail.ts'
import { relayMail, replyGaps } from './relay-mail.ts'

type Env = Bindings & { TROWEL_REPLY_DOMAIN_ID?: string }
/** How an answer the owner writes here leaves, or the settings that keep it here, by name. */
export interface OwnerMail {
  mail?: ReplyMail
  /** What an agent's answer leaves by, where that is set up. */
  forAgents?: ReplyMail
  /** The sender people see and write back to. The relay sets its own, so there is none to name here. */
  from?: string
  missing: string[]
}

/**
 * The service that carries the sign-in links also carries what the owner writes and sends themselves.
 * An agent still needs the sender that was set up for its answers.
 */
function ownSender(env: Env): ReplyMail | undefined {
  const from = mailbox(env.MAIL_FROM), provider = env.MAIL_PROVIDER
  if (env.AUTH_LOCAL !== 'false' || !from || !noticeSetup(env).on ||
      provider !== 'resend' && provider !== 'sendgrid' && provider !== 'cloudflare') return
  const config = { provider, mode: 'production', apiKey: env.MAIL_API_KEY,
    ...(provider === 'cloudflare' && { accountId: env.MAIL_ACCOUNT_ID }) } as Parameters<typeof createMailSender>[0]
  const binding = provider === 'cloudflare' && env.EMAIL ? { EMAIL: env.EMAIL } : {}
  return {
    via: { resend: 'Resend', sendgrid: 'SendGrid', cloudflare: 'Cloudflare' }[provider],
    fingerprint: digest(JSON.stringify([provider, from])),
    ready: async () => ({ standing: 'allowed', optedOutAt: null }),
    send: (deliveryId, to, text, closing = footer) =>
      dispatch(config, binding, { deliveryId, from, to: [to], subject, text: text + '\n\n' + closing }, () => true),
    delivery: async (id, to) => provider === 'resend' ? resendDelivery(id, to, from, env.MAIL_API_KEY!) : 'unconfirmed',
  }
}

/** The company's own mail service, when it can say later that an answer was reported as spam. */
export const asksAboutMail = (env: Env) => env.MAIL_PROVIDER === 'resend' ? replyMail(env) ?? ownSender(env) : undefined

export function ownerMail(env: Env): OwnerMail {
  const relay = relayMail(env)
  if (relay) return { mail: relay, forAgents: relay, missing: [] }
  const forAgents = replyMail(env), mail = forAgents ?? ownSender(env)
  if (mail) return { mail, forAgents, from: env.MAIL_FROM, missing: [] }
  const { on, missing } = noticeSetup(env)
  if (env.MAIL_PROVIDER === 'rer' && on) return { missing: replyGaps(env) }
  return { missing: missing.length ? missing : ['MAIL_FROM: one bare address with its domain in lower case'] }
}
