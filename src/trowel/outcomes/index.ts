import { field, Invalid, type Command, type Context, type Release } from '../model.ts'
import { counting, countingNote, firstDays, inquiryCoverage, loadRelease, summary, type Earlier } from './receipts.ts'
import { relayReport } from './business-relay.ts'
import { byCampaign } from './campaigns.ts'
import { searchSeries } from './search.ts'
import { goalNote, receiverState, reportedGoals } from './reported-goals.ts'

export { counting, countingNote, record, summary } from './receipts.ts'
export { recordSignedGoal, type GoalConfig } from './goals.ts'
export { goalNote, receiverState, reportedGoals } from './reported-goals.ts'

async function describe(ctx: Context, release: Release, days?: number) {
  const [counts, goal] = await Promise.all([
    summary(ctx, release, days),
    ctx.db.prepare("SELECT json_extract(body,'$.brief.goal') AS goal FROM tw_revisions WHERE id=?")
      .bind(release.revision).first<string>('goal'),
  ])
  return {
    releaseId: release.id,
    revisionId: release.revision,
    url: release.url,
    publishedAt: release.publishedAt,
    verifiedAt: release.verifiedAt,
    ...(goal && { goal }),
    counts: reportedGoals(ctx, counts),
  }
}

async function rule(ctx: Context, release: Release, days?: number) {
  const [from, to] = days ? firstDays(release, days) : [0, 8.64e15]
  const { since, earlier: [earlier] } = (await counting(ctx, 'id', [release.id], [[from, to]]))(release.id)
  // A finished window reads the same whatever is counted after it.
  return { since: since && Date.parse(since) < to ? since : null, earlier: earlier! }
}

/** Two figures can be set side by side only when all of both were counted by the same rule. */
function sameRule(...sides: { counts: Earlier, earlier: Earlier }[]) {
  const total = ({ visits, clicks, leads }: Earlier) => visits + clicks + leads
  return sides.every(({ earlier }) => !total(earlier)) ||
    sides.every(({ counts, earlier }) => total(counts) && total(counts) === total(earlier))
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
    Date.parse(ctx.now) >= firstDays(value, days)[1]
  const elapsed = complete(release) && (!baseline || complete(baseline))
  const [current, previous, search, previousSearch, inquiryRelay, currentRule, previousRule, campaigns] = await Promise.all([
    describe(ctx, release, days),
    baseline && describe(ctx, baseline, days),
    searchSeries(ctx, release, days),
    baseline && searchSeries(ctx, baseline, days),
    relayReport(ctx, release, days),
    rule(ctx, release, days),
    baseline && rule(ctx, baseline, days),
    byCampaign(ctx, release, days),
  ])
  const scope = previous && (current.url === previous.url ? 'same-url' : 'different-url')
  const comparable = !previous || sameRule({ ...current, ...currentRule }, { ...previous, ...previousRule! })
  const changedGoal = previous && current.goal !== previous.goal
  const difference = (value: number | null, before: number | null) =>
    value === null || before === null ? null : value - before
  const delta = elapsed && previous && scope === 'same-url' ? {
    visits: comparable ? current.counts.visits - previous.counts.visits : null,
    clicks: comparable ? current.counts.clicks - previous.counts.clicks : null,
    leads: comparable ? current.counts.leads - previous.counts.leads : null,
    goals: changedGoal ? null : difference(current.counts.goals, previous.counts.goals),
  } : null
  const selected = search.window, prior = previousSearch?.window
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
    goalReceiver: receiverState(ctx),
    goalNote,
    days: days ?? null,
    elapsed,
    counting: { ...currentRule, previous: previousRule, note: countingNote +
      (comparable ? '' : ' Here one release was counted before that and the other after, at least in part, so delta gives no difference for visits, clicks and leads.') },
    interpretation: (days ? 'Receipt counts cover that many whole UTC dates, beginning with the date of publication. Search uses whole dates starting the next day. Downtime and reporting delays can affect counts. No causal inference.' :
      'Lifetime totals by release. Exposure periods may differ. No causal inference.') +
      (changedGoal ? ' The releases do not name the same goal. Do not compare their goal counts.' :
        !current.goal ? ' No goal is named. Report receipt counts alone.' : ''),
    current,
    campaigns,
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
