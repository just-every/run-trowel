import { field, Invalid, type Command, type Context, type Release } from '../model.ts'
import { loadRelease, summary } from './receipts.ts'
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
  const [current, previous, search] = await Promise.all([
    describe(ctx, release, days),
    baseline && describe(ctx, baseline, days),
    searchSeries(ctx, release),
  ])
  const scope = previous && (current.url === previous.url ? 'same-url' : 'different-url')
  const delta = elapsed && previous && scope === 'same-url' ? {
    visits: current.counts.visits - previous.counts.visits,
    clicks: current.counts.clicks - previous.counts.clicks,
    leads: current.counts.leads - previous.counts.leads,
    goals: current.counts.goals - previous.counts.goals,
  } : null

  return {
    source: 'trowel-receipts',
    coverage: 'recorded-receipts-only',
    days: days ?? null,
    elapsed,
    interpretation: days ? 'From publication for the selected number of days. Downtime and reporting delays can affect counts. No causal inference.' :
      'Lifetime totals by release. Exposure periods may differ. No causal inference.',
    current,
    previous,
    scope: scope ?? 'no-baseline',
    delta,
    search,
  }
}

export const commands: Record<string, Command> = {
  'campaign.results': results,
  'search.compare': results,
}
