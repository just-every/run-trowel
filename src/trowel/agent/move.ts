import type { AgentAccess } from './tools.ts'
import type { Command, Input } from '../model.ts'
import type { ClassAndFacts, JsonSchema, JsonSchemaObject, ToolContext } from '../../modules/agent-door/index.ts'
import { commands } from '../move/index.ts'
import { confirmLeadCsv, leadLimit, readLeadPlan, type LeadPlan } from '../move/leads.ts'
import { pagesUnderneath } from '../move/records.ts'
import { noteLimit, pageLimit, readSource, sourceLimit, type reviewSource } from '../move/source.ts'

const object = (properties: Record<string, JsonSchema>, optional: string[] = [], description?: string): JsonSchemaObject => ({
  type: 'object', properties, required: Object.keys(properties).filter(key => !optional.includes(key)), additionalProperties: false,
  ...(description && { description }),
})
const text = (maxLength: number, description?: string) => ({ type: 'string', minLength: 1, maxLength, ...(description && { description }) })
const maybe = (maxLength: number, description?: string) => ({ type: ['string', 'null'], maxLength, ...(description && { description }) })
const list = (items: JsonSchema, maxItems: number, description?: string) => ({ type: 'array', maxItems, items, ...(description && { description }) })
const count = { type: ['integer', 'null'], minimum: 0 }
const day = { type: 'string', format: 'date' }

const campaign = text(500, 'For leads, the slug of the new page. For pages, any stable name.')
const csv = text(512_000, 'The whole file, unchanged. Split a larger one by rows and repeat its heading line in every part.')
const source = object({
  provider: text(100, 'The old product by name, such as unbounce, leadpages or instapage. Any other works the same.'),
  pages: list(object({
    url: text(2048, 'The old HTTPS address.'), targetPath: text(500, 'The new page, such as /p/boiler-service. Visitors to url go there once it is live.'),
    variant: text(100, 'Unique in this call, such as "boiler-service A".'),
    html: { type: ['string', 'null'], maxLength: 480_000, description: 'The published HTML. Null when nobody has it.' },
  }, ['html']), pageLimit, 'One entry for each variant. Empty when the call brings only notes.'),
  goals: list(object({ id: text(100), name: text(500), definition: text(2000) }), 32),
  history: list(object({ variant: text(100), goal: text(100), start: { type: ['string', 'null'], format: 'date' }, end: day, visits: count, conversions: count }), 500,
    'The old product\'s totals for a variant. Null when unknown, start too.'),
  notes: list(object({
    date: { type: ['string', 'null'], format: 'date' }, url: maybe(2048, 'The old page it concerns.'), query: maybe(500),
    change: maybe(1000, 'What was done, in the company\'s words.'), result: maybe(1000), by: maybe(200),
  }, ['date', 'url', 'query', 'change', 'result', 'by']), noteLimit, 'The company\'s own record of searches, changes and tests. One needs a query or a change.'),
}, ['goals', 'history', 'notes'])
const leads = object({
  namespace: text(100, 'The old product and account. Keep it for later files.'),
  mapping: object({
    sourceId: maybe(150, 'The ID column. Null when the file has none: email and submitted time then identify a lead.'),
    email: text(150),
    name: { anyOf: [maybe(150), list(text(150), 3)], description: 'One column, or first and last name.' },
    createdAt: maybe(150, 'The submitted time column. Needed without sourceId.'),
  }, ['sourceId', 'name', 'createdAt']), csv,
})

// The agent sent the HTML, so its two rendered previews would only come back to it. A gap every page has is told once.
type Review = ReturnType<typeof reviewSource>
const counts = ({ pages, history, notes }: Review) => ({ addresses: new Set(pages.map(page => page.url)).size, variants: pages.length,
  history: history.length, notes: notes?.length ?? 0 })
