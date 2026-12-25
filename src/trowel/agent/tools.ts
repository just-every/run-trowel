import {
  ToolRefusal, type AgentDoorOptions, type Person, type ToolContext, type ToolDefinition,
} from '../../modules/agent-door/index.ts'
import { Invalid, type Command, type Context, type Input } from '../model.ts'
import type { ReplyMail } from '../leads/reply/mail.ts'
import { proposalStanding, proposalSummary, replyContext, replyPermission, replyStanding, replySummary, replyTarget } from './reply.ts'
import { STOP_CALLS, STOP_SCOPES } from '../leads/stops/company-stops.ts'
import { elsewhereSummary } from '../leads/elsewhere.ts'
import { assessmentHead } from '../leads/qualification.ts'
import { readReport } from '../observations/store.ts'
import { outsideList } from '../leads/outside.ts'
import { normalized } from '../pages/support.ts'
import { loopbackOrigin } from '../publishing.ts'
import { lookSummary } from '../look/index.ts'
import { planLook } from '../look/store.ts'
import { agentWriter } from './write.ts'
import { nativeNext } from './answers.ts'
import { essentials, optional, roles, titles, type Role } from './catalogue.ts'
import { campaignOutput, recordStopOutput, stopsOutput, suppressionOutput, historyOutput, replyOutput, replyStatusOutput, experimentQualityOutput, assessmentOutput, qualifyOutput, qualificationOutput, recordElsewhereOutput, schemas, validateInput } from './input.ts'

type ReleaseAction = 'experiment.start' | 'experiment.finish' | 'release.publish' | 'release.rollback' | 'release.unpublish'
type ReleaseTarget = { id: string; revisionId: string; url: string; details?: string[] }
type OptionalTool = Pick<ToolDefinition, 'description' | 'inputSchema' | 'outputSchema' | 'classes' | 'classify' | 'authority' | 'target' | 'imports'> & {
  /** Also learns what this installation can do, so that nobody is asked for a yes to something it cannot. */
  summary?(input: Input, ctx: ToolContext & Pick<Context, 'pageChecks'>): ReturnType<NonNullable<ToolDefinition['summary']>>
}
type NativeAdapters = Pick<AgentDoorOptions, 'nativeProof' | 'companyPolicy' | 'currentScopes' | 'localCredentials'>

export interface AgentAccess extends NativeAdapters {
  /** Only for installations with a workspace-wide role independent of tool arguments. */
  discoveryRole?: (person: Person) => Role | null
  authorize(name: string, input: Input, caller: ToolContext): Promise<Role | null>
  describeRelease?: (name: ReleaseAction, input: Input, caller: ToolContext) => Promise<ReleaseTarget | null>
  optionalTools?: Partial<Record<keyof typeof optional, OptionalTool>>
  stepUp?: readonly string[]
}

export type AgentInvocation = ToolContext & { readonly role: Role }
const accessByRegistry = new WeakMap<Record<string, Command>, AgentAccess>()
const invocations = new WeakMap<Context, AgentInvocation>()

export function bindAgentCommands(commands: Record<string, Command>, access: AgentAccess): Record<string, Command> {
  const registry = Object.freeze({ ...commands })
  for (const key of access.stepUp ?? []) {
    if (!access.nativeProof || !Object.hasOwn(registry, key) ||
      !(Object.hasOwn(essentials, key) || Object.hasOwn(access.optionalTools ?? {}, key) && Object.hasOwn(optional, key))) {
      throw new TypeError('A step-up tool must have a registered native command and proof adapter')
    }
  }
  for (const key of ['release.publish', 'release.rollback', 'release.unpublish', 'experiment.start', 'experiment.finish']) {
    if (Object.hasOwn(registry, key) && !access.describeRelease) throw new TypeError('Live release tools require a native release description')
  }
  accessByRegistry.set(registry, access)
  return registry
}

export function agentAccess(commands: Record<string, Command>): AgentAccess {
  const access = accessByRegistry.get(commands)
  if (!access) throw new TypeError('Bind the native commands before mounting the agent door')
  return access
}

/** Native commands use the sponsor ID for access and the actor label in receipts. */
export function agentInvocation(ctx: Context): AgentInvocation | undefined {
  return invocations.get(ctx)
}

