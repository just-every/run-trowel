import { Invalid, type Context, type Release } from '../model.ts'

export const inquiryCoverage = 'Measured non-synthetic public form captures only, once per accepted request. DNT, GPC, prefetch, verification and splits without eligible participation can leave intake unmeasured. Outstanding ordinary forms from 0.1.24 count only toward intake. Earlier receipts retain their original coverage. A count proves neither delivery nor reading.'

type Kind = 'visit' | 'click' | 'lead' | 'goal'
type Counts = { visits: number; clicks: number; leads: number; goals: number }

export function checkEventId(eventId: unknown): asserts eventId is string {
  if (typeof eventId !== 'string' || !eventId || eventId.length > 128 || /[^a-zA-Z0-9._:-]/.test(eventId)) {
    throw new Invalid('Use an opaque eventId')
  }
}

// Stable opaque event IDs are generated independently of visitor data.
export async function receiptHash(releaseId: string, kind: Kind, eventId: string) {
  checkEventId(eventId)
  const bytes = new TextEncoder().encode(JSON.stringify([releaseId, kind, eventId]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function record(ctx: Context, release: Release, kind: Kind, eventId: string): Promise<void> {
  const hash = await receiptHash(release.id, kind, eventId)
  const result = await ctx.db.prepare(
    'INSERT INTO tw_outcome_receipts (release_id, kind, receipt_hash, recorded_at) VALUES (?, ?, ?, ?) ' +
    'ON CONFLICT (release_id, kind, receipt_hash) DO NOTHING',
  ).bind(release.id, kind, hash, Date.parse(ctx.now)).run()
  if (!result.success) throw new Error('Could not record outcome')
}

export async function summary(ctx: Context, release: Release, days?: number): Promise<Counts> {
  const start = Date.parse(release.publishedAt)
  const range = days ? [start, start + days * 86400000] : []
  const counts = await ctx.db.prepare(`
    SELECT COUNT(CASE WHEN kind = 'visit' THEN 1 END) AS visits,
           COUNT(CASE WHEN kind = 'click' THEN 1 END) AS clicks,
           COUNT(CASE WHEN kind = 'lead' THEN 1 END) AS leads,
           COUNT(CASE WHEN kind = 'goal' THEN 1 END) AS goals
    FROM tw_outcome_receipts WHERE release_id = ?
    ${days ? 'AND recorded_at >= ? AND recorded_at < ?' : ''}
  `).bind(release.id, ...range).first<Counts>()
  if (!counts) throw new Error('Could not read outcomes')
  return counts
}

export async function loadRelease(ctx: Context, id: string): Promise<Release> {
  const row = await ctx.db.prepare('SELECT body FROM tw_releases WHERE id = ?').bind(id).first<{ body: string }>()
  if (!row) throw new Invalid('Release not found', 404)
  const release = JSON.parse(row.body) as Release
  if (release.id !== id) throw new Error('Release ID does not match its stored body')
  return release
}