function brief(review: Review) {
  const shared = review.pages[0]?.gaps.filter(gap => review.pages.every(page => page.gaps.includes(gap))) ?? []
  return {
    counts: counts(review),
    pages: review.pages.map(({ url, targetPath, variant, metadata, forms, gaps }) => ({ url, targetPath, variant, title: metadata.title,
      formFields: forms.flatMap(form => form.fields.map(field => field.name || field.type)), gaps: gaps.filter(gap => !shared.includes(gap)) })),
    gaps: [...shared, ...review.gaps],
  }
}
// One wrong date format rejects every row of a file. The reasons with their counts say so, and the first rows show where.
const rejectedShown = 50
type Rejected = { rejected: { row: number; reason: string }[] }
function shortened<T extends Rejected>(result: T) {
  const reasons: Record<string, number> = {}
  for (const { reason } of result.rejected) reasons[reason] = (reasons[reason] ?? 0) + 1
  return { ...result, rejected: result.rejected.slice(0, rejectedShown), rejectedReasons: reasons }
}
export const moveCommands: Record<string, Command> = {
  async 'page.import_plan'(ctx, input) {
    const result = await commands['page.import_plan']!(ctx, input) as { kind: 'source'; review: Review } | { kind: 'leads'; review: Rejected }
    return { ...result, review: result.kind === 'source' ? brief(result.review) : shortened(result.review) }
  },
  async 'page.import_apply'(ctx, input) {
    const { draft, ...result } = await commands['page.import_apply']!(ctx, input) as { draft?: Review; rejected?: Rejected['rejected'] }
    return draft ? { ...result, counts: counts(draft) } : result.rejected ? shortened({ ...result, rejected: result.rejected }) : result
  },
}

