import type { Context, Release } from '../model.ts'
import type { Labels } from './labels.ts'
import type { Earlier } from './receipts.ts'

// Anybody can open a page with a name of their own, so a report has to end somewhere.
const most = 50

export const campaignsNote = 'The counts of this release by the labels in the visitor’s address (utm_source, utm_medium, utm_campaign, utm_content), most visited first. ' +
  'unlabelled arrived without a label Trowel keeps: none at all, or only ones that were repeated or are not a plain name. A null beside a named campaign means the same for that one label. unrecorded was counted without looking, before this was kept or on the way to a signed goal receiver: say so, and never add it to unlabelled. ' +
  `others adds up everything after the first ${most}. A label is what the link said, not proof of who paid for it. ` +
  'Spend is in the tool that bought the advertisement, under the same utm_source and utm_campaign.'

type Row = Earlier & { part: 'named' | 'unlabelled' | 'unrecorded' | 'others', labels: string | null }

export async function byCampaign(ctx: Context, release: Release, days?: number) {
  const start = Date.parse(release.publishedAt)
  const { results } = await ctx.db.prepare(`WITH counted AS (
      SELECT labels, SUM(kind='visit') AS visits, SUM(kind='click') AS clicks, SUM(kind='lead') AS leads
      FROM tw_outcome_receipts WHERE release_id=? AND kind<>'goal'
      ${days ? 'AND recorded_at>=? AND recorded_at<?' : ''} GROUP BY labels
    ), placed AS (
      SELECT *, CASE WHEN labels IS NULL THEN 'unrecorded' WHEN labels='{}' THEN 'unlabelled'
        WHEN row_number() OVER (PARTITION BY labels IS NULL OR labels='{}'
          ORDER BY visits DESC, clicks DESC, leads DESC, labels)<=${most} THEN 'named' ELSE 'others' END AS part
      FROM counted
    )
    SELECT part, CASE WHEN part='named' THEN labels END AS labels,
      SUM(visits) AS visits, SUM(clicks) AS clicks, SUM(leads) AS leads
    FROM placed GROUP BY 1, 2 ORDER BY 3 DESC, 4 DESC, 5 DESC, 2`)
    .bind(release.id, ...(days ? [start, start + days * 86400000] : [])).all<Row>()
  const total = (part: Row['part']): Earlier => {
    const { visits = 0, clicks = 0, leads = 0 } = results.find(row => row.part === part) ?? {}
    return { visits, clicks, leads }
  }
  return {
    named: results.filter(row => row.part === 'named').map(({ labels, visits, clicks, leads }) => {
      const { utm_source = null, utm_medium = null, utm_campaign = null, utm_content = null } = JSON.parse(labels!) as Labels
      return { utm_source, utm_medium, utm_campaign, utm_content, visits, clicks, leads }
    }),
    others: total('others'), unlabelled: total('unlabelled'), unrecorded: total('unrecorded'), note: campaignsNote,
  }
}
