// Pages with fixed ids and dates, so their bytes can be compared from one version of Trowel to the next.
import { makeRevision } from '../src/trowel/pages/index.ts'

export const origin = 'https://trowel.test'
const now = '2026-02-01T10:00:00.000Z'
const observation = { id: 'seen', query: 'bread for a wedding', url: 'https://bakes.example.org/', source: 'Search Console', capturedAt: now,
  start: '2026-01-01', end: '2026-01-28', impressions: 40, clicks: 2, coverage: 'One page' }
const assertion = 'We bake bread for weddings in Harbour Street.'
export const input = (change = {}, brief = {}) => ({
  observationId: 'seen', slug: 'wedding-bread', previous: null, rationale: 'Answer the search.',
  brief: { audience: 'Couples', channel: 'Search', offer: assertion, goal: 'Request', cta: 'Send request', href: 'lead',
    fact: { assertion, source: 'https://bakes.example.org/weddings', capturedAt: now }, ...brief },
  copy: { title: 'Bread for a wedding?', heading: 'Bread for a wedding?', answer: assertion, description: assertion, indexed: true },
  ...change,
})
export const revisionOf = (change, brief, previous = null, look) =>
  ({ ...makeRevision(input(change, brief), observation, previous, 'owner', now, null, look), id: 'page-one' })

export const plainPages = () => ({
  form: revisionOf(),
  asks: revisionOf({ form: { question: 'What would you like?', telephone: 'Only to call you back', next: 'We answer within the week.' } }),
  link: revisionOf({ omitGoalReference: true }, { cta: 'Learn more', href: 'https://bakes.example.org/order' }),
})
