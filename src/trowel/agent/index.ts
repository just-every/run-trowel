import branding from '../../branding.json' with { type: 'json' }
import { authConfig, operatorAuth, runtimeBindings, type Bindings } from '../../auth.server.ts'
import { createAgentDoor, isAgentDoorPath, operatorAuthPeople } from '../../modules/agent-door/index.ts'
import { businessTrust } from '../../business-trust.ts'
import type { Command } from '../model.ts'
import { replyMail } from '../leads/reply/mail.ts'
import { relayMail, replyGaps } from '../leads/reply/relay-mail.ts'
import { optOutRelay } from '../leads/stops/relay.ts'
import { STOP_ROUND } from '../leads/stops/company-stops.ts'
import { requestReceiver } from '../leads/delivery.ts'
import { noticeSetup } from '../leads/notices/mail.ts'
import { configuredHandoff } from '../outcomes/handoff.ts'
import { goalReceiver } from '../outcomes/reported-goals.ts'
import { businessRelay } from '../outcomes/business-relay.ts'
import { pageChecks } from '../sites/pages.ts'
import { maxBodyBytes, privateQualificationCalls } from './qualification-wire.ts'
import { answers, unpairedAnswers } from './answers.ts'
import { firstPage, instructions } from './guidance.ts'
import { ownKeys } from './own-keys.ts'
import { agentAccess, agentRegistry } from './tools.ts'
import { capabilities, seed, specialist } from './surface.ts'

export { agentInvocation, bindAgentCommands, type AgentAccess, type AgentInvocation } from './tools.ts'
export { agentSurface } from './surface.ts'

const prompts = [
  ['launch_campaign', 'Launch a campaign', firstPage],
  ['fix_crawl_issue', 'Fix a crawl issue', 'Start with a retained observation on the owned site. Link the smallest proposed fix to that observation, preview the revision, and verify the published evidence. Record the exact prerequisite if publication is held.'],
  ['investigate_answer_gap', 'Investigate an answer-discovery gap', 'Start from an owned property and dated answer evidence. Check source scope and coverage, propose a grounded buyer answer and compare the verified release with a comparable outcome window.'],
].map(([name, title, text]) => ({
  name: name!, title, description: text, clauses: ['PAGE-AGENT-001'],
  messages: () => [{ role: 'user', content: { type: 'text', text } }],
}))

export async function agentResponse(request: Request, env: Bindings, commands: Record<string, Command>): Promise<Response | null> {
  const url = new URL(request.url)
  if (!isAgentDoorPath(url.pathname)) return null
  const bindings = runtimeBindings(env)
  if (url.origin !== bindings.AUTH_ORIGIN) return Response.json({ code: 'origin_refused' }, { status: 403 })
  const access = agentAccess(commands)
  const business = businessTrust(bindings), relay = optOutRelay(bindings)
  const people = operatorAuthPeople({
    db: bindings.DB,
    allowList: authConfig(bindings).allowList,
    session: request => operatorAuth(bindings).getSession(request),
    // Without a Business there is no Open to prove anybody by, and the signed-in owner decides.
    ...(business ? { provesPerson: (request: Request) => operatorAuth(bindings).provesPerson!(request) } : {}),
    // A key outlives the session that makes it, so an owner whom mail reaches confirms first.
    provenNow: request => operatorAuth(bindings).provenWhereMailReaches!(request),
  })
  return createAgentDoor({
    limits:{maxBodyBytes}, seed, name: branding.name, specialist, origin: bindings.AUTH_ORIGIN, trust: business, db: bindings.DB, ownKeys,
    imports: { setting: bindings.RER_IMPORT_DOOR },
    people, ...agentRegistry(commands, people.person, configuredHandoff(bindings)?.destination, requestReceiver(bindings), relayMail(bindings) ?? replyMail(bindings), !!businessRelay(bindings), relay, replyGaps(bindings),
      { goalReceiver: goalReceiver(bindings), notices: noticeSetup(bindings), pageChecks: pageChecks(bindings) }), capabilities, prompts, answers: business ? answers : unpairedAnswers,
    instructions: `${instructions} ${STOP_ROUND(seed, !!relay)}`,
    ...(access.companyPolicy ? { companyPolicy: access.companyPolicy } : {}),
    ...(access.nativeProof ? { nativeProof: access.nativeProof } : {}),
    ...(access.currentScopes ? { currentScopes: access.currentScopes } : {}),
    ...(access.localCredentials ? { localCredentials: access.localCredentials } : {}),
  }).handle(url.pathname === '/mcp' ? privateQualificationCalls(request) : request)
}
