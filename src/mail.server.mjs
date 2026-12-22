import { createMailSender } from './modules/mail/index.mjs'

export function operatorMail(env) {
 if (env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true') {
  return createMailSender({ provider: 'development', mode: 'development' })
 }
 if (!env.MAIL_PROVIDER || env.MAIL_PROVIDER === 'development' || env.MAIL_PROVIDER === 'none') return undefined
 if (env.MAIL_PROVIDER === 'rer') return { send: message => relayed(env, message) }
 return {
  async send(message) {
   return createMailSender({ provider: env.MAIL_PROVIDER, mode: 'production', apiKey: env.MAIL_API_KEY, ...(env.MAIL_PROVIDER === 'cloudflare' ? { accountId: env.MAIL_ACCOUNT_ID } : {}) }, env.MAIL_PROVIDER === 'cloudflare' ? { EMAIL: env.EMAIL } : {}).send(message)
  },
 }
}

async function relayed(env, message) {
 let status
 const sender = createMailSender({ provider: 'rer', mode: 'production', apiKey: env.MAIL_API_KEY, relayUrl: env.MAIL_RELAY_URL }, {
  async fetch(url, init) {
   const response = await fetch(url, init)
   status = response.status
   return response
  },
 })
 const result = await sender.send(message)
 if (status !== 400 || message.kind === undefined) return result
 // A relay that does not know `kind` refuses the whole mail and sends nothing. The person still needs their link.
 console.warn('The mail relay refused a mail that names its kind, so it goes without it', JSON.stringify({ deliveryId: message.deliveryId }))
 const { kind: _kind, ...plain } = message
 return sender.send(plain)
}
