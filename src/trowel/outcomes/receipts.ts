import { Invalid, type Context, type Release } from '../model.ts'
import type { Labels } from './labels.ts'

export const inquiryCoverage = 'Measured non-synthetic public form captures only, once per accepted request. DNT, GPC, prefetch, verification and splits without eligible participation can leave intake unmeasured. So can a request that shows it is a machine. Outstanding ordinary forms from 0.1.24 count only toward intake. Earlier receipts retain their original coverage. A count proves neither delivery nor reading.'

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

// A visit or click counted with machines left out says so in its own receipt. Going back to an
// older version and forward again therefore stays visible, which one stored date could not show.
const mark = 'people-'
export const personReceipt = (hash: string) => mark + hash

/** A visitor gets the page and the link even while the database takes no writes,
 * as when its daily allowance is spent. The log says that a count is missing. */
export function uncounted(kind: Kind, error: unknown): undefined {
  console.error(`A ${kind} was served and not counted:`, error instanceof Error ? error.message : 'unknown error')
}

export const countingNote = 'Visits, clicks and measured inquiries leave out requests that say or show they are a machine: crawlers, link previews, uptime checks, scripts and headless browsers. A machine that sends all a browser sends still counts, and somebody who opens the page twice counts twice, so say visits, not people. leads counts requests: senders in lead.requests says how many addresses sent them. ' +
  'since is the first UTC day with only visits and clicks counted that way, or null when there is none yet. earlier is the part of these counts from before it, which can include machines: say so, and never compare it with a later count. ' +
  'A click means that somebody left for the other address. It does not show that they opened, started or finished anything there.'

const oneDay = 86400000
/** A count keeps the UTC day it belongs to and no time. */
export const countedOn = (time: number) => time - time % oneDay
/** The first `days` UTC dates of a release, beginning with the one it was published on. */
export function firstDays(release: Pick<Release, 'publishedAt'>, days: number): [from: number, to: number] {
  const from = countedOn(Date.parse(release.publishedAt))
  return [from, from + days * oneDay]
}

export type Earlier = Omit<Counts, 'goals'>
type Window = readonly [from: number, to: number]

/** Since when machines are left out, and how much of each window was counted before that, by release ID or slug.
 * An inquiry carries no mark because its key also goes to the Business. It follows the visits around it. */
export async function counting(ctx: Context, by: 'id' | 'slug', names: string[], windows: Window[]) {
  // Every visit ever counted is read here, so read it once. Only what an older version counted needs the second look.
  const { results: rules } = await ctx.db.prepare(`SELECT t.${by} AS name,
      MIN(CASE WHEN r.receipt_hash LIKE '${mark}%' THEN r.recorded_at END) AS since,
      MAX(r.receipt_hash NOT LIKE '${mark}%' AND r.kind<>'lead') AS older
    FROM tw_outcome_receipts r JOIN tw_releases t ON t.id=r.release_id
    WHERE t.${by} IN (SELECT value FROM json_each(?)) AND r.kind<>'goal' GROUP BY 1`).bind(JSON.stringify(names))
    .all<{ name: string, since: number | null, older: number }>()
  const older = rules.filter(row => row.older).map(row => row.name)
  const { results } = !older.length ? { results: [] } : await ctx.db.prepare(`WITH counted AS (
      SELECT t.${by} AS name, r.kind, r.recorded_at AS at, r.receipt_hash LIKE '${mark}%' AS marked
      FROM tw_outcome_receipts r JOIN tw_releases t ON t.id=r.release_id
      WHERE t.${by} IN (SELECT value FROM json_each(?)) AND r.kind<>'goal'
    ), unmarked AS (
      SELECT name, MAX(at) AS last FROM counted WHERE NOT marked AND kind<>'lead' GROUP BY name
    ), rule AS (
      SELECT c.name, u.last, MIN(CASE WHEN c.marked AND c.at>COALESCE(u.last,-1) THEN c.at END) AS since
      FROM counted c LEFT JOIN unmarked u ON u.name=c.name GROUP BY c.name
    ), earlier AS (
      SELECT c.name, rule.since, c.at, CASE WHEN rule.last IS NOT NULL AND (rule.since IS NULL OR c.at<rule.since) THEN c.kind END AS kind
      FROM counted c JOIN rule ON rule.name=c.name
    )
    SELECT e.name, e.key AS part, e.since, SUM(e.kind IS 'visit' AND inside) AS visits,
      SUM(e.kind IS 'click' AND inside) AS clicks, SUM(e.kind IS 'lead' AND inside) AS leads
    FROM (SELECT earlier.*, w.key, at>=json_extract(w.value,'$[0]') AND at<json_extract(w.value,'$[1]') AS inside
      FROM earlier JOIN json_each(?) w) e
    GROUP BY 1,2`).bind(JSON.stringify(older), JSON.stringify(windows))
    .all<Earlier & { name: string, part: number, since: number | null }>()
  return (name: string) => {
    const rows = results.filter(row => row.name === name)
    const { since } = rows[0] ?? rules.find(row => row.name === name) ?? {}
    return {
      since: since ? new Date(since).toISOString() : null,
      earlier: windows.map((_, i): Earlier => {
        const { visits = 0, clicks = 0, leads = 0 } = rows.find(row => row.part === i) ?? {}
        return { visits, clicks, leads }
      }),
    }
  }
}

/** What a receipt keeps of the visitor's address. Without labels at hand it says that nobody looked. */
export const kept = (labels?: Labels) => labels ? JSON.stringify(labels) : null

export async function record(ctx: Context, release: Release, kind: Kind, eventId: string, labels?: Labels): Promise<void> {
  const hash = await receiptHash(release.id, kind, eventId)
  const result = await ctx.db.prepare(
    'INSERT INTO tw_outcome_receipts (release_id, kind, receipt_hash, recorded_at, labels) VALUES (?, ?, ?, ?, ?) ' +
    'ON CONFLICT (release_id, kind, receipt_hash) DO NOTHING',
  ).bind(release.id, kind, kind === 'visit' || kind === 'click' ? personReceipt(hash) : hash, countedOn(Date.parse(ctx.now)), kept(labels)).run()
  if (!result.success) throw new Error('Could not record outcome')
}

export async function summary(ctx: Context, release: Release, days?: number): Promise<Counts> {
  const range = days ? firstDays(release, days) : []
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
