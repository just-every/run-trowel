import { field, Invalid, type Command, type Context, type Input } from '../model.ts'
import { key, readCheck, receipt, route, target, type Artifact, type Direction, type Plan } from './protocol.ts'
import { digest, maxHtmlBytes, observe, restorable, sameSnapshot, uniqueFragment } from './public.ts'
import { append, initial, load, replay, revision, save, scope, type Change, type Event, type State } from './store.ts'

async function artifactHash(html: string): Promise<string> {
  if (html.length > maxHtmlBytes) throw new Invalid('Revision HTML exceeds the byte limit', 413)
  const bytes = new TextEncoder().encode(html)
  if (bytes.length > maxHtmlBytes) throw new Invalid('Revision HTML exceeds the byte limit', 413)
  return digest(bytes)
}

function ends(plan: Plan, direction: Direction): [Artifact, Artifact] {
  return direction === 'forward' ? [plan.before, plan.after] : [plan.after, plan.before]
}

async function material(ctx: Context, artifact: Artifact) {
  const { html } = await revision(ctx, artifact.revision)
  if (await artifactHash(html) !== artifact.sha256) throw new Invalid('Staged artifact changed', 409)
  return { ...artifact, html }
}

async function bundle(ctx: Context, plan: Plan, direction: Direction, expectedVersion: string) {
  const [before, after] = ends(plan, direction)
  const [from, to] = await Promise.all([material(ctx, before), material(ctx, after)])
  return { target: plan.target, expectedVersion, before: from, after: to }
}

async function stage(ctx: Context, input: Input) {
  const id = key(input, 'id')
  const destination = target(input.target)
  const expectedVersion = field(input, 'expectedVersion')
  await scope(ctx, destination.publicUrl)
  const after = await revision(ctx, field(input, 'revision', 128))
  const previous = after.body.previous
  if (typeof previous !== 'string' || !previous || previous === after.body.id || previous.length > 128) {
    throw new Invalid('A distinct previous revision is required for reversal', 409)
  }
  const before = await revision(ctx, previous)
  const [beforeHash, afterHash] = await Promise.all([artifactHash(before.html), artifactHash(after.html)])
  const beforeCheck = readCheck(input.beforeCheck, beforeHash, destination.publicUrl)
  const afterCheck = readCheck(input.afterCheck, afterHash, destination.publicUrl)
  if (JSON.stringify(beforeCheck) === JSON.stringify(afterCheck) ||
      (beforeCheck.kind === 'fragment' && (!uniqueFragment(before.html, beforeCheck.html) ||
        (afterCheck.kind !== 'redirect' && after.html.includes(beforeCheck.html)))) ||
      (afterCheck.kind === 'fragment' && (!uniqueFragment(after.html, afterCheck.html) ||
        (beforeCheck.kind !== 'redirect' && before.html.includes(afterCheck.html))))) {
    throw new Invalid('Public checks must distinguish the two revisions')
  }
  const plan: Plan = {
    target: destination,
    expectedVersion,
    before: { revision: before.body.id, sha256: beforeHash, check: beforeCheck },
    after: { revision: after.body.id, sha256: afterHash, check: afterCheck },
  }
  const change = await save(ctx, id, plan)
  return {
    id, actor: change.actor, stagedAt: change.stagedAt, state: change.state,
    preview: {
      target: plan.target,
      expectedVersion,
      before: { ...plan.before, html: before.html },
      after: { ...plan.after, html: after.html },
    },
  }
}

function operation(change: Change, direction: Direction): string {
  return change.id + ':' + direction
}

function result(change: Change, event: Event, replayed: boolean) {
  return {
    id: change.id,
    target: change.plan.target,
    operation: event.state.route && event.state.phase !== 'skipped' ? operation(change, event.state.direction) : null,
    event,
    replayed,
  }
}

function inProgress(state: State): boolean {
  return state.active && state.provider?.status !== 'published' &&
    state.provider?.status !== 'conflict' && state.provider?.status !== 'failed'
}

