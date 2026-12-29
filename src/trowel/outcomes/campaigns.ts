import type { Context, Release } from '../model.ts'
import type { Labels } from './labels.ts'
import { firstDays, type Earlier } from './receipts.ts'

// Anybody can open a page with a name of their own, so a report has to end somewhere.
export const campaignLimit = 50

export const campaignsNote = 'The counts of this release by the labels in the visitor’s address (utm_source, utm_medium, utm_campaign, utm_content). ' +
  `named lists up to ${campaignLimit} label combinations, most visited first. others totals the remaining labelled campaigns. ` +
  `othersWithLeads.items is a subset of others. It lists up to ${campaignLimit} combinations with measured requests, most requests first. Never add these counts again. othersWithLeads.more is true if more such combinations remain. ` +
  'unlabelled means Trowel checked and kept no labels. Each was missing, repeated or not a plain name. A null in a campaign row means the same for that label. unrecorded was counted without looking, before labels were kept or on the way to a signed goal receiver. Say so and never add it to unlabelled. ' +
  'Each lead is a measured request. One person can make several. A label cannot show who paid for the link, what caused a request or whether a sale followed. ' +
  'Spend is in the tool that bought the advertisement, under the same utm_source and utm_campaign.'

type Row = Earlier & { part: 'named' | 'unlabelled' | 'unrecorded' | 'others' | 'detail', labels: string | null }

export async function byCampaign(ctx: Context, release: Release, days?: number) {
  // Only the detail sorts by leads first. Its extra row tells us whether more labels in others have requests.
  const { results } = await ctx.db.prepare(`WITH counted AS (
      SELECT labels, SUM(kind='visit') AS visits, SUM(kind='click') AS clicks, SUM(kind='lead') AS leads
      FROM tw_outcome_receipts WHERE release_id=? AND kind<>'goal'
      ${days ? 'AND recorded_at>=? AND recorded_at<?' : ''} GROUP BY labels
    ), placed AS (
      SELECT *, CASE WHEN labels IS NULL THEN 'unrecorded' WHEN labels='{}' THEN 'unlabelled'
        WHEN row_number() OVER (PARTITION BY labels IS NULL OR labels='{}'
          ORDER BY visits DESC, clicks DESC, leads DESC, labels)<=${campaignLimit} THEN 'named' ELSE 'others' END AS part
      FROM counted
    ), detail AS (
      SELECT * FROM placed WHERE part='others' AND leads>0
      ORDER BY leads DESC, visits DESC, clicks DESC, labels LIMIT ${campaignLimit + 1}
    )
    SELECT part, CASE WHEN part='named' THEN labels END AS labels,
      SUM(visits) AS visits, SUM(clicks) AS clicks, SUM(leads) AS leads, NULL AS detailLeads
    FROM placed GROUP BY 1, 2
    UNION ALL
    SELECT 'detail', labels, visits, clicks, leads, leads AS detailLeads FROM detail
    ORDER BY detailLeads DESC, visits DESC, clicks DESC, leads DESC, labels`)
    .bind(release.id, ...(days ? firstDays(release, days) : [])).all<Row>()
  const total = (part: Row['part']): Earlier => {
    const { visits = 0, clicks = 0, leads = 0 } = results.find(row => row.part === part) ?? {}
    return { visits, clicks, leads }
  }
  const campaign = ({ labels, visits, clicks, leads }: Row) => {
    const { utm_source = null, utm_medium = null, utm_campaign = null, utm_content = null } = JSON.parse(labels!) as Labels
    return { utm_source, utm_medium, utm_campaign, utm_content, visits, clicks, leads }
  }
  const detail = results.filter(row => row.part === 'detail')
  return {
    named: results.filter(row => row.part === 'named').map(campaign),
    others: total('others'),
    othersWithLeads: { items: detail.slice(0, campaignLimit).map(campaign), more: detail.length > campaignLimit },
    unlabelled: total('unlabelled'), unrecorded: total('unrecorded'), note: campaignsNote,
  }
}