function refusal(error: unknown): never {
  if (error instanceof Invalid) {
    // Native messages are fixed product text naming the record; the door carries them with what to do next.
    switch (error.status) {
      case 400:
      case 422: throw new ToolRefusal('invalid_arguments', error.message, { next: nativeNext.invalid })
      case 403: throw new ToolRefusal('forbidden', error.message, { next: nativeNext.forbidden })
      case 404: throw new ToolRefusal('record_unavailable', error.message)
      case 413: throw new ToolRefusal('invalid_arguments', error.message, { next: nativeNext.large })
      case 409: throw new ToolRefusal('revision_conflict', error.message, { next: nativeNext.conflict })
    }
  }
  throw error
}

/** What a private record will say, word for word, for whoever is asked before it is saved. */
function written(name: string, input: Input): { text?: string } {
  const lines = (...parts: unknown[]) => ({ text: parts.filter(part => part !== undefined && part !== '').join('\n') })
  const number = (value: unknown) => value === null || value === undefined ? 'unknown' : String(value)
  if (name === 'search.snapshot_import') return lines(`Search “${input.query}”`, `Page ${input.url}`, `${input.start} to ${input.end}`,
    `Impressions ${number(input.impressions)} · clicks ${number(input.clicks)} · average position ${number(input.position)}`,
    `${input.source}, read on ${input.capturedAt} · ${input.coverage}`)
  if (name === 'change.observe_site') {
    const fact = input.fact as Input
    return lines(input.question, `“${fact.assertion}”`, `Read at ${fact.source} on ${fact.capturedAt}`)
  }
  if (name === 'change.save_draft') {
    const draft = input.draft as Input
    return lines(draft.title, draft.body, draft.notes)
  }
  if (name === 'change.propose') {
    const { heading, answer, title, description, indexed } = input.copy as Input, { offer, cta, href } = input.brief as Input
    return lines(input.ownHeading ? `Heading in the company’s own words, without a source: ${input.ownHeading}` : undefined, heading, answer, `Offer ${offer}`, `Button “${cta}” leads to ${href === 'lead' ? 'the inquiry form on the page' : URL.parse(String(href))?.href ?? href}`,
      `Title for search ${input.ownHeading && normalized(String(title)) === normalized(String(heading)) ? input.ownHeading : title}`, `Description for search ${description}`, indexed ? 'Search engines may list the page' : 'Search engines are asked not to list the page',
      input.requestReceiver && `Optional request sharing with ${input.requestReceiver}`)
  }
  return {}
}

function publicationUrl(value: string): boolean {
  const url = new URL(value)
  return !url.username && !url.password && (url.protocol === 'https:' || loopbackOrigin(url.origin))
}

const experimentRead = 'trowel:experiment:read'
const splitQuality = 'experiment.qualification'
const qualificationScope = 'trowel:lead:qualify'
const confirmationScope = 'trowel:lead:confirm'
const stopsScope = 'trowel:lead:stops'
/** Read and take, the same two calls in every tool of a company. */
const companyStops = (name: string) => name === 'stops.read' ? 'read' : name === 'stops.take' ? 'take' : undefined
const ownerEffects = new Set(['access', 'accounts', 'commitment', 'destructive', 'live', 'money', 'security'])

function allows(role: Role | null, required: Role): role is Role {
  return role !== null && Object.hasOwn(roles, role) && roles[role] >= roles[required]
}

