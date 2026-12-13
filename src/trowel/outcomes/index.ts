import { field, Invalid, type Command, type Context, type Release } from '../model.ts'
import { loadRelease, summary } from './receipts.ts'

export { record, summary } from './receipts.ts'
export { recordSignedGoal, type GoalConfig } from './goals.ts'

async function describe(ctx: Context, release: Release) {
  return {
    releaseId: release.id,
    revisionId: release.revision,
    url: release.url,
    publishedAt: release.publishedAt,
    verifiedAt: release.verifiedAt,
    counts: await summary(ctx, release),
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

  const [current, previous] = await Promise.all([
    describe(ctx, release),
    baseline && describe(ctx, baseline),
  ])
  const scope = previous && (current.url === previous.url ? 'same-url' : 'different-url')
  const delta = previous && scope === 'same-url' ? {
    visits: current.counts.visits - previous.counts.visits,
    clicks: current.counts.clicks - previous.counts.clicks,
    leads: current.counts.leads - previous.counts.leads,
    goals: current.counts.goals - previous.counts.goals,
  } : null

  return {
    source: 'trowel-receipts',
    coverage: 'recorded-receipts-only',
    interpretation: 'Lifetime totals by release. Exposure periods may differ. No causal inference.',
    current,
    previous,
    scope: scope ?? 'no-baseline',
    delta,
  }
}

export const commands: Record<string, Command> = {
  'campaign.results': results,
  'search.compare': results,
}
