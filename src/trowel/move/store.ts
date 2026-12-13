import { type Context } from '../model.ts'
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
  await ctx.db.prepare(
    'INSERT INTO tw_move_plans (id, campaign, kind, body, created_at, actor) VALUES (?, ?, ?, ?, ?, ?) ' +
    'ON CONFLICT(id) DO NOTHING',
  ).bind(id, campaign, kind, body, ctx.now, ctx.actor).run()
  return id
}

export function markApplied(ctx: Context, id: string) {
  return ctx.db.prepare(
    'UPDATE tw_move_plans SET applied_at = ?, applied_by = ? WHERE id = ? AND applied_at IS NULL',
  ).bind(ctx.now, ctx.actor, id)
}
