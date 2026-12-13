import { Invalid } from '../model.ts'
import type { Context, Input } from '../model.ts'
import { definitions, kinds, provenance, rowKeys, snapshot } from './evidence.ts'
import type { Evidence } from './evidence.ts'
import { providerRowLimit } from './providers.ts'
import { digest, evidenceWrites, identify } from './store.ts'
import { choice, identifier, keys, list, object, text } from './validate.ts'

interface Plan {
  site: string
  kind: keyof typeof definitions
  attachment: string
  mapping: Record<string, string>
  records: Evidence[]
  rejected: { row: number, reason: string }[]
  unsupported: string[]
  total: number
}

const numeric = new Set(['clicks', 'impressions', 'ctr', 'averagePosition', 'citationCount', 'costUsd', 'rank',
  'estimatedMonthlySearches', 'checkedThrough', 'visits'])

function fromColumn(value: unknown, path: string): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return null
  const key = path.split('.').at(-1)!
  if (path.startsWith('metrics.') && numeric.has(key) && /^\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed)
  if (key === 'mentions' && (trimmed === 'true' || trimmed === 'false')) return trimmed === 'true'
  return trimmed
}

export async function importPlan(ctx: Context, input: Input) {
  keys(input, ['site', 'kind', 'attachment', 'defaults', 'mapping', 'rows'])
  const site = identifier(input, 'site')
  const kind = choice(input.kind, kinds, 'kind')
  const attachment = identifier(input, 'attachment')
  const defaults = object(input.defaults, 'defaults')
  keys(defaults, ['provider', 'method', 'property', 'source', 'collector', 'capturedAt', 'start', 'end', 'coverage'])
  const origin = provenance(defaults, kind)
  if (!['export', 'report_ui', 'consensual', 'operator'].includes(origin.method)) {
    throw new Invalid('Historical import requires a historical collection method')
  }
  const spec = definitions[kind]
  const mapping = Object.fromEntries(Object.entries(object(input.mapping ?? {}, 'mapping')).map(([path, value]) => {
    const column = text({ value }, 'value', 128)
    if (!column || !['source', 'collector', 'capturedAt', 'start', 'end', ...spec.dimensions.map(key => 'scope.' + key),
      ...Object.keys(spec.metrics).map(key => 'metrics.' + key)].includes(path)) {
      throw new Invalid('Invalid import mapping')
    }
    return [path, column] as const
  }).sort(([a], [b]) => a.localeCompare(b)))
  const rows = list(input.rows, 'rows', providerRowLimit)
  if (!rows.length) throw new Invalid('Supply import rows')
  const records: Evidence[] = []
  const rejected: Plan['rejected'] = []
  const unsupported = new Set<string>()
  for (const [index, value] of rows.entries()) {
    try {
      const raw = object(value, 'import row')
      if (Object.keys(raw).length > 80) throw new Invalid('Too many import columns')
      const projected: Input = { ...defaults, scope: {}, metrics: {} }
      const mapped = Object.keys(mapping).length > 0
      if (mapped) {
        for (const [path, column] of Object.entries(mapping)) {
          if (!Object.hasOwn(raw, column)) continue
          const [group, key] = path.split('.')
          if (key) object(projected[group], group)[key] = fromColumn(raw[column], path)
          else projected[group] = fromColumn(raw[column], path)
        }
      } else {
        for (const [key, entry] of Object.entries(raw)) {
          if (!rowKeys.includes(key) || ['kind', 'provider', 'property', 'method'].includes(key)) continue
          if (key === 'scope' || key === 'metrics') {
            const allowed = key === 'scope' ? spec.dimensions : Object.keys(spec.metrics)
            projected[key] = Object.fromEntries(Object.entries(object(entry, key)).filter(([name]) => {
              if (!allowed.includes(name)) unsupported.add(key + '.' + name.slice(0, 120))
              return allowed.includes(name)
            }))
          } else {
            projected[key] = entry
          }
        }
      }
      const columns = mapped ? Object.values(mapping) : Object.keys(projected)
      for (const key of Object.keys(raw)) if (!columns.includes(key)) unsupported.add(key.slice(0, 128))
      const record = await identify(snapshot({ ...projected, kind }, site), ctx.actor)
      records.push(record)
    } catch (error) {
      if (!(error instanceof Invalid)) throw error
      rejected.push({ row: index + 1, reason: error.message })
    }
  }
  if (unsupported.size > 80) throw new Invalid('Too many distinct import columns')
  const plan: Plan = { site, kind, attachment, mapping, records, rejected, unsupported: [...unsupported].sort(), total: rows.length }
  const id = await digest(['import', {
    ...plan, records: records.map(record => record.id),
  }])
  const body = JSON.stringify(plan)
  if (new TextEncoder().encode(body).byteLength > 192_000) throw new Invalid('Import plan exceeds 192 KB')
  await ctx.db.prepare('INSERT INTO tw_search_imports (id, site, body) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(id, site, body).run()

  const ids = [...new Set(records.map(row => row.id))]
  const existing = ids.length
    ? (await ctx.db.prepare('SELECT count(*) AS count FROM tw_search_evidence WHERE id IN (' + ids.map(() => '?').join(',') + ')')
        .bind(...ids).first<{ count: number }>())?.count ?? 0
    : 0
  return {
    id, site, attachment, mapping, kind, provider: origin.provider, method: origin.method,
    coverage: definitions[kind], total: plan.total, accepted: records.length,
    duplicates: records.length - ids.length + existing, rejected, unsupported: plan.unsupported,
    start: records.map(row => row.start).sort().at(0) ?? null,
    end: records.map(row => row.end).sort().at(-1) ?? null,
    rows: records.map(({ id, source, start, end, scope, coverage }) => ({ id, source, start, end, scope, coverage })),
  }
}

export async function importApply(ctx: Context, input: Input) {
  keys(input, ['site', 'plan'])
  const site = identifier(input, 'site')
  const id = identifier(input, 'plan')
  const row = await ctx.db.prepare('SELECT body FROM tw_search_imports WHERE site = ? AND id = ?')
    .bind(site, id).first<{ body: string }>()
  if (!row) throw new Invalid('Import plan not found', 404)
  const plan = JSON.parse(row.body) as Plan
  const records = plan.records.map(record => ({ ...record, recordedBy: ctx.actor }))
  const statements = await evidenceWrites(ctx, records)
  const results = statements.length ? await ctx.db.batch(statements) : []
  const inserted = results.slice(0, records.length).reduce((sum, result) => sum + result.meta.changes, 0)
  return { id, attachment: plan.attachment, accepted: records.length, inserted, duplicates: records.length - inserted,
    rejected: plan.rejected, unsupported: plan.unsupported }
}

const sections = {
  evidence: 'tw_search_evidence',
  watches: 'tw_search_watches',
  panels: 'tw_answer_panels',
  imports: 'tw_search_imports',
  runs: 'tw_search_runs',
} as const

export async function exportHistory(ctx: Context, input: Input) {
  keys(input, ['site', 'section', 'after'])
  const site = identifier(input, 'site')
  const section = choice(input.section ?? 'evidence', Object.keys(sections) as (keyof typeof sections)[], 'section')
  const after = input.after == null ? '' : identifier(input, 'after')
  const { results } = await ctx.db.prepare(
    'SELECT id, body FROM ' + sections[section] + ' WHERE site = ? AND id > ? AND body IS NOT NULL ORDER BY id LIMIT 21',
  ).bind(site, after).all<{ id: string, body: string }>()
  const page = results.slice(0, 20)
  return {
    format: 'trowel-search-1', site, section, sections: Object.keys(sections),
    records: page.map(row => ({ id: row.id, body: JSON.parse(row.body) as unknown })),
    next: results.length > page.length ? page.at(-1)!.id : null,
  }
}
