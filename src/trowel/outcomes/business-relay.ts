import { createMailSender } from '../../modules/mail/index.mjs'
import type { Context, Release } from '../model.ts'

// Each measured inquiry reaches the company's Run Edit Run Business once, as
// product.lead_received, beside the installation's own mail relay URL. The body
// holds the type and the capture's random receipt. Nothing else leaves.
const perRun = 10 // Three subrequests each. Workers Free allows 50 per invocation.
const timeout = 10_000
const lease = 30_000 // Longer than one attempt. A lost Worker releases its claim.
const backoff = 300_000
const longest = 86_400_000

export const relayStates = ['reporting', 'held', 'unavailable'] as const
export const relayReasons = ['relay-not-configured', 'business-stopped', 'agents-paused',
  'business-paused', 'relay-refused-sender', 'relay-unavailable'] as const
type Reason = typeof relayReasons[number]
type Relay = { url: URL; apiKey: string }
type RelayBindings = {
  RER_DEMO?: string; AUTH_LOCAL?: string; MAIL_PROVIDER?: string; MAIL_RELAY_URL?: string; MAIL_API_KEY?: string
}

export function businessRelay(env: RelayBindings): Relay | undefined {
  const { MAIL_RELAY_URL: relayUrl, MAIL_API_KEY: apiKey } = env
  if (env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true' || env.MAIL_PROVIDER !== 'rer' || !relayUrl || !apiKey) return
  try {
    createMailSender({ provider: 'rer', mode: 'production', apiKey, relayUrl }) // the sender's own URL and key checks
    return { url: new URL('events', relayUrl), apiKey }
  } catch { return }
}

const stopped = 'EXISTS (SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1)'
const paused = `EXISTS (SELECT 1 FROM agent_door_state WHERE id=1
  AND (local_paused=1 OR json_extract(envelope,'$.paused')=1))`

/** Queue the receipt this capture transaction has just written, if it won. */
export function queueReport(ctx: Context, releaseId: string, receipt: string) {
  return ctx.db.prepare(`INSERT INTO tw_inquiry_reports(idempotency_key,queued_at)
    SELECT receipt_hash,recorded_at FROM tw_outcome_receipts WHERE release_id=? AND kind='lead' AND receipt_hash=?`)
    .bind(releaseId, receipt)
}

// One report is in flight at a time across the installation. A claim or a
// failed attempt sets next_at, which holds every waiting report until then.
// Failed reports go behind untried ones, so none can block the rest.
async function claim(db: D1Database) {
  const now = Date.now()
  return db.prepare(`UPDATE tw_inquiry_reports SET next_at=?
    WHERE idempotency_key=(SELECT idempotency_key FROM tw_inquiry_reports WHERE state='waiting'
        ORDER BY next_at,queued_at,idempotency_key LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM tw_inquiry_reports WHERE state='waiting' AND next_at>?)
      AND NOT ${stopped} AND NOT ${paused}
    RETURNING idempotency_key`).bind(now + lease, now).first<string>('idempotency_key')
}

async function post({ url, apiKey }: Relay, idempotency_key: string) {
  try {
    const response = await fetch(url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeout),
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'product.lead_received', idempotency_key }),
    })
    const { status } = response
    const delay = Number(response.headers.get('Retry-After')) * 1000 || 0
    if (status !== 400 && status !== 409) {
      await response.body?.cancel()
      return { status, code: '', delay }
    }
    const body = await response.json().catch(() => null) as { code?: unknown } | null
    const code = typeof body?.code === 'string' && /^[a-z0-9_]{1,80}$/.test(body.code) ? body.code : ''
    return { status, code, delay }
  } catch {
    return { status: 0, code: '', delay: 0 }
  }
}

/** Send what is due. Run it after the visitor's answer or from the schedule, never before a capture. */
export async function sendReports(db: D1Database, relay: Relay) {
  for (let sent = 0; sent < perRun; sent++) {
    const key = await claim(db)
    if (!key) return
    const { status, code, delay } = await post(relay, key)
    const reported = status === 201 || status === 200
    // Neither can succeed unchanged. An unexplained 409 may still be a pause, so it waits.
    const refused = status === 400 || status === 409 && !!code && code !== 'business_paused'
    const next = Date.now() + Math.min(longest, Math.max(backoff, delay))
    await db.prepare(`UPDATE tw_inquiry_reports SET state=?,answer=?,next_at=?
      WHERE idempotency_key=? AND state='waiting'`)
      .bind(reported ? 'reported' : refused ? 'refused' : 'waiting',
        status ? status + (code && ' ' + code) : 'no answer', reported || refused ? 0 : next, key).run()
    if (!reported && !refused) return
  }
}

function explain(answer: string | null): Reason | null {
  if (!answer) return null
  if (answer === '409 business_paused') return 'business-paused'
  return /^40[13]$/.test(answer) ? 'relay-refused-sender' : 'relay-unavailable'
}

/** What this release's local inquiry count means for the Business: every counted receipt is in exactly one group. */
export async function relayReport(ctx: Context, release: Release, days?: number) {
  const start = Date.parse(release.publishedAt)
  const [counts, hold] = await Promise.all([
    ctx.db.prepare(`SELECT COUNT(CASE WHEN p.state='reported' THEN 1 END) AS reported,
        COUNT(CASE WHEN p.state='waiting' THEN 1 END) AS waiting,
        COUNT(CASE WHEN p.state='refused' THEN 1 END) AS refused,
        COUNT(CASE WHEN p.state IS NULL THEN 1 END) AS localOnly
      FROM tw_outcome_receipts r LEFT JOIN tw_inquiry_reports p ON p.idempotency_key=r.receipt_hash
      WHERE r.release_id=? AND r.kind='lead' ${days ? 'AND r.recorded_at>=? AND r.recorded_at<?' : ''}`)
      .bind(release.id, ...(days ? [start, start + days * 86400000] : []))
      .first<{ reported: number; waiting: number; refused: number; localOnly: number }>(),
    ctx.db.prepare(`SELECT ${stopped} AS stopped, ${paused} AS paused,
      (SELECT answer FROM tw_inquiry_reports WHERE state='waiting' AND answer IS NOT NULL
        ORDER BY next_at DESC LIMIT 1) AS answer`)
      .first<{ stopped: number; paused: number; answer: string | null }>(),
  ])
  if (!counts || !hold) throw new Error('Could not read inquiry reports')
  const reason: Reason | null = !ctx.inquiryRelay ? 'relay-not-configured' : hold.stopped ? 'business-stopped' :
    hold.paused ? 'agents-paused' : explain(hold.answer)
  const state: typeof relayStates[number] = !ctx.inquiryRelay ? 'unavailable' : reason ? 'held' : 'reporting'
  return { state, reason, ...counts }
}
