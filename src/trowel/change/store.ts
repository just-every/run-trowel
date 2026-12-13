import { Invalid, type Context, type Revision } from '../model.ts'
import type { Direction, Plan, Receipt, Route } from './protocol.ts'
import type { Evidence, Snapshot } from './public.ts'

export type Phase = 'staged' | 'handed_off' | 'reserved' | 'skipped' | 'draft' | 'pending' |
  'uncertain' | 'provider_reported' | 'verification_failed' | 'verified' | 'reversed' | 'conflict' | 'failed'

export interface State {
  direction: Direction
  phase: Phase
  active: boolean
  expectedVersion: string
  route: Route | null
  provider: (Receipt & { recordedBy: string; recordedAt: string }) | null
  live: Evidence | null
  expectedLive: Snapshot | null
  preflight: { direction: Direction; result: 'conflict' | 'unavailable'; evidence: Evidence } | null
}

export interface Change {
  id: string
  plan: Plan
  seq: number
  actor: string
  stagedAt: string
  state: State
}

interface ChangeRow {
  id: string
  plan: string
  seq: number
  actor: string
  staged_at: string
  state: string | null
}

export interface Event {
  key: string
  actor: string
  at: string
  state: State
}

export async function revision(ctx: Context, id: string): Promise<{ body: Revision; html: string }> {
  const row = await ctx.db.prepare('SELECT body, html FROM tw_revisions WHERE id = ?')
    .bind(id).first<{ body: string; html: string }>()
  if (!row) throw new Invalid('Revision not found', 404)
  const body: Revision = JSON.parse(row.body)
  if (body?.id !== id || typeof row.html !== 'string') throw new Invalid('Revision storage is inconsistent', 409)
  return { body, html: row.html }
}

export async function scope(ctx: Context, publicUrl: string): Promise<void> {
  const url = new URL(publicUrl)
  if (url.hostname === new URL(ctx.origin).hostname ||
      !await ctx.db.prepare('SELECT origin FROM tw_change_public_origins WHERE origin = ?')
        .bind(url.origin).first()) {
    throw new Invalid('Public destination is outside the enrolled external origins', 403)
  }
}

export function initial(direction: Direction, expectedVersion: string): State {
  return {
    direction,
    phase: 'staged',
    active: false,
    expectedVersion,
    route: null,
    provider: null,
    live: null,
    expectedLive: null,
    preflight: null,
  }
}

export async function load(ctx: Context, id: string): Promise<Change> {
  const row = await ctx.db.prepare(
    'SELECT c.id, c.plan, c.seq, c.actor, c.staged_at, e.state FROM tw_changes c ' +
    'LEFT JOIN tw_change_events e ON e.change_id = c.id AND e.seq = c.seq WHERE c.id = ?',
  ).bind(id).first<ChangeRow>()
  if (!row) throw new Invalid('Change not found', 404)
  const plan: Plan = JSON.parse(row.plan)
  const state: State = row.state ? JSON.parse(row.state) : initial('forward', plan.expectedVersion)
  return { id, plan, seq: row.seq, actor: row.actor, stagedAt: row.staged_at, state }
}

export async function save(ctx: Context, id: string, plan: Plan): Promise<Change> {
  const { kind, providerUrl, resource, publicUrl } = plan.target
  const text = JSON.stringify(plan)
  await ctx.db.prepare(
    'INSERT INTO tw_changes (id, target_key, public_url, plan, actor, staged_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
  ).bind(id, JSON.stringify([kind, new URL(providerUrl).origin, resource]), publicUrl, text, ctx.actor, ctx.now).run()
  const change = await load(ctx, id)
  if (JSON.stringify(change.plan) !== text) throw new Invalid('Change id belongs to a different plan', 409)
  return change
}

export async function replay(ctx: Context, id: string, key: string, request: string): Promise<Event | null> {
  const event = await ctx.db.prepare(
    'SELECT request, actor, at, state FROM tw_change_events WHERE change_id = ? AND event_key = ?',
  ).bind(id, key).first<{ request: string; actor: string; at: string; state: string }>()
  if (!event) return null
  if (event.request !== request) throw new Invalid('Event key belongs to a different request', 409)
  return { key, actor: event.actor, at: event.at, state: JSON.parse(event.state) }
}

export async function append(
  ctx: Context, change: Change, key: string, request: string, state: State,
): Promise<{ event: Event; fresh: boolean }> {
  try {
    const result = await ctx.db.prepare(
      'INSERT INTO tw_change_events (change_id, seq, event_key, request, actor, at, active, state) ' +
      'SELECT id, seq + 1, ?, ?, ?, ?, ?, ? FROM tw_changes WHERE id = ? AND seq = ?',
    ).bind(key, request, ctx.actor, ctx.now, Number(state.active), JSON.stringify(state), change.id, change.seq).run()
    if (result.meta.changes) return { event: { key, actor: ctx.actor, at: ctx.now, state }, fresh: true }
  } catch (error) {
    if (!String(error).includes('UNIQUE constraint failed: tw_change')) throw error
  }
  const event = await replay(ctx, change.id, key, request)
  if (event) return { event, fresh: false }
  throw new Invalid('Change or destination is busy or has advanced. Check its state before trying again', 409)
}
