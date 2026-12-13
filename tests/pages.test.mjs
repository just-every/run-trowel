import test from 'node:test'
import assert from 'node:assert/strict'
import { makeRevision, renderPage, diff } from '../src/trowel/pages/index.ts'
import { Invalid } from '../src/trowel/model.ts'

const now = '2026-12-13T10:00:00Z'
const actor = 'operator-1'
const origin = 'https://campaign.example.test'
const observation = {
  id: 'query-1', query: 'Can my team try the workspace', url: 'https://example.test/trial',
  source: 'search-console', capturedAt: now, start: '2026-12-01', end: '2026-12-12',
  impressions: 740, clicks: 8, coverage: 'Observed query rows',
}

function input({ assertion = 'Start a 14-day trial.', cta = 'Start a 14-day trial',
  href = 'https://example.test/trial', indexed = true } = {}) {
  return {
    slug: 'workspace-trial',
    brief: {
      audience: 'Small teams', channel: 'organic', goal: 'trial started', offer: assertion, cta, href,
      fact: { assertion, source: 'https://example.test/offers', capturedAt: now },
    },
    copy: {
      title: 'Can my team try the workspace?', heading: 'Can my team try the workspace?',
      answer: assertion, description: assertion, indexed,
    },
    rationale: 'The trial query has impressions and few clicks.',
  }
}

test('an external trial page renders a grounded answer and routes the CTA through the revision', () => {
  const revision = makeRevision(input(), observation, null, actor, now)
  assert.match(revision.id, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/)
  assert.equal(revision.actor, actor)
  assert.equal(revision.createdAt, now)
  const html = renderPage(revision, origin)
  assert.match(html, /<h1>Can my team try the workspace\?<\/h1>/)
  assert.match(html, /<p class="answer">Start a 14-day trial\.<\/p>/)
  assert.ok(html.includes('rel="canonical" href="' + origin + '/p/workspace-trial"'))
  assert.ok(html.includes('href="/go/' + revision.id + '">Start a 14-day trial'))
  assert.ok(!html.includes(revision.brief.href))
  assert.doesNotMatch(html, /<script\b|<form\b/i)
})

test('a paid-only lead page has native validation and separate marketing consent', () => {
  const draft = input({ assertion: 'The "Teams" plan includes A & B.', cta: 'Get in touch',
    href: 'lead', indexed: false })
  const revision = makeRevision(draft, observation, null, actor, now)
  const html = renderPage(revision, origin)
  assert.match(html, /name="robots" content="noindex\b/)
  assert.match(html, /name="description" content="The &quot;Teams&quot; plan includes A &amp; B\."/)
  assert.ok(html.includes('method="post" action="/lead/' + revision.id + '"'))
  assert.match(html, /<input type="email" name="email"[^>]* required\b/)
  assert.match(html, /<input type="checkbox" name="consent" value="on" required>/)
  const marketing = html.match(/<input type="checkbox" name="marketing" value="on"[^>]*>/)?.[0]
  assert.ok(marketing)
  assert.doesNotMatch(marketing, /\b(?:required|checked)\b/)
  assert.match(html, /id="lead-notice"/)
  assert.match(html, /<button[^>]*type="submit">Get in touch/)
  assert.doesNotMatch(html, /<script\b|href="\/go\//i)
})

test('a source change keeps the old revision and shows both capture records in the editor', () => {
  const firstDraft = input()
  const observed = { ...observation }
  const first = makeRevision(firstDraft, observed, null, actor, now)
  const originalArtifact = renderPage(first, origin)
  const later = '2026-12-14T10:00:00Z'
  const nextDraft = input({ assertion: 'Start a 7-day trial.', cta: 'Start a 7-day trial' })
  nextDraft.brief.fact.capturedAt = later
  nextDraft.copy.indexed = false
  const next = makeRevision(nextDraft, observation, first, actor, later)
  firstDraft.brief.fact.assertion = 'Changed outside the revision'
  observed.query = 'Changed outside the revision'

  assert.throws(() => { first.brief.fact.assertion = 'Edited' }, TypeError)
  assert.equal(renderPage(first, origin), originalArtifact)
  assert.equal(first.observation.query, observation.query)
  assert.notEqual(next.id, first.id)
  assert.equal(next.previous, first.id)
  assert.equal(diff(null, first).evidence.before, null)
  const review = diff(first, next)
  assert.equal(review.observation.url, observation.url)
  assert.equal(review.evidence.before.assertion, 'Start a 14-day trial.')
  assert.deepEqual(review.evidence.after, nextDraft.brief.fact)
  assert.deepEqual(review.changes.find(change => change.field === 'copy.answer'), {
    field: 'copy.answer', before: 'Start a 14-day trial.', after: 'Start a 7-day trial.',
  })
  assert.deepEqual(review.changes.find(change => change.field === 'copy.indexed'), {
    field: 'copy.indexed', before: true, after: false,
  })
  assert.equal(review.check.path, '/p/workspace-trial')
  assert.equal(review.check.indexed, false)
})

test('untrusted input cannot add public claims, unsupported actions, unsafe destinations or markup', () => {
  const invalidEdits = [
    draft => { draft.copy.answer += ' It costs $1.' },
    draft => { draft.brief.offer = 'Free for life' },
    draft => { draft.copy.description = 'Only $1' },
    draft => { draft.copy.heading = 'Why is the workspace free forever?' },
    draft => { draft.copy.title = 'The #1 workspace' },
    draft => { draft.brief.cta = 'Book a demo' },
    draft => { draft.brief.href = 'javascript:alert(1)' },
    draft => { draft.brief.href = 'https://example.test@other.test' },
    draft => { draft.brief.fact.source = '//example.test/offers' },
    draft => { draft.brief.fact.capturedAt = '2026-02-30T10:00:00Z' },
    draft => { draft.copy.answer = '<img src=x onerror=alert(1)>' },
    draft => { draft.copy.indexed = 'false' },
    draft => { draft.slug = '../other' },
    draft => { draft.brief = null },
  ]
  for (const edit of invalidEdits) {
    const draft = input()
    edit(draft)
    assert.throws(() => makeRevision(draft, observation, null, actor, now), Invalid)
  }
})
