import { businessRelay } from '../../outcomes/business-relay.ts'

// The company's shared opt-out list, beside its mail relay. Contract:
// https://app.runeditrun.com/agents/mail-relay.md, "Mail to people outside the company".
const timeout = 10_000
export const optedOutCode = 'business_mail_recipient_opted_out'

export type Standing = 'allowed' | 'opted_out' | 'outside_mail_off' | 'recipient_invalid' | 'relay_refused_sender' | 'relay_unanswered'
export interface RelayAnswer { status: number; body: Record<string, unknown> | null; delay: number }
export type OptOutRelay = NonNullable<ReturnType<typeof optOutRelay>>

/** At most 64 KB of JSON. Anything else reads as no answer. */
export async function relayBody(response: Response): Promise<Record<string, unknown> | null> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0, text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 65_536) return null
      text += decoder.decode(value, { stream: true })
    }
    const body: unknown = JSON.parse(text + decoder.decode())
    return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
  } catch { return null }
  finally { void reader.cancel().catch(() => {}) }
}

export function optOutRelay(env: Parameters<typeof businessRelay>[0]) {
  const relay = businessRelay(env)
  // The separate Managed company-domain sender reaches only the owner and has no outside doors.
  if (!relay || relay.url.pathname.includes('/managed-mail/domain/')) return
  const { apiKey, url } = relay

  async function ask(door: 'status' | 'opt-outs', body: object): Promise<RelayAnswer> {
    try {
      const response = await fetch(new URL('/api/managed-mail/outside/' + door, url), {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeout),
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      return { status: response.status, body: await relayBody(response), delay: Number(response.headers.get('Retry-After')) * 1000 || 0 }
    } catch { return { status: 0, body: null, delay: 0 } }
  }

  return {
    /** Whether outside mail may go to this one person now. Only a complete answer says yes. */
    async standing(email: string): Promise<Standing> {
      const { status, body } = await ask('status', { emails: [email] })
      if (status === 401) return 'relay_refused_sender'
      if (status !== 200 || !body || !Array.isArray(body.opted_out) || !Array.isArray(body.invalid)) return 'relay_unanswered'
      // One address was asked about, so any entry is about this person, however the relay writes it.
      if (body.opted_out.length) return 'opted_out'
      if (body.invalid.length) return 'recipient_invalid'
      return body.outside === 'on' ? 'allowed' : body.outside === 'off' ? 'outside_mail_off' : 'relay_unanswered'
    },
    /** What became of accepted mail, by the relay's message ID. */
    async outcomes(messageIds: string[]) {
      const { status, body } = await ask('status', { messageIds })
      const found = new Map<string, { outcome: string; reason: string | null }>()
      if (status !== 200 || !Array.isArray(body?.sends)) return found
      for (const row of body.sends) {
        if (typeof row?.messageId === 'string' && typeof row.outcome === 'string') {
          found.set(row.messageId, { outcome: row.outcome, reason: typeof row.reason === 'string' ? row.reason : null })
        }
      }
      return found
    },
    /** Every accepted call counts as a new stop. Call it once per stop. */
    optOut: (email: string) => ask('opt-outs', { emails: [email] }),
  }
}
