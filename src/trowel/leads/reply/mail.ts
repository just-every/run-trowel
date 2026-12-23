import { reconsider } from './refusal.ts'
import type { Bindings } from '../../../auth.server.ts'
import { createMailSender } from '../../../modules/mail/index.mjs'
import { digest } from '../../revisions.ts'
import { emailAddress } from '../email.ts'
import { requestKey } from '../form.ts'
import type { Answer, RelayLimit } from '../stops/relay.ts'

export const subject = 'Re: Your request'
export const footer = 'Sent by the company’s automated assistant in response to your inquiry.'
export const lease = 60_000
/** Names one request without its address. Requests and an approval write it alike, to the second, so that the owner can match them. */
export const requestTime = (capturedAt:string) => capturedAt.slice(0,19).replace('T',' ')+' UTC'

export function mailbox(value: unknown) {
  try { return emailAddress(value) === value ? value : null }
  catch { return null }
}

// Resend domain and delivery reads use only installation/provider UUIDs.
// Discard private response fields, never follow a redirect or log a response.
async function lookup(kind:'domains'|'emails', id:string, apiKey:string) {
  if (!requestKey.test(id)) return null
  try {
    const response = await fetch('https://api.resend.com/'+kind+'/'+id,{
      headers:{Authorization:'Bearer '+apiKey}, redirect:'manual', signal:AbortSignal.timeout(5000),
    })
    const reader = response.body?.getReader()
    if (!reader || response.status!==200) {
      void reader?.cancel().catch(()=>{})
      return null
    }
    const decoder = new TextDecoder('utf-8',{fatal:true})
    let size=0, text=''
    try {
      for (;;) {
        const {done,value} = await reader.read()
        if (done) break
        size += value.length
        if (size>65536) return null
        text += decoder.decode(value,{stream:true})
      }
      const row = JSON.parse(text+decoder.decode())
      return row?.id===id && !row.error ? row : null
    } finally { void reader.cancel().catch(()=>{}) }
  } catch { return null }
}

/** Refusals about the company, not the answer. Nothing left and the answer can go later. */
export type Unsent = 'outside_mail_off' | 'domain_unsigned' | 'relay_refused_sender' | 'reply_address_forbidden'
export interface Sent {
  disposition:string, providerId:string|null, refusedStatus?:number, retryAt?:number|null
  reason?:Unsent|'opted_out'
  /** Whose limit a 429 of the company's relay hit. */
  limit?:RelayLimit
}
export interface ReplyMail {
  via:string
  fingerprint:Promise<string>
  /** Asked before every answer. Only 'allowed' lets one leave. Null when this sender cannot send at all. */
  ready(to:string): Promise<Answer|null>
  /** `closing` stands under the answer. Without one it says that an automated assistant wrote it. */
  send(deliveryId:string, to:string, text:string, closing?:string): Promise<Sent>
  delivery(id:string, to:string): Promise<string>
}

type SenderConfig = Parameters<typeof createMailSender>[0]
type Message = Parameters<ReturnType<typeof createMailSender>['send']>[0]

/** One send. Only a definite refusal leaves the request open. Anything unclear counts as sent. */
export async function dispatch(config:SenderConfig, binding:object, message:Message, known:(id:string|null)=>boolean): Promise<Sent> {
  try {
    // Per-call capture, including under concurrent sends. The pinned
    // adapter still owns transport, validation and outcome classification.
    let status = 0, delay:string|null = null
    const sender = createMailSender(config,{...binding,timeoutMilliseconds:10000,async fetch(url,init) {
      const response = await fetch(url,init)
      status = response.status
      delay = response.headers.get('Retry-After')
      return response
    }})
    const result = await sender.send(message)
    if (result.status==='accepted' && known(result.providerMessageId)) {
      return { disposition:'accepted', providerId:result.providerMessageId }
    }
    // A service bound to the Worker answers with its own code and no HTTP status.
    if ('EMAIL' in binding && !status) status = result.status==='rate_limited' ? 429 :
      result.status==='rejected' && result.code?.startsWith('cloudflare_') ? 400 : 0
    if (result.status==='rate_limited' && status===429 ||
        result.status==='rejected' && (result.code==='provider_rejected' || config.provider!=='resend') &&
        status>=400 && status<500 && ![408,409,429].includes(status)) {
      return { disposition:result.status, providerId:null, refusedStatus:status,
        retryAt:reconsider(status,delay,Date.now()) }
    }
  } catch { /* A lost response may hide a commit. */ }
  return { disposition:'uncertain', providerId:null }
}

/** What Resend says became of one answer that left with this sender address. */
export async function resendDelivery(id:string, to:string, from:string, apiKey:string) {
  const row = await lookup('emails',id,apiKey)
  if (row?.from===from && row.subject===subject && Array.isArray(row.to) && row.to.length===1 &&
      row.to[0]===to && ['delivered','bounced','complained','suppressed'].includes(row.last_event)) {
    return String(row.last_event)
  }
  return 'unconfirmed'
}

// Installing sign-in mail alone must never enable contact. Only the pinned
// provider, its verified sending domain and the installation mailbox may send.
export function replyMail(env:Bindings & {TROWEL_REPLY_DOMAIN_ID?:string}): ReplyMail|undefined {
  const {MAIL_API_KEY:apiKey,TROWEL_REPLY_DOMAIN_ID:domain} = env
  const from = mailbox(env.MAIL_FROM)
  if (env.AUTH_LOCAL!=='false' || env.RER_DEMO==='1' || env.MAIL_PROVIDER!=='resend' ||
      !apiKey || !domain || !requestKey.test(domain) || !from) return
  try {
    const config = {provider:'resend',mode:'production',apiKey} as const
    createMailSender(config) // validate installation at selection
    return {
      via: 'Resend',
      fingerprint: digest(JSON.stringify(['resend',domain,from])),
      async ready() {
        const row = await lookup('domains',domain,apiKey)
        return row?.status==='verified' && row.name===from.split('@')[1] &&
          (row.capabilities===undefined || row.capabilities?.sending==='enabled') ? {standing:'allowed',optedOutAt:null} : null
      },
      send: (deliveryId, to, text, closing=footer) => dispatch(config,{},{deliveryId,from,to:[to],subject,text:text+'\n\n'+closing},
        id=>!!id && requestKey.test(id)),
      delivery: (id, to) => resendDelivery(id,to,from,apiKey),
    }
  } catch { return }
}
