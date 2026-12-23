import { storageProblem } from './trowel/readiness.ts'
import { overdueSchedule } from './trowel/schedule.ts'
import { expireReplayCalls } from './modules/agent-door/index.ts'
import { expireLeads, forgetWritten } from './trowel/leads/retention.ts'
import { businessRelay, sendReports } from './trowel/outcomes/business-relay.ts'
import { optOutRelay } from './trowel/leads/stops/relay.ts'
import { expireStops, settleComplaints, settleReplies, shareStops } from './trowel/leads/stops/share.ts'
import { replyMail } from './trowel/leads/reply/mail.ts'
import { expireNotices, sendNotices } from './trowel/leads/notices/index.ts'
import { noticeMail } from './trowel/leads/notices/mail.ts'
import { moved, trowel } from './trowel/http'
import { withDemo } from './modules/demo/index.mjs'
import { expireSignInRows } from './modules/operator-auth/index.mjs'
import { rejectedResponse } from './base/rejected-response'
import start from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { deploymentHealth } from './base/deployment-health'
import { lobbyResponse } from './base/lobby'
import { setupStateResponse } from './base/setup-state'
import { authResponse, operatorAuth, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'

/** wrangler.jsonc declares the same. */
const fiveMinutes = '2-59/5 * * * *'
const api = new Hono<{ Bindings: Bindings }>()
api.get('/health', async context => {
  const { env } = context
  const problem = await storageProblem(env.DB)
  if (problem) return context.json({ status: 'unavailable', ok: false, ...problem }, 503)
  // A late schedule harms no visitor, so the installation stays healthy.
  const schedule = await overdueSchedule(env.DB)
  return context.json({ status: 'ok', ...deploymentHealth(env), ...(schedule && { schedule }) })
})

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export default withDemo<Bindings, ExportedHandler<Bindings>>({
  async scheduled(event, env) {
    const db = env.DB, relay = businessRelay(env), optOuts = optOutRelay(env), ownMail = replyMail(runtimeBindings(env)), mail = noticeMail(env)
    const notices = [() => expireNotices(db), ...(mail ? [() => sendNotices(db, mail, env.AUTH_ORIGIN)] : [])]
    // One trigger every five minutes, for the mails that wait. The rest runs once an hour, as ever.
    const hourly = event.cron !== fiveMinutes || new Date(event.scheduledTime).getUTCMinutes() === 17
    // What must be forgotten goes first. One failure holds up nothing else and is still reported.
    const work = !hourly ? notices : [
      () => expireLeads({ db, origin: env.AUTH_ORIGIN, now: new Date().toISOString(), actor: 'retention' }),
      () => forgetWritten(db),
      () => expireStops(db),
      () => expireReplayCalls({ options: { db }, now: Date.now }),
      // A counter names who came by a keyed digest. It is of no use once its window has passed.
      async () => operatorAuth(runtimeBindings(env)).expireLimits(),
      // Nor is a session or a sign-in link that ended a month ago.
      () => expireSignInRows(db),
      ...notices,
      ...(relay ? [() => sendReports(db, relay)] : []),
      ...(optOuts ? [() => shareStops(db, optOuts), () => settleReplies(db, optOuts)] : []),
      ...(ownMail ? [() => settleComplaints(db, ownMail)] : []),
    ]
    const errors: unknown[] = []
    for (const run of work) await run().catch(error => errors.push(error))
    if (errors.length) throw errors[0]
  },
  async fetch(request, env, execution) {
    const asset = await staticAssetResponse(request, env)
    if (asset) return asset
    const auth = await authResponse(request, env, work => execution.waitUntil(work))
    if (auth) return auth
    // The installed variant: the Lobby at / and the public claim state it reads.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const state = await setupStateResponse(request, runtimeBindings(env))
    if (state) return state
    const former = await moved(request, runtimeBindings(env))
    if (former) return former
    const lobby = await lobbyResponse(request, runtimeBindings(env), identity, undefined, request => operatorAuth(runtimeBindings(env)).getSession(request))
    if (lobby) return lobby
    const product = await trowel(request, runtimeBindings(env), work => execution.waitUntil(work))
    if (product) return product
    return rejectedResponse(request, await dispatch(request, () => api.fetch(request, env, execution), async () => noTransform(await start.fetch(request))))
  },
} satisfies ExportedHandler<Bindings>)
