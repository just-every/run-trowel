import { field, type Context } from '../model.ts'
import { release } from '../publishing.ts'
import { eraseLead, expireLeads, withinRetention } from './retention.ts'

export async function inbox(ctx: Context, releaseId: string, page: number) {
  const publication = await release(ctx, releaseId)
  await expireLeads(ctx)
  const { results } = await ctx.db.prepare(`SELECT r.id,r.email,r.captured_at AS capturedAt,r.marketing,
      (SELECT outcome FROM lead_attempts WHERE lead_id=r.id ORDER BY id DESC LIMIT 1) AS delivery
    FROM lead_receipts r
    WHERE r.release_id=? AND r.erased_at IS NULL AND r.synthetic=0 AND ${withinRetention}
    ORDER BY r.captured_at DESC,r.id LIMIT 51 OFFSET ?`).bind(releaseId, ctx.now, (page-1)*50)
    .all<{id:string,email:string,capturedAt:string,marketing:number,delivery:string|null}>()
  return { publication: publication.body, results:results.slice(0,50), more: results.length > 50 }
}

export async function eraseFromInbox(ctx: Context, input: Record<string,string>) {
  const releaseId = field(input, 'releaseId', 128)
  await eraseLead(ctx, releaseId, field(input, 'id', 128))
  return releaseId
}
