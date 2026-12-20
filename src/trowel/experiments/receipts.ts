import { Invalid } from '../model.ts'
import type { Context, Input } from '../model.ts'
import type { Arm } from './store.ts'

export interface Visit {
  assignmentId: string
  visitId: string
}

interface Assignment {
  arm: Arm
  expires_at: number
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function visitFrom(input: Input): Visit {
  const { assignmentId, visitId } = input
  if (typeof assignmentId !== 'string' || assignmentId.length !== 36 || !uuid.test(assignmentId) ||
      typeof visitId !== 'string' || visitId.length !== 36 || !uuid.test(visitId) || assignmentId === visitId) {
    throw new Invalid('Check assignmentId and visitId')
  }
  return { assignmentId, visitId }
}

export async function digest(experimentId: string, kind: string, value: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([experimentId, kind, value]))
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}

export function visitKeys(experimentId: string, visit: Visit): Promise<[string, string]> {
  return Promise.all([
    digest(experimentId, 'assignment', visit.assignmentId),
    digest(experimentId, 'visit', visit.visitId),
  ])
}

export async function reserveVisit(
  ctx: Context, experimentId: string, visit: Visit, windowSeconds: number, treatmentPercent = 50,
): Promise<Assignment | undefined> {
  const [assignmentId, visitId] = await visitKeys(experimentId, visit)
  const now = Date.parse(ctx.now)
  const expiresAt = now + windowSeconds * 1000
  // Reject the incomplete range so every percentile has the same probability.
  const draw = new Uint8Array(1)
  do { crypto.getRandomValues(draw) } while (draw[0]! >= 200)
  const arm = draw[0]! % 100 < treatmentPercent ? 'treatment' : 'control'
  const [, , lookup] = await ctx.db.batch<Assignment>([
    ctx.db.prepare(`
      INSERT INTO tw_experiment_assignments (experiment_id, id, arm, expires_at)
      SELECT id, ?2, ?3, ?4 FROM tw_experiments
      WHERE id = ?1 AND started IS NOT NULL AND finished IS NULL
        AND NOT EXISTS (SELECT 1 FROM tw_experiment_visits WHERE experiment_id = ?1 AND id = ?5)
      ON CONFLICT(experiment_id, id) DO NOTHING
    `).bind(experimentId, assignmentId, arm, expiresAt, visitId),
    ctx.db.prepare(`
      INSERT INTO tw_experiment_visits (experiment_id, id, assignment_id)
      SELECT a.experiment_id, ?2, a.id FROM tw_experiment_assignments a
      JOIN tw_experiments e ON e.id = a.experiment_id
      WHERE e.id = ?1 AND a.id = ?3 AND a.expires_at > ?4 AND a.withdrawn = 0 AND e.finished IS NULL
      ON CONFLICT(experiment_id, id) DO NOTHING
    `).bind(experimentId, visitId, assignmentId, now),
    ctx.db.prepare(`
      SELECT a.arm, a.expires_at FROM tw_experiment_visits v
      JOIN tw_experiment_assignments a ON a.experiment_id = v.experiment_id AND a.id = v.assignment_id
      JOIN tw_experiments e ON e.id = v.experiment_id
      WHERE v.experiment_id = ?1 AND v.id = ?2 AND a.id = ?3
        AND a.expires_at > ?4 AND a.withdrawn = 0 AND e.finished IS NULL
    `).bind(experimentId, visitId, assignmentId, now),
  ])
  if (!lookup) throw new Error('D1 assignment lookup is missing')
  return lookup.results[0]
}

export async function exposeVisit(ctx: Context, experimentId: string, visit: Visit, arm: Arm): Promise<boolean> {
  const [assignmentId, visitId] = await visitKeys(experimentId, visit)
  const result = await ctx.db.prepare(`
    UPDATE tw_experiment_visits SET exposed_at = ?4
    WHERE experiment_id = ?1 AND id = ?2 AND assignment_id = ?3 AND exposed_at IS NULL
      AND EXISTS (
        SELECT 1 FROM tw_experiment_assignments a JOIN tw_experiments e ON e.id = a.experiment_id
        WHERE a.experiment_id = ?1 AND a.id = ?3 AND a.arm = ?5 AND a.expires_at > ?4 AND a.withdrawn = 0 AND e.finished IS NULL
      )
  `).bind(experimentId, visitId, assignmentId, Date.parse(ctx.now), arm).run()
  return result.meta.changes === 1
}

export async function convertVisit(
  ctx: Context, experimentId: string, visit: Visit, eventId: string, occurredAt: number,
): Promise<boolean> {
  const [[assignmentId, visitId], goalReceipt] = await Promise.all([
    visitKeys(experimentId, visit),
    digest(experimentId, 'goal', eventId),
  ])
  const result = await ctx.db.prepare(`
    UPDATE OR IGNORE tw_experiment_visits SET goal_receipt = ?4
    WHERE experiment_id = ?1 AND id = ?2 AND assignment_id = ?3 AND goal_receipt IS NULL
      AND exposed_at <= ?5 AND EXISTS (
        SELECT 1 FROM tw_experiment_assignments
        WHERE experiment_id = ?1 AND id = ?3 AND expires_at > ?6 AND withdrawn = 0
      )
  `).bind(experimentId, visitId, assignmentId, goalReceipt, occurredAt, Date.parse(ctx.now)).run()
  return result.meta.changes === 1
}
