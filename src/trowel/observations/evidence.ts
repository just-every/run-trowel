import { Invalid, field } from '../model.ts'
import type { Input } from '../model.ts'
import { choice, day, identifier, instant, keys, list, maybeUrl, number, object, source, text, url, window } from './validate.ts'

export const methods = ['api', 'vane', 'export', 'report_ui', 'consensual', 'first_party', 'operator'] as const
export type Method = typeof methods[number]
export const devices = ['desktop', 'mobile', 'tablet'] as const

export const definitions = {
  organic: { dimensions: ['query', 'url', 'country', 'device'], metrics: {
    clicks: 'Provider-reported organic clicks',
    impressions: 'Provider-reported organic impressions',
    averagePosition: 'Provider-reported average organic position',
    ctr: 'Provider-reported click-through ratio, 0 to 1',
  } },
  google_ai: { dimensions: ['url', 'country'], metrics: {
    clicks: 'Google generative AI scope clicks',
    impressions: 'Google generative AI scope impressions',
    ctr: 'Google generative AI scope click-through ratio, 0 to 1',
  } },
  bing_ai: { dimensions: ['url'], metrics: {
    citationCount: 'Bing report citation count',
  } },
  answer: { dimensions: ['query', 'country', 'language', 'model', 'promptRevision'], metrics: {
    mentions: 'Observed brand mention in the answer text',
    citations: 'Observed linked citations and optional supported claims',
    costUsd: 'Reported cost for this sample in USD',
  } },
  serp: { dimensions: ['query', 'url', 'country', 'device'], metrics: {
    rank: 'Captured result position, beginning at 1',
    checkedThrough: 'Last result position examined when the target was absent or present',
    costUsd: 'Reported cost for this sample in USD',
  } },
  demand: { dimensions: ['query', 'country', 'device'], metrics: {
    estimatedMonthlySearches: 'Provider estimate of monthly search demand',
  } },
  referral: { dimensions: ['url'], metrics: {
    visits: 'Observed referral visits in the declared first-party source',
  } },
  hypothesis: { dimensions: ['query', 'url', 'country', 'device'], metrics: {
    premise: 'Qualitative hypothesis',
  } },
  audit: { dimensions: ['url'], metrics: {
    issue: 'Original reported issue',
    severity: 'Source-reported issue severity',
  } },
  redirect: { dimensions: ['url'], metrics: {
    destination: 'Reported redirect destination',
  } },
} satisfies Record<string, { dimensions: string[], metrics: Record<string, string> }>

export type Kind = keyof typeof definitions
export const kinds = Object.keys(definitions) as Kind[]
export const coverageStates = ['reported', 'partial', 'empty', 'late', 'quota', 'unauthorized', 'unavailable', 'unsupported'] as const

export interface Coverage {
  state: typeof coverageStates[number]
  note: string | null
  freshThrough: string | null
}

export function coverage(value: unknown): Coverage {
  const input = object(value, 'coverage')
  keys(input, ['state', 'note', 'freshThrough'])
  const state = choice(input.state, coverageStates, 'coverage.state')
  const note = text(input, 'note')
  if (state !== 'reported' && !note) throw new Invalid('Explain evidence coverage')
  return { state, note, freshThrough: input.freshThrough == null ? null : day(input.freshThrough, 'freshThrough') }
}

export function canHaveValues(state: Coverage['state']) {
  return state === 'reported' || state === 'partial' || state === 'late'
}

export interface Scope {
  query: string | null
  url: string | null
  country: string | null
  device: typeof devices[number] | null
  language: string | null
  model: string | null
  promptRevision: string | null
}

export function scope(value: unknown, kind: Kind): Scope {
  const input = object(value, 'scope')
  keys(input, definitions[kind].dimensions)
  const country = text(input, 'country', 3)?.toUpperCase() ?? null
  if (country && !/^[A-Z]{2,3}$/.test(country)) throw new Invalid('Check country')
  const language = text(input, 'language', 35)
  if (language && !/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(language)) throw new Invalid('Check language')
  return {
    query: text(input, 'query'),
    url: maybeUrl(input, 'url'),
    country,
    device: input.device == null ? null : choice(input.device, devices, 'device'),
    language,
    model: text(input, 'model', 160),
    promptRevision: input.promptRevision == null ? null : identifier(input, 'promptRevision'),
  }
}

function citations(value: unknown) {
  return value == null ? null : list(value, 'citations', 25).map(entry => {
    const input = object(entry, 'citation')
    keys(input, ['url', 'claim'])
    return { url: url(field(input, 'url', 2048), 'citation URL'), claim: text(input, 'claim') }
  })
}

function counts(metrics: Input) {
  return {
    clicks: number(metrics.clicks, 'clicks'),
    impressions: number(metrics.impressions, 'impressions'),
    ctr: number(metrics.ctr, 'ctr', 0, 1, false),
  }
}

