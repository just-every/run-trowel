import { Invalid, type Context, type Input } from '../model.ts'
import { requestKey } from './form.ts'
import { withinRetention } from './retention.ts'

export const criterion = 'fit-v1'
export const definition = 'The business verified that the stated need fits the offer and the requester wants follow-up. Rule out only if either condition is known to be false. Otherwise leave unknown.'

export const coverage = 'All native inquiries by original release, including outside the split. Unknown includes expired, erased and unassessed requests. No sales or experiment attribution.'

export const latestQualification = `LEFT JOIN lead_qualifications q ON q.lead_id=r.id
  AND q.version=(SELECT MAX(version) FROM lead_qualifications WHERE lead_id=r.id)`

export async function qualify(ctx: Context, form: URLSearchParams) {
  const fields = ['releaseId','id','version','criterion','decision']
  const { releaseId, id, version, decision } = Object.fromEntries(form)
  if (form.size !== fields.length || fields.some(key => !form.get(key)) ||
      !requestKey.test(releaseId) || !/^[a-f0-9]{64}$/.test(id) ||
      !/^(0|[1-9]\d{0,14})$/.test(version) || form.get('criterion') !== criterion ||
      !['qualified','ruled_out','unknown'].includes(decision)) throw new Invalid('Check qualification')

  // Compare the observed head and retention in the insert itself. Clearing a
  // decision advances the version too, so an old unreviewed form stays stale.
  const saved = await ctx.db.prepare(`INSERT INTO lead_qualifications
      (lead_id,version,criterion,decision,recorded_at)
    SELECT r.id,?,?,?,?
    FROM lead_receipts r ${latestQualification}
    WHERE r.release_id=? AND r.id=? AND r.synthetic=0 AND r.erased_at IS NULL
      AND ${withinRetention} AND COALESCE(q.version,0)=?
      AND COALESCE(q.decision,'unknown')<>?
      AND EXISTS (SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')
    RETURNING version`)
    .bind(Number(version)+1,criterion,decision,Date.parse(ctx.now),releaseId,id,ctx.now,Number(version),decision,ctx.actor).first()
  if (!saved) throw new Invalid('Request unavailable or decision unchanged. Reopen Requests before correcting.',409)
  return releaseId
}

export interface QualificationCounts {
  releaseId: string
  total: number
  qualified: number
  ruledOut: number
  unknown: number
}

// Count all accepted native inquiries, even after contact erasure. Only
// retained evidence under this definition can move a receipt out of unknown.
export function qualificationQuery(ctx: Context, id: string) {
  return ctx.db.prepare(`
    WITH decisions AS (
      SELECT f.release_id, r.id, CASE WHEN r.erased_at IS NULL AND ${withinRetention}
        AND q.criterion=? THEN q.decision END AS decision
      FROM lead_forms f LEFT JOIN lead_receipts r ON r.release_id=f.release_id AND r.synthetic=0
      ${latestQualification}
      WHERE f.release_id=?
    )
    SELECT release_id AS releaseId, COUNT(id) AS total,
      COUNT(CASE WHEN decision='qualified' THEN 1 END) AS qualified,
      COUNT(CASE WHEN decision='ruled_out' THEN 1 END) AS ruledOut,
      COUNT(id)-COUNT(CASE WHEN decision IN ('qualified','ruled_out') THEN 1 END) AS unknown
    FROM decisions GROUP BY release_id`).bind(ctx.now,criterion,id)
}

export async function qualificationCounts(ctx: Context, releaseId: string, compare?: string) {
  const ids = compare === undefined ? [releaseId] : [releaseId,compare]
  const rows = await ctx.db.batch<QualificationCounts>(ids.map(id => qualificationQuery(ctx,id)))
  return rows.flatMap(row => row.results)
}

export async function qualification(ctx: Context, input: Input) {
  const { releaseId, compareReleaseId } = input
  if (typeof releaseId !== 'string' || !requestKey.test(releaseId) ||
      compareReleaseId !== undefined && (typeof compareReleaseId !== 'string' ||
        !requestKey.test(compareReleaseId) || compareReleaseId === releaseId)) throw new Invalid('Select distinct releases')
  const releases = await qualificationCounts(ctx,releaseId,compareReleaseId)
  if (releases.length !== (compareReleaseId ? 2 : 1)) throw new Invalid('Request form unavailable',404)
  return { criterion, definition, releases, coverage }
}
