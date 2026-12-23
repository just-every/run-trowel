import branding from '../../branding.json' with { type: 'json' }
import { authConfig, operatorAuth, runtimeBindings, type Bindings } from '../../auth.server.ts'
import { createAgentDoor, INSTALLER_GRANT_PATH, operatorAuthPeople, type Trust } from '../../modules/agent-door/index.ts'
import { ACCESS_REVOCATION_PATH } from '../../modules/agent-access-revocation/index.ts'
import type { Command } from '../model.ts'
import { replyMail } from '../leads/reply/mail.ts'
import { relayMail, replyGaps } from '../leads/reply/relay-mail.ts'
import { optOutRelay } from '../leads/stops/relay.ts'
import { requestReceiver } from '../leads/delivery.ts'
import { configuredHandoff } from '../outcomes/handoff.ts'
import { businessRelay } from '../outcomes/business-relay.ts'
import { maxBodyBytes, privateQualificationCalls } from './qualification-wire.ts'
import { answers, unpairedAnswers } from './answers.ts'
import { firstPage, instructions } from './guidance.ts'
import { agentAccess, agentRegistry } from './tools.ts'
import { capabilities, seed, specialist } from './surface.ts'

export { agentInvocation, bindAgentCommands, type AgentAccess, type AgentInvocation } from './tools.ts'
export { agentSurface } from './surface.ts'

interface OwnerClaimBindings {
  RER_OWNER_CLAIM_ISSUER?: string
  RER_OWNER_CLAIM_INSTALLATION_ID?: string
  RER_OWNER_CLAIM_APP_ORIGIN?: string
  RER_OWNER_CLAIM_PUBLIC_KEYS?: string
}

function trust(env: Bindings & OwnerClaimBindings): Trust | null {
  const { RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_APP_ORIGIN: appOrigin, RER_OWNER_CLAIM_PUBLIC_KEYS: keys } = env
  if ([issuer, installationId, appOrigin, keys].every(value => value === undefined)) return null
  if (!issuer || !installationId || !keys || appOrigin !== undefined && appOrigin !== env.AUTH_ORIGIN) {
    throw new TypeError('Invalid owner-claim trust for the agent door')
  }
  const publicKeys: unknown = JSON.parse(keys)
  if (!publicKeys || typeof publicKeys !== 'object' || Array.isArray(publicKeys) || !Object.keys(publicKeys).length) {
    throw new TypeError('Invalid owner-claim public key ring')
  }
  return { issuer, installationId, appOrigin: env.AUTH_ORIGIN, publicKeys: publicKeys as Trust['publicKeys'] }
}

const paths = new Set([
  '/mcp', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp',
  '/api/rer/agent-policy', '/api/rer/agent-decisions', ACCESS_REVOCATION_PATH, INSTALLER_GRANT_PATH, '/agents',
])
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
  if (!paths.has(url.pathname) && !url.pathname.startsWith('/agents/api/') && !/^\/agents\/approvals\/[^/]+$/.test(url.pathname)) return null
  const bindings = runtimeBindings(env)
  if (url.origin !== bindings.AUTH_ORIGIN) return Response.json({ code: 'origin_refused' }, { status: 403 })
  const access = agentAccess(commands)
  const people = operatorAuthPeople({
    db: bindings.DB,
    allowList: authConfig(bindings).allowList,
    session: request => operatorAuth(bindings).getSession(request),
  })
  const business = trust(bindings)
  return createAgentDoor({
    limits:{maxBodyBytes}, seed, name: branding.name, specialist, origin: bindings.AUTH_ORIGIN, trust: business, db: bindings.DB,
    people, ...agentRegistry(commands, people.person, configuredHandoff(bindings)?.destination, requestReceiver(bindings), relayMail(bindings) ?? replyMail(bindings), !!businessRelay(bindings), !!optOutRelay(bindings), replyGaps(bindings)), capabilities, prompts, answers: business ? answers : unpairedAnswers,
    instructions,
    ...(access.companyPolicy ? { companyPolicy: access.companyPolicy } : {}),
    ...(access.nativeProof ? { nativeProof: access.nativeProof } : {}),
    ...(access.currentScopes ? { currentScopes: access.currentScopes } : {}),
    ...(access.localCredentials ? { localCredentials: access.localCredentials } : {}),
  }).handle(url.pathname === '/mcp' ? privateQualificationCalls(request) : request)
}