const measures = {
  organic: (m: Input) => ({ ...counts(m), averagePosition: number(m.averagePosition, 'averagePosition', 1, Number.MAX_SAFE_INTEGER, false) }),
  google_ai: counts,
  bing_ai: (m: Input) => ({ citationCount: number(m.citationCount, 'citationCount') }),
  answer: (m: Input) => {
    if (m.mentions != null && typeof m.mentions !== 'boolean') throw new Invalid('Check mentions')
    return {
      mentions: m.mentions ?? null,
      citations: citations(m.citations),
      costUsd: number(m.costUsd, 'costUsd', 0, Number.MAX_SAFE_INTEGER, false),
    }
  },
  serp: (m: Input) => {
    const rank = number(m.rank, 'rank', 1)
    const checkedThrough = number(m.checkedThrough, 'checkedThrough', 1)
    if (rank !== null && checkedThrough !== null && rank > checkedThrough) throw new Invalid('Check result depth')
    return { rank, checkedThrough, costUsd: number(m.costUsd, 'costUsd', 0, Number.MAX_SAFE_INTEGER, false) }
  },
  demand: (m: Input) => ({ estimatedMonthlySearches: number(m.estimatedMonthlySearches, 'estimatedMonthlySearches') }),
  referral: (m: Input) => ({ visits: number(m.visits, 'visits') }),
  hypothesis: (m: Input) => ({ premise: text(m, 'premise') }),
  audit: (m: Input) => ({ issue: text(m, 'issue'), severity: text(m, 'severity', 100) }),
  redirect: (m: Input) => ({ destination: maybeUrl(m, 'destination') }),
}

interface Provenance {
  provider: string
  method: Method
  property: string | null
  source: string
  collector: string | null
}

export function provenance(input: Input, kind: Kind): Provenance {
  const provider = identifier(input, 'provider')
  const method = choice(input.method, methods, 'method')
  const property = text(input, 'property', 2048)
  if (property?.includes('://')) url(property, 'property')

  const allowed: Partial<Record<Kind, readonly Method[]>> = {
    organic: ['api', 'vane', 'export', 'report_ui'],
    google_ai: ['api', 'vane', 'export', 'report_ui'],
    bing_ai: ['export', 'report_ui'],
    answer: ['api', 'report_ui', 'consensual', 'export'],
    serp: ['api', 'report_ui', 'export'],
    demand: ['api', 'report_ui', 'export'],
    referral: ['first_party', 'vane', 'export'],
    hypothesis: ['operator'],
  }
  if (allowed[kind] && !allowed[kind].includes(method)) throw new Invalid('Unsupported provider method', 422)
  if (kind === 'organic' && !['google', 'bing'].includes(provider) ||
      kind === 'google_ai' && provider !== 'google' || kind === 'bing_ai' && provider !== 'bing') {
    throw new Invalid('Unsupported provider scope', 422)
  }
  if (['organic', 'google_ai', 'bing_ai', 'referral'].includes(kind) && !property) throw new Invalid('Check property')
  return { provider, method, property, source: source(input, 'source'), collector: text(input, 'collector', 160) }
}

interface RecordFields extends Provenance {
  site: string
  capturedAt: string
  start: string
  end: string
  scope: Scope
  coverage: Coverage
}
export type Snapshot = {
  [K in Kind]: RecordFields & { kind: K, metrics: ReturnType<typeof measures[K]> }
}[Kind]
export type Evidence = Snapshot & { id: string, recordedBy: string, run: string | null }

export const rowKeys = ['kind', 'provider', 'method', 'property', 'source', 'collector', 'capturedAt',
  'start', 'end', 'scope', 'coverage', 'metrics']

export function snapshot(input: Input, site: string): Snapshot {
  keys(input, rowKeys)
  const kind = choice(input.kind, kinds, 'kind')
  const fields = scope(input.scope, kind)
  const origin = provenance(input, kind)
  const status = coverage(input.coverage)
  const metrics = object(input.metrics, 'metrics')
  keys(metrics, Object.keys(definitions[kind].metrics))
  const values = measures[kind](metrics)
  const capturedAt = instant(input.capturedAt)
  const dates = window(input)
  if (status.freshThrough && status.freshThrough > capturedAt.slice(0, 10)) throw new Invalid('Check freshThrough')
  if (!canHaveValues(status.state) && Object.entries(values).some(([key, value]) => key !== 'costUsd' && value !== null)) {
    throw new Invalid('Unmeasured evidence cannot have results')
  }
  if (status.state === 'reported' && !Object.entries(values).some(([key, value]) => key !== 'costUsd' && value !== null)) {
    throw new Invalid('Report missing evidence coverage')
  }
  if (kind === 'answer' && (!fields.query || !fields.country || !fields.language || !fields.model || !fields.promptRevision || !origin.collector)) {
    throw new Invalid('Answer evidence requires question, market, language, model, prompt revision and collector')
  }
  if (kind === 'answer' && status.state === 'reported' && (metrics.mentions == null || metrics.citations == null)) {
    throw new Invalid('Report partial answer coverage for missing observations')
  }
  if ((kind === 'serp' || kind === 'demand') && (!fields.query || !fields.country || !fields.device)) {
    throw new Invalid('Query evidence requires query, market and device')
  }
  if ((kind === 'audit' || kind === 'redirect') && !fields.url) throw new Invalid('Check scope.url')
  return { ...origin, ...dates, site, kind, capturedAt, scope: fields, coverage: status, metrics: values } as Snapshot
}
