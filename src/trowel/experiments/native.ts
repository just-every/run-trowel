import { run } from '../write.ts'
import { field, Invalid, type Command, type Context, type Input } from '../model.ts'
import { publish, release } from '../publishing.ts'
import { evidenceGuard, revision, staleEvidence } from '../revisions.ts'
import { picturesGuard, requirePictures } from '../look/store.ts'
import { experimentQualification } from './qualification.ts'
import { commands, prepare as savePlan } from './index.ts'
import { readConfig, receipt, requireExperiment, verifyPair, type Config } from './store.ts'

function arm(config: Config, id: string) {
  return id === config.controlReleaseId || id === config.treatmentReleaseId
}

// The native host supports explicit consent and one configured trial receiver.
// Validate the stored artifacts again before the public route changes.
async function checkPlan(ctx: Context, config: Config) {
  if (config.measurement.source !== 'local' || config.consentMode !== 'explicit') {
    throw new Invalid('Choose local measurement with explicit consent')
  }
  await verifyPair(ctx, config)
  const leads = config.metric === 'leads'
  if (!leads && config.metric !== 'clicks' && !ctx.goalDestination) throw new Invalid('Connect a goal receiver first', 409)
  let destination = leads || config.metric === 'clicks' ? undefined : ctx.goalDestination
  const route = new URL(config.url).pathname.slice('/p/'.length)
  const guards = []
  for (const id of [config.controlReleaseId, config.treatmentReleaseId]) {
    const stored = await release(ctx, id)
    const page = await revision(ctx, stored.body.revision)
    const { brief, slug } = page.body
    if (await staleEvidence(ctx, page.body)) throw new Invalid('An experiment arm uses a stale site read', 409)
    await requirePictures(ctx, page.body)
    guards.push(evidenceGuard(page.body), picturesGuard(page.body))
    if (leads !== (brief.href === 'lead')) throw new Invalid('Match the experiment metric to both actions', 409)
    if (leads && !await ctx.db.prepare('SELECT 1 FROM lead_forms WHERE release_id=?').bind(id).first()) {
      throw new Invalid('Lead form unavailable', 409)
    }
    if (page.body.omitGoalReference && !leads && config.metric !== 'clicks') {
      throw new Invalid('Choose clicks for a revision without goal references', 409)
    }
    const target = leads ? page.body.requestReceiver ?? 'lead' : new URL(brief.href).href
    destination ??= target
    if (stored.action === 'unpublish' || stored.slug !== slug || stored.body.digest !== page.digest ||
        config.url !== ctx.origin + '/p/' + slug || brief.goal !== config.goal ||
        target !== destination) {
      throw new Invalid('Choose published revisions with the same action destination, goal and installation URL', 409)
    }
  }
  return { slug: route, guards }
}

async function prepare(ctx: Context, input: Input) {
  const config = readConfig(input)
  const { slug } = await checkPlan(ctx, config)
  const expected = await ctx.db.prepare('SELECT current_id FROM tw_routes WHERE slug=?')
    .bind(slug).first<string>('current_id')
  if (!expected || !arm(config, expected)) throw new Invalid('One of the two releases must be live', 409)
  return { ...await savePlan(ctx, input), expected }
}

async function start(ctx: Context, input: Input) {
  const expected = field(input, 'expected')
  const { id, config } = await requireExperiment(ctx, field(input, 'id'))
  if (!arm(config, expected)) throw new Invalid('Expected release must be an arm', 409)
  const { slug, guards } = await checkPlan(ctx, config)
  await run(ctx, ctx.db.prepare(`
    UPDATE tw_experiments SET started=?
    WHERE id=? AND started IS NULL AND EXISTS (SELECT 1 FROM tw_routes WHERE slug=? AND current_id=?)
      AND NOT EXISTS (SELECT 1 FROM tw_experiments WHERE url=? AND started IS NOT NULL AND finished IS NULL)
      AND ${guards.map(g => g.sql).join(' AND ')}
  `).bind(JSON.stringify({ ...receipt(ctx), expected }), id, slug, expected, config.url, ...guards.flatMap(g => g.args)))
  const current = await requireExperiment(ctx, id)
  if (current.finished || current.started?.expected !== expected) {
    throw new Invalid('Review the current live release and experiment before starting', 409)
  }
  return current.started
}

export async function finish(ctx: Context, input: Input) {
  const expected = field(input, 'expected')
  const releaseId = field(input, 'releaseId')
  const { id, config, started, finished } = await requireExperiment(ctx, field(input, 'id'))
  if (!arm(config, releaseId)) throw new Invalid('Choose the control or treatment release')
  if (started?.expected !== expected || finished && (finished.superseded || finished.releaseId !== releaseId)) {
    throw new Invalid('Review the current live release and experiment before finishing', 409)
  }
  if (finished) return finished
  const chosen = await release(ctx, releaseId)
  if (chosen.body.url !== config.url || config.url !== ctx.origin + '/p/' + chosen.slug) {
    throw new Invalid('Different publication origin', 409)
  }
  const decision = { ...receipt(ctx), event: 'experiment.ended' as const, experimentId: id,
    url: config.url, releaseId, revision: chosen.body.revision }
  await publish(ctx, { expected, releaseId, operation: decision.id }, 'rollback', decision)
  return (await requireExperiment(ctx, id)).finished
}

export const nativeExperiments: Record<string, Command> = {
  'experiment.prepare': prepare,
  'experiment.start': start,
  'experiment.qualification': experimentQualification,
  'experiment.results': commands['experiment.results'],
  'experiment.finish': finish,
}
