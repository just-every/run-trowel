import type { Bindings } from '../../../auth.server.ts'
import { operatorMail } from '../../../mail.server.mjs'
import { createMailSender, type MailMessage, type MailSendResult } from '../../../modules/mail/index.mjs'

export interface NoticeMail { from: string; sender: { send(message: MailMessage): Promise<Pick<MailSendResult, 'status'>> } }
/** Whether anybody is told by mail that a request came in, and the settings that keep it off, by name. */
export interface NoticeSetup { on: boolean; missing: string[] }

function gaps(env: Bindings): string[] {
  if (env.RER_DEMO === '1') return ['This is a demo copy']
  if (env.AUTH_LOCAL === 'true') return ['AUTH_LOCAL: a copy with local sign-in sends no mail']
  const provider = env.MAIL_PROVIDER
  if (!provider || provider === 'none' || provider === 'development') return ['MAIL_PROVIDER']
  const missing = [
    !env.MAIL_FROM && 'MAIL_FROM',
    provider === 'rer' && !env.MAIL_RELAY_URL && 'MAIL_RELAY_URL',
    provider === 'cloudflare' && !env.EMAIL && !env.MAIL_ACCOUNT_ID && 'MAIL_ACCOUNT_ID',
    !env.MAIL_API_KEY && !(provider === 'cloudflare' && env.EMAIL) && 'MAIL_API_KEY',
  ].filter(gap => gap !== false)
  if (missing.length) return missing
  try {
    // The sender's own checks of the key, the address of the relay and the account.
    createMailSender({ provider, mode: 'production', apiKey: env.MAIL_API_KEY,
      ...(provider === 'rer' && { relayUrl: env.MAIL_RELAY_URL }), ...(provider === 'cloudflare' && { accountId: env.MAIL_ACCOUNT_ID }) },
      provider === 'cloudflare' ? { EMAIL: env.EMAIL } : {})
    return []
  } catch { return ['MAIL_PROVIDER: the mail sender does not accept the saved settings'] }
}

export const noticeSetup = (env: Bindings): NoticeSetup => {
  const missing = gaps(env)
  return { on: !missing.length, missing }
}

/** The mail service that also carries the sign-in links. It writes to the people who work here, never to a visitor. */
export function noticeMail(env: Bindings): NoticeMail | undefined {
  const sender = noticeSetup(env).on ? operatorMail(env) : undefined
  // Only the relay takes a key by which it knows a repeat. The other services refuse a mail that carries one.
  return sender && { from: env.MAIL_FROM!, sender: { send: message => {
    const mail = env.MAIL_PROVIDER === 'rer' ? { ...message, messageKey: 'notice:' + message.deliveryId } : message
    return sender.send(mail as Parameters<typeof sender.send>[0])
  } } }
}
