import { field, Invalid, type Command } from '../model.ts'
import { archiveLimit, loadArchive, readArchive, restoreSources, reviewArchive } from './archive.ts'
import { bundle } from './bundle.ts'
import { json, sha256 } from './input.ts'
import { confirmLeadCsv, leadCounts, previewLeads, readLeadPlan, stageLeads, type LeadPlan } from './leads.ts'
import { readSource, reviewSource, sourceLimit, type Source } from './source.ts'
import { markApplied, savePlan, type PlanRow } from './store.ts'

// The common routes authorize the campaign and the source custody before invoking these commands.
// Planning accepts one of source (captured pages), leads (CSV + mapping), or archive (exported JSON).
const plan: Command = async (ctx, input) => {
  const campaign = field(input, 'campaign')
  if (input.kind === 'source') {
    const source = readSource(input.source)
    const review = reviewSource(source)
    const planId = await savePlan(ctx, campaign, 'source', json(source, sourceLimit, 'Source capture'))
    return { planId, campaign, kind: input.kind, review }
  }
  if (input.kind === 'leads') {
    const { plan, parsed } = await readLeadPlan(input.leads)
    const review = await previewLeads(ctx, campaign, plan, parsed)
    const planId = await savePlan(ctx, campaign, 'leads', JSON.stringify(plan))
    return { planId, campaign, kind: input.kind, review }
  }
  if (input.kind === 'archive') {
    const archive = await readArchive(input.archive, campaign)
    const review = await reviewArchive(archive)
    const digest = await sha256(json(archive, archiveLimit, 'Campaign archive'))
    const planId = await savePlan(ctx, campaign, 'archive', digest)
    return { planId, campaign, kind: input.kind, review }
  }
  throw new Invalid('Check import kind')
}

// Apply the exact plan. Resubmit the lead CSV or archive for those respective kinds.
const apply: Command = async (ctx, input) => {
  const campaign = field(input, 'campaign')
  const id = field(input, 'planId', 64)
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Invalid('Check planId')
  const row = await ctx.db.prepare('SELECT * FROM tw_move_plans WHERE id = ? AND campaign = ?')
    .bind(id, campaign).first<PlanRow>()
  if (!row) throw new Invalid('Move plan not found', 404)
  const receipt = { planId: id, campaign, kind: row.kind }
  if (row.kind === 'source') {
    const draft = reviewSource(JSON.parse(row.body) as Source)
    await markApplied(ctx, id).run()
    return { ...receipt, applied: true, draft }
  }
  if (row.kind === 'leads') {
    const plan = JSON.parse(row.body) as LeadPlan
    const parsed = await confirmLeadCsv(input.csv, plan)
    const [insert] = await ctx.db.batch([stageLeads(ctx, campaign, id, plan, parsed), markApplied(ctx, id)])
    const staged = insert.meta.changes
    return { ...receipt, ...leadCounts(parsed, parsed.rows.length - staged), staged }
  }
  const archive = await readArchive(input.archive, campaign)
  if (await sha256(json(archive, archiveLimit, 'Campaign archive')) !== row.body) {
    throw new Invalid('Archive differs from the plan', 409)
  }
  await ctx.db.batch([...restoreSources(ctx, archive), markApplied(ctx, id)])
  return {
    ...receipt,
    sourcePlansRestored: archive.sources.length,
    // The common importer validates and writes these historical records using its own storage.
    restore: { revisions: archive.revisions, releases: archive.releases, selectedRevisionId: archive.selectedRevisionId },
    published: false,
  }
}

// Common release storage supplies the campaign's release snapshots. Revision HTML is read verbatim.
const exportPage: Command = async (ctx, input) => {
  const campaign = field(input, 'campaign')
  const archive = await loadArchive(ctx, campaign, input)
  return { archive, bundle: await bundle(ctx, archive) }
}

export const commands: Record<string, Command> = {
  'page.import_plan': plan,
  'page.import_apply': apply,
  'page.export': exportPage,
}
