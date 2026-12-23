import { Invalid, type Context } from '../model.ts'
import type { Labels } from '../outcomes/labels.ts'
import { countedOn, kept, personReceipt, receiptHash } from '../outcomes/receipts.ts'
import { digest, visitKeys, type Visit } from './receipts.ts'
import type { Arm } from './store.ts'

// A replay can cross an update. Its receipt from before then still counts, unmarked.
const unmarked = 'NOT EXISTS (SELECT 1 FROM tw_outcome_receipts WHERE release_id=? AND kind=? AND receipt_hash=?)'

// A replay of the same presentation must generate the same handoff. Neither
// raw identifier goes in a URL or in the outcome ledger.
export async function present(ctx: Context, id: string, arm: Arm, visit: Visit, releaseId: string, leads: boolean, labels: Labels) {
  const [assignment, key] = await visitKeys(id, visit)
  const reference = await digest(id, leads ? 'form' : 'handoff', visit.visitId)
  const column = leads ? 'form_hash' : 'click_hash'
  const hash = await receiptHash(releaseId, leads ? 'lead' : 'click', reference)
  const visitHash = await receiptHash(releaseId, 'visit', reference)
  const now = Date.parse(ctx.now)
  const [shown] = await ctx.db.batch([
    ctx.db.prepare(`UPDATE tw_experiment_visits
      SET exposed_at=COALESCE(exposed_at, ?), ${column}=?
      WHERE experiment_id=? AND id=? AND assignment_id=? AND EXISTS (
        SELECT 1 FROM tw_experiment_assignments a JOIN tw_experiments e ON e.id=a.experiment_id
        WHERE e.id=? AND a.id=? AND a.arm=? AND a.expires_at>? AND a.withdrawn=0 AND e.finished IS NULL
      )`).bind(now, hash, id, key, assignment, id, assignment, arm, now),
    ctx.db.prepare(`INSERT OR IGNORE INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at,labels)
      SELECT ?, 'visit', ?, ?, ? FROM tw_experiment_visits WHERE ${column}=? AND ${unmarked}`)
      .bind(releaseId, personReceipt(visitHash), countedOn(now), kept(labels), hash, releaseId, 'visit', visitHash),
  ])
  if (!shown.meta.changes) throw new Invalid('The experiment changed. Reload the page.', 409)
  return reference
}

export async function click(ctx: Context, releaseId: string, clickId: string, labels?: Labels) {
  const hash = await receiptHash(releaseId, 'click', clickId)
  const now = Date.parse(ctx.now)
  const [clicked] = await ctx.db.batch([
    ctx.db.prepare(`UPDATE tw_experiment_visits SET clicked_at=COALESCE(clicked_at,?)
      WHERE click_hash=? AND exposed_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM tw_experiment_assignments a JOIN tw_experiments e ON e.id=a.experiment_id
        WHERE e.id=tw_experiment_visits.experiment_id AND a.id=tw_experiment_visits.assignment_id
          AND a.expires_at>? AND a.withdrawn=0 AND e.finished IS NULL
      )`).bind(now, hash, now),
    ctx.db.prepare(`INSERT OR IGNORE INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at,labels)
      SELECT ?, 'click', ?, clicked_at-clicked_at%86400000, ? FROM tw_experiment_visits WHERE click_hash=? AND clicked_at IS NOT NULL AND ${unmarked}`)
      .bind(releaseId, personReceipt(hash), kept(labels), hash, releaseId, 'click', hash),
  ])
  return clicked.meta.changes === 1
}

// Only the signed goal handler calls this. Resolve the original click, never
// the currently routed experiment. Late trials still count for the release.
export async function confirm(ctx: Context, releaseId: string, clickId: string, goal: string, eventId: string, occurredAt: number) {
  const hash = await receiptHash(releaseId, 'click', clickId)
  const row = await ctx.db.prepare(`SELECT e.id,
      json_extract(e.config,'$.controlReleaseId') AS control,
      json_extract(e.config,'$.treatmentReleaseId') AS treatment
    FROM tw_experiment_visits v
    JOIN tw_experiments e ON e.id=v.experiment_id
    WHERE v.click_hash=? AND v.exposed_at<=v.clicked_at AND v.clicked_at<=?
      AND COALESCE(json_extract(e.config,'$.metric'),'confirmed')='confirmed' AND json_extract(e.config,'$.goal')=?`)
    .bind(hash, occurredAt, goal).first<{ id:string, control:string, treatment:string }>()
  if (!row) throw new Invalid('No matching experiment click', 409)
  const receipt = await receiptHash(releaseId, 'goal', eventId)
  const otherRelease = releaseId === row.control ? row.treatment : row.control
  const otherReceipt = await receiptHash(otherRelease, 'goal', eventId)
  // Late trials have no visit goal_receipt. Check both release ledgers inside
  // the same transaction so a retry cannot move the event to the other arm.
  const uncounted = `NOT EXISTS (
    SELECT 1 FROM tw_outcome_receipts WHERE kind='goal' AND
      ((release_id=? AND receipt_hash=?) OR (release_id=? AND receipt_hash=?))
  )`
  const receipts = [releaseId, receipt, otherRelease, otherReceipt]
  const experimentReceipt = await digest(row.id, 'goal', eventId)
  const now = Date.parse(ctx.now)
  await ctx.db.batch([
    ctx.db.prepare(`UPDATE OR IGNORE tw_experiment_visits SET goal_receipt=?
      WHERE click_hash=? AND goal_receipt IS NULL AND EXISTS (
        SELECT 1 FROM tw_experiment_assignments a
        WHERE a.experiment_id=? AND a.id=tw_experiment_visits.assignment_id AND a.expires_at>? AND a.withdrawn=0
      ) AND ${uncounted}`).bind(experimentReceipt, hash, row.id, now, ...receipts),
    ctx.db.prepare(`INSERT OR IGNORE INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at)
      SELECT ?, 'goal', ?, ? FROM tw_experiment_visits v JOIN tw_experiment_assignments a
        ON a.experiment_id=v.experiment_id AND a.id=v.assignment_id
      WHERE v.click_hash=? AND a.withdrawn=0 AND ${uncounted} AND NOT EXISTS (
        SELECT 1 FROM tw_experiment_visits other WHERE other.experiment_id=v.experiment_id
          AND other.goal_receipt=? AND other.id<>v.id
      )`).bind(releaseId, receipt, countedOn(now), hash, ...receipts, experimentReceipt),
  ])
}
