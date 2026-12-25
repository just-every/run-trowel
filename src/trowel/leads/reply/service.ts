import { requestKey } from '../form.ts'
import type { ReplyMail } from './mail.ts'

/** Where each mail service lists what it sent, for an owner who looks there for one answer. */
const lists: Record<string, { name: string; list: string }> = {
  'Run Edit Run mail relay': { name: 'Run Edit Run', list: 'https://app.runeditrun.com/business' },
  Resend: { name: 'Resend', list: 'https://resend.com/emails' },
  SendGrid: { name: 'SendGrid', list: 'https://app.sendgrid.com/email_activity' },
  Cloudflare: { name: 'Cloudflare', list: 'https://dash.cloudflare.com/' },
}
export type MailService = typeof lists[string]

/** The service one answer left by. The sender is known from what the attempt recorded. After a change of service only a
 * receipt can still tell, by its form: the relay's are Message-IDs and Resend's are UUIDs. Null when nobody can tell. */
export async function sentWith({ senderRef, providerId }: { senderRef: string | null; providerId: string | null }, mail?: ReplyMail): Promise<MailService | null> {
  if (mail && senderRef === await mail.fingerprint) return lists[mail.via] ?? null
  return providerId?.startsWith('<') ? lists['Run Edit Run mail relay']! : requestKey.test(providerId ?? '') ? lists.Resend! : null
}
