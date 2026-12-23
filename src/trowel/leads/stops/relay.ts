import { businessRelay } from '../../outcomes/business-relay.ts'
import { RELAY_STOPS } from './company-stops.ts'

// The company's shared opt-out list, beside its mail relay. Contract:
// https://app.runeditrun.com/agents/mail-relay.md, "Mail to people outside the company".
const timeout = 10_000
/** The relay turned a mail down because the person said stop. */
export const saidStop = (code: unknown) => RELAY_STOPS.includes(String(code))

/** Whose limit a 429 of the relay hit. By the contract an unknown one counts as the company's. */
export const relayLimits = ['person', 'opted_out', 'tool', 'email_domain', 'company', 'owner', 'platform'] as const
export type RelayLimit = typeof relayLimits[number]
export const relayLimit = (value: unknown): RelayLimit | undefined =>
  typeof value !== 'string' ? undefined : relayLimits.find(limit => limit === value) ?? 'company'

/** The relay gave no usable answer about anybody. */
interface Unheard { standing: 'relay_refused_sender' | 'relay_limited' | 'relay_unanswered'; limit?: RelayLimit; delay: number }
/** What the relay says about one person. `optedOutAt` is when it last heard them say stop, null when it does not know. */
interface Heard { standing: 'allowed' | 'opted_out' | 'outside_mail_off' | 'recipient_invalid' | 'relay_unanswered'; optedOutAt: number | null }
export type Answer = Unheard | Heard
export type OptOutRelay = NonNullable<ReturnType<typeof optOutRelay>>

/** At most 512 KB of JSON, which holds an answer about 500 people. Anything else reads as no answer. */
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
      if (size > 524_288) return null
      text += decoder.decode(value, { stream: true })
    }
    const body: unknown = JSON.parse(text + decoder.decode())
    return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
  } catch { return null }
  finally { void reader.cancel().catch(() => {}) }
}

const plain = (email: unknown) => String(email).toLowerCase()

/** The times in `opt_outs`, by address. One the relay has no time for is left out. */
function times(rows: unknown) {
  const found = new Map<string, number>()
  for (const row of Array.isArray(rows) ? rows : []) {
    const at = typeof row?.at === 'string' ? Date.parse(row.at) : NaN
    if (Number.isFinite(at)) found.set(plain(row.email), at)
  }
  return found
}

export function optOutRelay(env: Parameters<typeof businessRelay>[0]) {
  const relay = businessRelay(env)
  // The separate Managed company-domain sender reaches only the owner and has no outside doors.
  if (!relay || relay.url.pathname.includes('/managed-mail/domain/')) return
  const { apiKey, url } = relay

  async function ask(door: 'status' | 'opt-outs', body: object) {
    try {
      const response = await fetch(new URL('/api/managed-mail/outside/' + door, url), {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeout),
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      return { status: response.status, body: await relayBody(response), delay: Number(response.headers.get('Retry-After')) * 1000 || 0 }
    } catch { return { status: 0, body: null, delay: 0 } }
  }

  /** What the relay says about these people, in their order. 'unplaced' when it names somebody who
   * is none of them as they are written here: ask about fewer. */
  async function standings(emails: string[]): Promise<Heard[] | Unheard | 'unplaced'> {
    const { status, body, delay } = await ask('status', { emails })
    if (status === 401) return { standing: 'relay_refused_sender', delay }
    if (status === 429) return { standing: 'relay_limited', limit: relayLimit(body?.limit), delay }
    if (status !== 200 || !body || !Array.isArray(body.opted_out) || !Array.isArray(body.invalid)) return { standing: 'relay_unanswered', delay }
    const { opted_out: listed, invalid, outside } = body
    const at = times(body.opt_outs)
    const rest = outside === 'on' ? 'allowed' : outside === 'off' ? 'outside_mail_off' : 'relay_unanswered'
    const dated = Array.isArray(body.opt_outs) ? body.opt_outs.map(row => plain(row?.email)) : []
    // A day for a stop of somebody who is not on the list is no clear answer about them.
    const standing = (out: boolean, bad: boolean, day: boolean) => out ? 'opted_out' : day ? 'relay_unanswered' : bad ? 'recipient_invalid' : rest
    // With one address asked about, any entry is about this person, however the relay writes it.
    if (emails.length === 1) return [{ standing: standing(!!listed.length, !!invalid.length, !!dated.length), optedOutAt: [...at.values()][0] ?? null }]
    const asked = new Set(emails.map(plain)), out = new Set(listed.map(plain)), bad = new Set(invalid.map(plain)), days = new Set(dated)
    if ([...out, ...bad, ...days].some(email => !asked.has(email))) return 'unplaced'
    return emails.map(plain).map(email => ({ standing: standing(out.has(email), bad.has(email), days.has(email)), optedOutAt: at.get(email) ?? null }))
  }

  return {
    standings,
    /** Whether outside mail may go to this one person now. Only a complete answer says yes. */
    async standing(email: string): Promise<Answer> {
      const heard = await standings([email])
      return Array.isArray(heard) ? heard[0]! : heard === 'unplaced' ? { standing: 'relay_unanswered', delay: 0 } : heard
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
    /** Each stop with the time it was said. `invalid` names those the relay cannot use, in lower case. */
    async optOut(stops: { email: string; at: string }[]) {
      const { status, body, delay } = await ask('opt-outs', { opt_outs: stops })
      return { status, delay, invalid: new Set(Array.isArray(body?.invalid) ? body.invalid.map(plain) : []) }
    },
  }
}
