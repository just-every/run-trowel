import { type Context } from '../model.ts'
import { run } from '../write.ts'
import { sha256 } from './input.ts'

export type Kind = 'source' | 'leads' | 'archive'

export interface PlanRow {
  id: string
  campaign: string
  kind: Kind
  body: string
  created_at: string
  actor: string
  applied_at: string | null
  applied_by: string | null
}

export function planId(kind: Kind, campaign: string, body: string): Promise<string> {
  return sha256(JSON.stringify([kind, campaign, body]))
}

export async function savePlan(ctx: Context, campaign: string, kind: Kind, body: string): Promise<string> {
  const id = await planId(kind, campaign, body)
  if (await ctx.db.prepare('SELECT 1 FROM tw_move_plans WHERE id = ?').bind(id).first()) return id
  await run(ctx, ctx.db.prepare(
    'INSERT INTO tw_move_plans (id, campaign, kind, body, created_at, actor) VALUES (?, ?, ?, ?, ?, ?) ' +
    'ON CONFLICT(id) DO NOTHING',
  ).bind(id, campaign, kind, body, ctx.now, ctx.actor))
  return id
}

/** An applied plan keeps its first time and person. The row still counts as changed, so its leads can follow. */
export function markApplied(ctx: Context, id: string) {
  return ctx.db.prepare(
    'UPDATE tw_move_plans SET applied_at = coalesce(applied_at, ?), applied_by = coalesce(applied_by, ?) WHERE id = ?',
  ).bind(ctx.now, ctx.actor, id)
}

/** Other applied lead files of the same page and account. A lead they share belongs to the plan that came first. */
export async function otherLeadPlans(ctx: Context, id: string) {
  const { results } = await ctx.db.prepare("SELECT other.id FROM tw_move_plans own JOIN tw_move_plans other ON other.campaign = own.campaign AND other.kind = 'leads' " +
    "AND other.id <> own.id AND other.applied_at IS NOT NULL AND json_extract(other.body, '$.namespace') = json_extract(own.body, '$.namespace') " +
    'WHERE own.id = ? ORDER BY other.applied_at').bind(id).all<{ id: string }>()
  return results.map(row => row.id)
}

export function markUndone(ctx: Context, id: string) {
  return ctx.db.prepare(
    'UPDATE tw_move_plans SET applied_at = NULL, applied_by = NULL WHERE id = ? AND applied_at IS NOT NULL',
  ).bind(id)
}