function handoff(direction: Direction): Command {
  return async (ctx, input) => {
    const id = key(input, 'id')
    const eventKey = key(input, 'key')
    const via = route(input.route)
    const request = JSON.stringify(['handoff', direction, via])
    const change = await load(ctx, id)
    const skipped = via.kind === 'prohibited' ? { direction, reason: via.reason } : null
    const prior = await replay(ctx, id, eventKey, request)
    if (prior) return { ...result(change, prior, true), ...(skipped && { skipped }) }
    const { plan, state } = change
    const reverseVersion = state.direction === 'forward' && state.provider?.status === 'published'
      ? state.provider.version : null
    const updating = state.direction === direction && inProgress(state) && via.kind !== 'permitted'
    const starting = direction === 'forward' ? state.phase === 'staged' : reverseVersion !== null
    if (!starting && !updating) {
      throw new Invalid('The operation is already open or has no confirmed state to reverse', 409)
    }
    if (via.kind === 'prohibited') {
      // Preserve an in-flight operation and its lock while refusing the requested act.
      const next: State = starting && direction === 'forward'
        ? { ...state, route: via, phase: 'skipped', preflight: null } : state
      const { event, fresh } = await append(ctx, change, eventKey, request, next)
      return { ...result(change, event, !fresh), skipped }
    }
    await scope(ctx, plan.target.publicUrl)
    const version = direction === 'reverse' && reverseVersion !== null ? reverseVersion : state.expectedVersion
    let next: State
    if (updating) {
      next = { ...state, phase: 'reserved', route: via }
    } else {
      const [from, to] = ends(plan, direction)
      const evidence = await observe(plan.target.publicUrl, from.check, to.check)
      const known = direction === 'reverse' && state.live && restorable(state.live) ? state.live.response : null
      if (!restorable(evidence) || (known ? !sameSnapshot(evidence.response, known) : !evidence.matches)) {
        const preflight = {
          direction,
          result: evidence.outcome === 'unavailable' ? 'unavailable' as const : 'conflict' as const,
          evidence,
        }
        const { event, fresh } = await append(ctx, change, eventKey, request, { ...state, preflight })
        return result(change, event, !fresh)
      }
      next = {
        ...initial(direction, version),
        active: true,
        phase: via.kind === 'permitted' ? 'handed_off' : 'reserved',
        route: via,
        expectedLive: evidence.response,
      }
    }
    const prepared = await bundle(ctx, plan, direction, version)
    const { event, fresh } = await append(ctx, change, eventKey, request, next)
    const response = result(change, event, !fresh)
    if (!fresh) return response
    const instruction = { route: via, operation: response.operation, ...prepared, publicBefore: next.expectedLive }
    return via.kind === 'permitted'
      ? { ...response, action: instruction } : { ...response, prerequisite: instruction }
  }
}

function checkOperation(change: Change, claimed: string): State {
  const { state } = change
  if (!state.route || state.phase === 'skipped' || claimed !== operation(change, state.direction)) {
    throw new Invalid('Operation does not match an external handoff', 409)
  }
  return state
}

async function record(ctx: Context, input: Input) {
  const id = key(input, 'id')
  const eventKey = key(input, 'key')
  const claimed = field(input, 'operation', 140)
  const reported = receipt(input)
  const request = JSON.stringify(['receipt', claimed, reported])
  const change = await load(ctx, id)
  const prior = await replay(ctx, id, eventKey, request)
  if (prior) return result(change, prior, true)
  const state = checkOperation(change, claimed)
  const [, to] = ends(change.plan, state.direction)
  if (!state.active || state.provider?.status === 'published' ||
      ((state.provider?.status === 'failed' || state.provider?.status === 'conflict') &&
       reported.status !== 'published' && reported.status !== 'conflict')) {
    throw new Invalid('The operation cannot accept that provider report', 409)
  }
  if (reported.revision !== to.revision || reported.expectedVersion !== state.expectedVersion ||
      (reported.status === 'published' && reported.version === state.expectedVersion)) {
    throw new Invalid('Provider report does not match the handed-off revisions', 409)
  }
  const phase = reported.status === 'published' ? 'provider_reported'
    : reported.status === 'failed' ? 'uncertain' : reported.status
  const next: State = {
    ...state, phase,
    provider: { ...reported, recordedBy: ctx.actor, recordedAt: ctx.now },
    live: null, preflight: null,
  }
  const { event, fresh } = await append(ctx, change, eventKey, request, next)
  return result(change, event, !fresh)
}

async function reconcile(ctx: Context, input: Input) {
  const id = key(input, 'id')
  const eventKey = key(input, 'key')
  const claimed = field(input, 'operation', 140)
  const request = JSON.stringify(['reconcile', claimed])
  const change = await load(ctx, id)
  const prior = await replay(ctx, id, eventKey, request)
  if (prior) return result(change, prior, true)
  const state = checkOperation(change, claimed)
  await scope(ctx, change.plan.target.publicUrl)
  const [from, to] = ends(change.plan, state.direction)
  const live = await observe(change.plan.target.publicUrl, to.check, from.check)
  let { phase, active } = state
  if (state.provider?.status === 'published') {
    if (live.outcome === 'http' && live.matches) {
      phase = state.direction === 'forward' ? 'verified' : 'reversed'
      active = false
    } else {
      phase = 'verification_failed'
    }
  } else if (state.provider?.status === 'conflict' && restorable(live)) {
    active = false
  } else if (state.provider?.status === 'failed' && state.expectedLive &&
             restorable(live) && sameSnapshot(live.response, state.expectedLive)) {
    phase = 'failed'
    active = false
  }
  const { event, fresh } = await append(ctx, change, eventKey, request, { ...state, live, phase, active })
  return result(change, event, !fresh)
}

export const commands: Record<string, Command> = {
  'change.stage': stage,
  'change.handoff': handoff('forward'),
  'change.record_receipt': record,
  'change.reverse': handoff('reverse'),
  'change.reconcile': reconcile,
}
