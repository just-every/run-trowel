import { field, Invalid, type Command, type Context, type Release } from '../model.ts'
import { inquiryCoverage, loadRelease, summary } from './receipts.ts'
import { relayReport } from './business-relay.ts'
import { searchSeries } from './search.ts'

export { record, summary } from './receipts.ts'
export { recordSignedGoal, type GoalConfig } from './goals.ts'

async function describe(ctx: Context, release: Release, days?: number) {
  return {
    releaseId: release.id,
    revisionId: release.revision,
    url: release.url,
    publishedAt: release.publishedAt,
    verifiedAt: release.verifiedAt,
    counts: await summary(ctx, release, days),
  }
}

const results: Command = async (ctx, input) => {
  const releaseId = field(input, 'releaseId')
  const previousId = input.previousReleaseId === undefined ? null : field(input, 'previousReleaseId')
  if (releaseId === previousId) throw new Invalid('Choose a different previous release')

  const [release, baseline] = await Promise.all([
    loadRelease(ctx, releaseId),
    previousId === null ? null : loadRelease(ctx, previousId),
  ])

  const days = input.days
  if (days !== undefined && (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1 || days > 365)) {
    throw new Invalid('Supply a whole reporting window in days')
  }
  const complete = (value: Release) => days === undefined ||
    Date.parse(ctx.now) >= Date.parse(value.publishedAt) + days * 86400000
  const elapsed = complete(release) && (!baseline || complete(baseline))
  const [current, previous, search, previousSearch, inquiryRelay] = await Promise.all([
    describe(ctx, release, days),
    baseline && describe(ctx, baseline, days),
    searchSeries(ctx, release, days),
    baseline && searchSeries(ctx, baseline, days),
    relayReport(ctx, release, days),
  ])
  const scope = previous && (current.url === previous.url ? 'same-url' : 'different-url')
  const delta = elapsed && previous && scope === 'same-url' ? {
    visits: current.counts.visits - previous.counts.visits,
    clicks: current.counts.clicks - previous.counts.clicks,
    leads: current.counts.leads - previous.counts.leads,
    goals: current.counts.goals - previous.counts.goals,
  } : null
  const selected = search.window, prior = previousSearch?.window
  const difference = (value: number | null, before: number | null) =>
    value === null || before === null ? null : value - before
  // A baseline ending on the new publication date can include both revisions.
  const sameSeries = scope === 'same-url' && previousSearch && search.query === previousSearch.query &&
    JSON.stringify(search.cohort) === JSON.stringify(previousSearch.cohort)
  const searchDelta = sameSeries && selected?.complete && prior?.complete && prior.end < release.publishedAt.slice(0, 10) ? {
    clicks: difference(selected.clicks, prior.clicks),
    impressions: difference(selected.impressions, prior.impressions),
    ctr: difference(selected.ctr, prior.ctr),
  } : null

  return {
    source: 'trowel-receipts',
    coverage: 'recorded-receipts-only',
    inquiryCoverage,
    inquiryRelay,
    days: days ?? null,
    elapsed,
    interpretation: days ? 'Receipt counts start at publication. Search uses whole dates starting the next day. Downtime and reporting delays can affect counts. No causal inference.' :
      'Lifetime totals by release. Exposure periods may differ. No causal inference.',
    current,
    previous,
    scope: scope ?? 'no-baseline',
    delta,
    search,
    previousSearch,
    searchDelta,
  }
}

export const commands: Record<string, Command> = {
  'campaign.results': results,
  'search.compare': results,
}
