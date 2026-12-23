import { Invalid, type Context, type Input } from '../model.ts'

export type Deals = { releaseId: string; won: number; lost: number; open: number }
type Origin = { slug: string; url: string; revisionId: string; publishedAt: string; query: string; observationId: string; siteRead: number }
type Row = Origin & { releaseId: string; live: number; inquiries: number }

// A page answers one search or, without a report, the company's own question. That question is a hypothesis.
// Neither records what a visitor typed.
const evidence = (row: Origin) => row.siteRead ? 'hypothesis' : 'search_report'
const origin = `l.slug, json_extract(l.body,'$.url') AS url, json_extract(l.body,'$.revision') AS revisionId,
  json_extract(l.body,'$.publishedAt') AS publishedAt, json_extract(p.body,'$.observation.query') AS query,
  json_extract(p.body,'$.observation.id') AS observationId,
  json_type(p.body,'$.observation.siteRead') IS NOT NULL AS siteRead`
const tables = `lead_forms f JOIN tw_releases l ON l.id=f.release_id
  JOIN tw_revisions p ON p.id=json_extract(l.body,'$.revision')`

/** The page revision that received every inquiry on one release, and the search it answers. */
export async function inquiryOrigin(ctx: Context, releaseId: string) {
  const row = await ctx.db.prepare(`SELECT ${origin} FROM ${tables} WHERE f.release_id=?`).bind(releaseId).first<Origin>()
  if (!row) throw new Invalid('Request form unavailable', 404)
  const { siteRead: _, ...rest } = row
  return { ...rest, evidence: evidence(row) }
}

const minimum = 10
const z = 3
export const method = `Share of inquiries that became customers. The lower bound counts won deals only. The upper bound also counts every open and unknown one as won. Wilson bounds at ${z} standard deviations. above lists searches whose upper bound is below this lower bound, with at least ${minimum} inquiries on each side. Checking often and comparing many searches still produces chance differences. No cause is shown.`
export const coverage = 'A search is the one a page was written to answer. What a visitor typed is not recorded. Pages with a request form that are live or received an inquiry. live is the release now at its address, and a split can also show an earlier one. Inquiries are all native non-synthetic requests over each release’s lifetime, including unmeasured, expired and erased ones. Arrival times are deleted with the contact, so this view takes no dates. Deal counts are the ones you supplied. They are added to no record and checked against no CRM. null means you supplied none. unknown is inquiries without a supplied deal.'

function bound(successes: number, n: number, side: 1 | -1) {
  const centre = successes + z * z / 2
  const spread = z * Math.sqrt(successes * (n - successes) / n + z * z / 4)
  return Math.min(1, Math.max(0, (centre + side * spread) / (n + z * z)))
}

/**
 * Put the caller's deal counts beside Trowel's own intake, by search. Nothing is
 * stored, so any CRM can supply them and a correction needs no undo here.
 */
export async function inquiriesBySearch(ctx: Context, input: Input) {
  if (input.releaseId !== undefined || input.after !== undefined) throw new Invalid('Use view searches without releaseId or after')
  const limit = Number(input.limit ?? 50)
  const { results } = await ctx.db.prepare(`SELECT f.release_id AS releaseId, ${origin},
      EXISTS (SELECT 1 FROM tw_routes t WHERE t.current_id=l.id) AS live,
      (SELECT COUNT(*) FROM lead_receipts r WHERE r.release_id=f.release_id AND r.synthetic=0) AS inquiries
    FROM ${tables} ORDER BY publishedAt DESC,l.rowid DESC`).all<Row>()

  const releases = new Map(results.map(row => [row.releaseId, row]))
  const supplied = new Map<string, Deals>()
  for (const deals of (input.deals ?? []) as Deals[]) {
    const row = releases.get(deals.releaseId)
    if (!row) throw new Invalid(`Release ${deals.releaseId} has no request form here. Supply deals by the original release ID.`, 404)
    if (supplied.has(deals.releaseId)) throw new Invalid(`Release ${deals.releaseId} is listed twice. Supply its deals once.`)
    const total = deals.won + deals.lost + deals.open
    if (total > row.inquiries) {
      throw new Invalid(`Release ${deals.releaseId} received ${row.inquiries} inquiries but you supplied ${total} deals. Count one deal per inquiry and leave out deals from elsewhere.`)
    }
    supplied.set(deals.releaseId, deals)
  }

  const groups = new Map<string, Row[]>()
  for (const row of results) {
    if (!row.live && !row.inquiries) continue
    const key = evidence(row) + ' ' + row.query.trim().toLowerCase().replace(/\s+/g, ' ')
    groups.set(key, [...groups.get(key) ?? [], row])
  }
  const searches = [...groups.values()].map(rows => {
    const known = rows.flatMap(row => supplied.get(row.releaseId) ?? [])
    const sum = (key: 'won' | 'lost' | 'open') => known.length ? known.reduce((total, deals) => total + deals[key], 0) : null
    const inquiries = rows.reduce((total, row) => total + row.inquiries, 0)
    const won = sum('won'), lost = sum('lost'), open = sum('open')
    return {
      query: rows[0]!.query, evidence: evidence(rows[0]!), inquiries, won, lost, open,
      unknown: inquiries - (won ?? 0) - (lost ?? 0) - (open ?? 0),
      customerShare: won === null || lost === null || !inquiries ? null
        : { lower: bound(won, inquiries, -1), upper: bound(inquiries - lost, inquiries, 1) },
      pages: rows.map(({ slug, url, releaseId, revisionId, publishedAt, observationId, live, inquiries }) => {
        const { won = null, lost = null, open = null } = supplied.get(releaseId) ?? {}
        return { slug, url, releaseId, revisionId, observationId, publishedAt, live: !!live, inquiries, won, lost, open }
      }),
    }
  }).sort((a, b) => (b.won ?? -1) - (a.won ?? -1) || b.inquiries - a.inquiries)

  const comparable = searches.filter(row => row.customerShare && row.inquiries >= minimum)
  const compared = searches.map(row => ({
    ...row,
    above: comparable.includes(row)
      ? comparable.filter(other => other.customerShare!.upper < row.customerShare!.lower).map(({ query, evidence }) => ({ query, evidence }))
      : [],
  }))
    // Lead with a difference that holds. The most customers alone can sit beside a lower share.
    .sort((a, b) => Number(b.above.length > 0) - Number(a.above.length > 0))
  const large = searches.filter(row => row.inquiries >= minimum)
  return {
    view: 'searches', asOf: ctx.now,
    // Say it in words an owner can repeat. A ranking alone invites a claim.
    finding: compared.some(row => row.above.length) ? 'clear_difference' :
      !supplied.size ? 'no_deals_supplied' : large.length < 2 ? 'too_few_inquiries' : comparable.length < 2 ? 'deals_missing' : 'no_clear_difference',
    searches: compared.slice(0, limit), omitted: Math.max(0, compared.length - limit),
    method, coverage,
  }
}