/** The records one plan brings, as a company's limits count them. A faulty or too large file never reaches a person. */
async function planned({ kind, source, leads }: Input) {
  if (kind === 'leads') return (await readLeadPlan(leads)).parsed.total || 1
  const { pages, history, notes } = readSource(source)
  return pages.length + history.length + (notes?.length ?? 0)
}
/** The records one apply or undo touches, and the live pages that visitors to an old address start or stop reaching. */
async function touched({ planId, campaign, csv, undo }: Input, { db }: Pick<ToolContext, 'db'>) {
  const row = await db.prepare(`SELECT kind, body, applied_at IS NOT NULL AS applied, CASE kind
      WHEN 'leads' THEN (SELECT count(*) FROM tw_move_leads WHERE plan_id=p.id AND email<>'')
      ELSE json_array_length(body,'$.pages')+json_array_length(body,'$.history')+coalesce(json_array_length(body,'$.notes'),0) END AS records,
      (SELECT count(DISTINCT t.slug) FROM json_each(p.body,'$.pages') page JOIN tw_routes t ON '/p/'||t.slug=rtrim(page.value->>'$.targetPath','/')
        JOIN tw_releases r ON r.id=t.current_id AND r.action!='unpublish') AS live
    FROM tw_move_plans p WHERE id=? AND campaign=? AND kind IN ('source','leads')`)
    .bind(planId, campaign).first<{ kind: string; body: string; applied: number; records: number; live: number }>()
  if (!row) return { kind: null, records: 1, live: 0, underneath: [], settled: false }
  const { kind, body, live } = row
  // Undoing what is not applied changes nothing, nor does applying old pages twice. A lead file sent again can still bring leads back.
  if (undo === true ? !row.applied : kind === 'source' && !!row.applied) return { kind, records: 1, live: 0, underneath: [], settled: true }
  const records = kind === 'leads' && undo !== true ? (await confirmLeadCsv(csv, JSON.parse(body) as LeadPlan)).total : row.records
  return { kind, records: records || 1, live, underneath: kind === 'source' ? await pagesUnderneath(db, String(planId), undo === true) : [], settled: false }
}
const standard = (measure: number): ClassAndFacts => ({ class: 'standard', facts: { measure } })
const sensitive = (kind: string, measure: number): ClassAndFacts => ({ class: 'sensitive', facts: { kind, measure } })
const some = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const old = (n: number) => some(n, 'old page, result or note', 'old pages, results and notes')
const kept = 'This request keeps the file until it is settled.'
export const moveTools: NonNullable<AgentAccess['optionalTools']> = {
  'page.import_plan': {
    description: `Plan what comes over from the previous product, without publishing or sending. kind "source" takes up to ${pageLimit} old page variants in one call with their HTML, goals and results, and up to ${noteLimit} notes from the company's own sheet, together at most ${sourceLimit} bytes. kind "leads" takes one lead CSV of up to ${leadLimit} rows as the product exported it. Read the counts, gaps and rejected rows, then call trowel.page.import_apply with the planId. The same file makes the same plan.`,
    inputSchema: object({ campaign, kind: { enum: ['source', 'leads'] }, source, leads }, ['source', 'leads']),
    outputSchema: { type: 'object' },
    classes: ['standard', 'sensitive'],
    classify: async input => [standard(1), sensitive(input.kind === 'leads' ? 'imported leads' : 'imported pages', await planned(input))],
    summary: async input => ({ target: { id: String(input.campaign) }, items: input.kind === 'leads'
      ? [`Check a lead file of ${some(await planned(input), 'row', 'rows')}. The plan keeps its digest and no contact.`, kept]
      : [`Keep a private plan of ${old(await planned(input))}`] }),
  },
  'page.import_apply': {
    description: 'Apply one plan by its planId, or take it back with undo true. For leads send the same csv again. Applying twice changes nothing. Applied records are marked as imported, never count as visits, inquiries or test results here, and send nothing. Read them with trowel.workspace.read view "imports". Visitors to an old address that reaches this installation go to its new page while that page is live. Undo removes the imported leads, or hides the pages and notes again and stops leading visitors on from their old addresses. otherPlans names what else is applied. After undoing leads, apply those files again to bring back any lead they share. After applying corrected pages, undo the plan they correct, or its other variants and notes still show.',
    inputSchema: object({ campaign, planId: { type: 'string', pattern: '^[a-f0-9]{64}$' }, csv, undo: { type: 'boolean' } }, ['csv', 'undo']),
    outputSchema: { type: 'object' },
    classes: ['standard', 'sensitive', 'destructive', 'live'],
    async classify(input, ctx) {
      const { records, underneath, settled, ...own } = await touched(input, ctx)
      if (settled) return [standard(records)]
      const live = own.live + underneath.length
      return [standard(records), sensitive('imported records', records),
        ...(input.undo === true ? [{ class: 'destructive' as const, facts: { measure: records } }] : []),
        ...(live ? [{ class: 'live' as const, facts: { measure: live, service: 'old page addresses' } }] : [])]
    },
    async summary(input, ctx) {
      const { kind, records, live, underneath, settled } = await touched(input, ctx)
      if (settled) return { target: { id: String(input.planId) }, items: [`Nothing changes. This plan is ${input.undo === true ? 'not applied' : 'applied already'}.`, 'Campaign ' + input.campaign] }
      const pages = some(live, 'live page', 'live pages')
      const items = kind === 'leads'
        ? input.undo === true ? [`Remove ${some(records, 'imported lead', 'imported leads')}. Nothing was sent to them.`]
          : [`Record old leads from a file of ${some(records, 'row', 'rows')}. Nothing is sent to them.`, kept]
        : input.undo === true ? [`Hide ${old(records)} again.`, ...(live ? [`Visitors to their old addresses stop reaching ${pages}.`] : [])]
          : [`Record ${old(records)} as history. Nothing is published or sent.`,
            live ? `Visitors to their old addresses go to ${pages} from now on.` : 'Visitors to an old address go to its new page once that is live.']
      if (underneath.length) items.push(input.undo === true ? `Visitors to an old address go to ${underneath.join(', ')} again.`
        : `Visitors to an old address stop reaching ${underneath.join(', ')}, because its new page here is not live.`)
      return { target: { id: String(input.planId) }, items: [...items, 'Campaign ' + input.campaign] }
    },
  },
}
