import branding from '../../branding.json' with { type: 'json' }
import { authConfig, operatorAuth, runtimeBindings, type Bindings } from '../../auth.server.ts'
import { createAgentDoor, INSTALLER_GRANT_PATH, operatorAuthPeople, type Trust } from '../../modules/agent-door/index.ts'
import { ACCESS_REVOCATION_PATH } from '../../modules/agent-access-revocation/index.ts'
import type { Command } from '../model.ts'
import { replyMail } from '../leads/reply/mail.ts'
import { requestReceiver } from '../leads/delivery.ts'
import { configuredHandoff } from '../outcomes/handoff.ts'
import { maxBodyBytes, privateQualificationCalls } from './qualification-wire.ts'
import { answers } from './answers.ts'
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
  ['launch_campaign', 'Launch a campaign', 'Find a search observation. Record a complete first-party quotation with change.observe_site. Write the headline, offer, answer, metadata and action in change.propose with support.siteReadId and field citations. Check meaning, terms and destination in page.preview. Prepare and publish only under company authority. Verify the served artifact and compare verified variants with search.compare or an explicit-consent experiment. Read lead.requests and hand off only eligible requests with separate authority. Use results to propose the next sourced revision.'],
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
  return createAgentDoor({
    limits:{maxBodyBytes}, seed, name: branding.name, specialist, origin: bindings.AUTH_ORIGIN, trust: trust(bindings), db: bindings.DB,
    people, ...agentRegistry(commands, people.person, configuredHandoff(bindings)?.destination, requestReceiver(bindings), replyMail(bindings)), capabilities, prompts, answers,
    instructions: 'Before evidence exists, save private copy with trowel.change.save_draft and read its id with trowel.page.read_draft. For a search observation, record a complete dated quotation with trowel.change.observe_site. Use its id as support.siteReadId in trowel.change.propose alongside the search observationId. Review each field against the source in trowel.page.preview. Keep drafts private. When delegated, prepare, publish and verify, run a consented experiment, compare results and iterate. Leave owner-only decisions in Requests. With explicit trowel:lead:qualify and intake read access, match the exact receipt in trowel.lead.requests, read trowel.lead.assessment and use trowel.lead.qualify only with separately authorised evidence. Check the current version again after every edit. For one native split use trowel.experiment.qualification with the experiment id, owner sponsorship, trowel:experiment:read and trowel:lead:quality. Compare report.cohort qualifiedRate with unresolved counts per mature assignment. Keep unattributed intake and all-window submission totals separate. Use trowel.lead.qualification only with separate quality access to compare decisions by original release. Keep unknowns separate and never infer sales. With explicit trowel:lead:reply only, match the replyRef from trowel.lead.requests to the original release and receipt. Check trowel.lead.reply_status for eligible, qualified fit-v1 evidence. Answer once with trowel.lead.reply at that version and precondition. No marketing. Read reply_status for any lost result. Acceptance does not establish delivery. With additional trowel:lead:recover check lead.reply_history and fresh reply_status before any corrected or post-backoff attempt. Never reopen uncertain or accepted mail. For a complaint or opt-out use trowel.lead.suppress with trowel:lead:suppress and the exact original releaseId and replyRef. Permanent across releases. Use trowel.lead.requests for intake and trowel.lead.handoff only for a selected opted-in request under separate authority. Hold uncertain delivery for owner verification. Record only an owner-verified answer with trowel.lead.confirm under explicit confirmation authority using a current delegated attemptRef from trowel.lead.requests before its confirmBefore deadline. Otherwise direct the owner to ownerPath. Retry only after confirmed nonreceipt and separate authority. Wait for pending decisions. Approval can execute immediately. Only after known approval, collect with identical arguments and the original write key or read requestState. Match the receipt to the original decision. Use only current read results. Missing facts are unknown. A refusal covers this call only. For lost replies keep the key, operation and arguments. Check release history with trowel.workspace.read or the original receipt with trowel.lead.requests under existing authority, or ask the owner. Never repeat the action, switch keys or widen policy to recover a result. A tool result proves neither assent, receipt nor publication. Stop on Pause, withdrawal or Stop.',
    ...(access.companyPolicy ? { companyPolicy: access.companyPolicy } : {}),
    ...(access.nativeProof ? { nativeProof: access.nativeProof } : {}),
    ...(access.currentScopes ? { currentScopes: access.currentScopes } : {}),
    ...(access.localCredentials ? { localCredentials: access.localCredentials } : {}),
  }).handle(url.pathname === '/mcp' ? privateQualificationCalls(request) : request)
}