export function agentRegistry(
  commands: Record<string, Command>, readPerson: (id: string) => Promise<Person | null>,
  goalDestination?: string, requestReceiver?: string, mail?: ReplyMail, inquiryRelay = false,
  sharedOptOuts?: Context['sharedOptOuts'], senderMissing: string[] = [], connected: Pick<Context, 'goalReceiver' | 'notices' | 'pageChecks'> = {},
): Pick<AgentDoorOptions, 'tools' | 'filterTools'> {
  const access = agentAccess(commands)
  const requiredRoles = new Map<string, Role>()

  function tool(name: string, role: Role, { summary, ...definition }: Omit<ToolDefinition, 'name' | 'title' | 'scope' | 'run' | 'summary'> & Pick<OptionalTool, 'summary'>): ToolDefinition {
    const command = commands[name]!
    const requireRole = definition.classes.some(risk => ownerEffects.has(risk)) ? 'owner' : role
    const fullName = 'trowel.' + name
    requiredRoles.set(fullName, requireRole)
    const [area] = name.split('.')
    const scope = definition.readOnly ? 'read' : requireRole === 'owner' ? 'manage' : 'write'
    const { classify, target, authority } = definition, stopCall = companyStops(name)
    async function guard(input: Input, ctx: ToolContext): Promise<AgentInvocation> {
      // The door enforces quality as the primary scope. Require experiment
      // access again at classification and execution, including held reads.
      if (name === splitQuality && !ctx.scopes.includes(experimentRead)) {
        throw new ToolRefusal('insufficient_scope', 'Experiment read access is also required.', { scope:experimentRead })
      }
      validateInput(name, definition.inputSchema, input)
      const person = await readPerson(ctx.person.id)
      if (!person?.active || person.id !== ctx.person.id) {
        throw new ToolRefusal('forbidden', 'The person this agent acts for is no longer an active member of this installation.',
          { next: 'Stop calling tools for this person. Report the access loss and leave any unresolved action for the owner to check.' })
      }
      const current = Object.freeze({ ...ctx, person: Object.freeze(person) })
      try {
        const role = await access.authorize(name, input, current)
        if (!allows(role, requireRole)) {
          throw new ToolRefusal('forbidden', `trowel.${name} needs the ${requireRole} role in this installation, which the person this agent acts for does not have.`,
            { role: requireRole, next: `Carry on with tools the ${role ?? 'current'} role allows; leave any unresolved action for the owner to check.` })
        }
        return Object.freeze({ ...current, role })
      } catch (error) { refusal(error) }
    }

    return {
      ...definition,
      name: fullName,
      title: stopCall ? STOP_CALLS[stopCall].title : titles[name] ?? name[0]!.toUpperCase() + name.slice(1).replace(/[._]/g, ' '),
      scope: replyPermission(name) ?? (
        stopCall ? STOP_SCOPES[stopCall] :
        name === 'lead.stops' || name === 'lead.record_stop' ? stopsScope :
        name === 'lead.confirm' ? confirmationScope :
        name === 'lead.assessment' || name === 'lead.qualify' || name === 'lead.record_elsewhere' ? qualificationScope :
        name === 'lead.qualification' || name === splitQuality ? 'trowel:lead:quality' : 'trowel:' + area + ':' + scope),
      clauses: ['PAGE-AGENT-001', ...definition.clauses],
      untrusted: true,
      ...(access.stepUp?.includes(name) ? { proof: 'native', proofKind: 'step_up' } : {}),
      async classify(input, ctx, completed) {
        const current = await guard(input, ctx)
        try { return await classify(input, current, completed) } catch (error) { refusal(error) }
      },
      ...(target ? { async target(input, ctx) { return target(input, await guard(input, ctx)) } } : {}),
      ...(summary ? { async summary(input, ctx) {
        const current = await guard(input, ctx)
        try { return await summary(input, { ...connected, ...current }) } catch (error) { refusal(error) }
      } } : {}),
      ...(typeof authority === 'function' ? {
        async authority(input, ctx) {
          const current = await guard(input, ctx)
          const effect = await authority(input, current)
          if (effect?.widens) {
            const subject = effect.subject.trim().toLowerCase()
            if (![current.person.id, current.person.email, current.agent.id].some(id => id.toLowerCase() === subject)) {
              throw new ToolRefusal('authority_widening_forbidden', `This call would widen access for ${effect.subject}, and an agent cannot widen anyone else's access.`)
            }
          }
          return effect
        },
      } : {}),
      async run(input, ctx) {
        const current = await guard(input, ctx)
        const context: Context = Object.freeze({
          ...connected,
          ...(!definition.readOnly && { agentWrite: agentWriter(ctx) }),
          ...(current.role === 'owner' && replyContext(name,current,mail,senderMissing)),
          ...(current.role === 'owner' && current.scopes.includes(qualificationScope)
            ? { qualificationAgent: { sponsor:current.person.id, agentId:current.agent.id, operationId:current.operationId } } : {}),
          ...(current.role === 'owner' && current.scopes.includes(confirmationScope)
            ? { confirmationSponsor: current.person.id } : {}),
          db: current.db, origin: current.origin, goalDestination, requestReceiver, inquiryRelay, sharedOptOuts, actor: current.actor.label, now: new Date(current.now()).toISOString(),
        })
        invocations.set(context, current)
        try {
          const result = await command(context, name === 'lead.handoff'
            ? { ...input, key: current.idempotencyKey } : input)
          return { result: Array.isArray(result) ? { items: result } : result && typeof result === 'object' ? result : { value: result ?? null } }
        } catch (error) { refusal(error) }
        finally { invocations.delete(context) }
      },
    }
  }

  const tools: ToolDefinition[] = []
  for (const name of Object.keys(essentials) as Array<keyof typeof essentials>) {
    if (!Object.hasOwn(commands, name) || typeof commands[name] !== 'function') continue
    const { role, description, facts, readOnly, clauses, exactRelease, imports } = essentials[name]
    const inputSchema = schemas[name], stopCall = companyStops(name)
    async function release(input: Input, ctx: ToolContext) {
      try {
        const resolved = await access.describeRelease!(name as ReleaseAction, input, ctx)
        if (!resolved) throw new ToolRefusal('record_unavailable', 'No release in this installation matches the revision or release this call named.')
        if (!publicationUrl(resolved.url)) {
          const message = 'This installation publishes at ' + new URL(resolved.url).origin + ', which is neither HTTPS nor this computer.'
          throw new ToolRefusal('release_destination_unavailable', message,
            { next: 'Set the installation origin to its HTTPS address, or run it on 127.0.0.1 or a localhost name for a local release.' })
        }
        return resolved
      } catch (error) { refusal(error) }
    }
    tools.push(tool(name, role, {
      description, readOnly, clauses, inputSchema,
      outputSchema: stopCall ? STOP_CALLS[stopCall].output : name === 'campaign.results' ? campaignOutput :
        name === 'lead.stops' ? stopsOutput : name === 'lead.record_stop' ? recordStopOutput :
        name==='lead.suppress' ? suppressionOutput : name==='lead.reply_history' ? historyOutput :
        name === 'lead.reply' || name === 'lead.propose_reply' ? replyOutput : name === 'lead.reply_status' ? replyStatusOutput :
        name === splitQuality ? experimentQualityOutput : name === 'lead.qualification' ? qualificationOutput :
        name === 'lead.assessment' ? assessmentOutput : name === 'lead.qualify' ? qualifyOutput :
        name === 'lead.record_elsewhere' ? recordElsewhereOutput : { type: 'object' },
      classes: facts.map(item => item.class), classify: input => {
        const classes = structuredClone(facts)
        if (name === 'lead.reply_status' && !input.checkDelivery) return classes.filter(item=>item.class!=='external')
        if (['experiment.list','page.list_drafts'].includes(name) ||
            name === 'search.observations' && ['runs','ranked'].includes(String(input.view)) ||
            name === 'lead.requests' && (input.releaseId || input.view) || name === 'workspace.read' && input.view) {
          classes[0]!.facts.measure = Number(input.limit ?? 50)
        }
        if (name === 'lead.stops') classes[0]!.facts.measure = Number(input.limit ?? 100)
        if (name === 'lead.record_stop' || name === 'stops.take') for (const item of classes) item.facts.measure = (input.stops as unknown[]).length
        if (name === 'search.report_import') for (const item of classes) item.facts.measure = (input.rows as unknown[]).length
        if (name === splitQuality || name === 'lead.qualification' && input.compareReleaseId) classes[0]!.facts.measure = 2
        return classes
      },
      ...(imports ? {imports} : {}),
      ...(replyPermission(name) ? {target:replyTarget} : {}),
      // The only tools that write to a customer. A handoff goes to the company's own processor.
      ...(name === 'lead.reply' ? {standing:replyStanding(mail)} : name === 'lead.propose_reply' ? {standing:proposalStanding(mail)} : {}),
      ...(exactRelease ? {
        async target(input, ctx) { return { kind: 'release', id: (await release(input, ctx)).id } },
        async summary(input, ctx) {
          const resolved = await release(input, ctx)
          return { target: { id: resolved.id, name: resolved.url },
            items: [
              ...(name.startsWith('experiment.') ? ['Experiment ' + input.id] : []),
              (name === 'experiment.start' ? 'Split revisions ' : 'Revision ') + resolved.revisionId,
              ...(resolved.details ?? []),
              'Expected live release ' + (input.expected ?? '(none)'),
            ] }
        },
      } : !readOnly ? {
        async summary(input, ctx) {
          if (name === 'lead.suppress') return {
            target:{id:String(input.replyRef)},
            items:['Permanently suppress replies to this address across all releases. No undo.',
              'Original release '+input.releaseId,
              ...(sharedOptOuts ? ['The company’s mail relay is told this address if it does not have it yet.'] : [])],
          }
          if (name === 'lead.record_stop') {
            // Approvers and the decision history see how many and from where, not who.
            const people = (input.stops as unknown[]).length
            return { items:[`Never answer ${people} ${people === 1 ? 'person' : 'people'} who told ${input.source} to stop. No undo.`,
              ...(sharedOptOuts ? ['The company’s mail relay is told about anyone it does not have yet.'] : [])] }
          }
          if (name === 'stops.take') return { items:[`Never answer ${(input.stops as unknown[]).length} people who said stop. No undo.`] }
          if (name === 'lead.reply') {
            return replySummary(input,ctx,mail)
          }
          if (name === 'lead.propose_reply') return proposalSummary(input,ctx,mail)
          if (name === 'lead.qualify') {
            // Resolve the selection before creating a hold and again on approval.
            // The native insert still guards the final race with an owner edit.
            const head = await assessmentHead(ctx.db,input,new Date(ctx.now()).toISOString(),ctx.person.id)
            if (!head || head.version !== input.version || head.decision === input.decision) {
              throw new ToolRefusal('revision_conflict', 'Assessment unavailable, unchanged or superseded.',
                { next:'Refresh lead.requests and lead.assessment. Recheck the evidence before any new decision.' })
            }
            const { fit, followUp, basis } = input.evidence as Input
            return {
              target: { id: String(input.assessmentRef) },
              items: ['Original release ' + input.releaseId, 'fit-v1 version ' + input.version + ' → ' + input.decision,
                'Offer fit ' + fit + ' · Follow-up wanted ' + followUp + ' · Source ' + basis,
                'Record this assessment only. No contact, delivery or sale.'],
            }
          }
          if (name === 'lead.record_elsewhere') return elsewhereSummary(input, ctx.db, new Date(ctx.now()).toISOString(), ctx.person)
          if (name === 'lead.confirm') return {
            target: { id: String(input.attemptRef) },
            items: ['Record the verified processor outcome for this attempt only. No dispatch or sale.'],
          }
          if (name === 'lead.handoff') return {
            target: { id: String(input.id), name: String(input.receiver) },
            items: ['Release ' + input.releaseId, 'Share email and marketing choice for this request only'],
          }
          // A faulty picture or an unread version never reaches a person.
          if (name === 'page.set_look') return { items: lookSummary(await planLook(ctx.db, input)) }
          if (name === 'search.report_import') {
            // Show the dates the rows really cover. A faulty report never reaches a person.
            const { rows, start, end } = await readReport(input, new Date(ctx.now()).toISOString())
            return { items: [`Record ${rows} search ${rows === 1 ? 'row' : 'rows'} from ${input.source}`,
              `Dates ${start} to ${end}`, 'Coverage ' + input.coverage] }
          }
          const id = input.revisionId ?? input.releaseId ?? input.observationId ?? input.previous ?? input.id
          return {
            ...(typeof id === 'string' ? { target: { id } } : {}),
            ...(name === 'change.save_draft' ? { items: [id ? 'Revise private editorial copy' : 'Save new private editorial copy'] } : {}),
            ...(name === 'release.verify' ? { items: ['Open the live page of this release and record whether it is the approved one'] } : {}),
            ...(typeof input.slug === 'string' ? { items: ['Page ' + input.slug] } : {}),
            ...written(name, input),
          }
        },
      } : {}),
    }))
  }

  for (const name of Object.keys(optional) as Array<keyof typeof optional>) {
    if (!Object.hasOwn(commands, name) || typeof commands[name] !== 'function' || !Object.hasOwn(access.optionalTools ?? {}, name)) continue
    const definition = access.optionalTools?.[name]
    if (!definition) continue
    const [role, readOnly, possibleClasses, clauses] = optional[name]
    const classes: readonly string[] = possibleClasses
    if (definition.inputSchema.additionalProperties !== false || definition.classes.some(risk => !classes.includes(risk)) ||
      definition.authority === 'none' || definition.classes.some(risk => risk === 'access' || risk === 'security') && typeof definition.authority !== 'function') {
      throw new TypeError('Invalid native agent declaration for ' + name)
    }
    tools.push(tool(name, role, { ...definition, readOnly, clauses: [...clauses] }))
  }
  if (typeof commands['lead.requests'] === 'function') {
    requiredRoles.set(outsideList.name, 'reader')
    tools.push({ ...outsideList, async run(input, ctx) {
      const person = await readPerson(ctx.person.id)
      if (!person?.active || !access.discoveryRole?.(person)) throw new ToolRefusal('forbidden', 'The person this agent acts for has no role in this installation.')
      return outsideList.run!(input, ctx)
    } })
  }
  tools.sort((a, b) => a.name.localeCompare(b.name))
  const { discoveryRole } = access
  return {
    tools,
    filterTools({ person, scopes }, names) {
      // The door already resolved this sponsor and checked scopes and policy.
      const role = discoveryRole?.(person) ?? null
      return names.filter(name => {
        if (name === 'trowel.' + splitQuality && (!scopes.includes(experimentRead) || !discoveryRole)) return false
        if (!discoveryRole) return true
        const required = requiredRoles.get(name)
        // Eligible door built-ins have no Trowel command.
        return required === undefined || allows(role, required)
      })
    },
  }
}
