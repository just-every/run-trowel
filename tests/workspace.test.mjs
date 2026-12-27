import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commands } from '../src/trowel/commands.ts'
import { publicPage } from '../src/trowel/public.ts'
import { readGoalReference } from '../src/trowel/outcomes/handoff.ts'
import { listAnswers } from '../src/trowel/answers.ts'
import { history } from '../src/trowel/agent/history.ts'
import { visitor } from './visitor.mjs'
import { store } from './store.mjs'

const origin = 'https://trowel.example.test'
const slug = 'trial'
const url = origin + '/p/' + slug
const now = '2026-01-05T00:00:00.000Z'
const day = n => `2026-01-0${n}T00:00:00.000Z`

function setup(t, handoff) {
  const db = store()
  t.after(() => db.close())
  const ctx = { db, origin, actor: 'operator', now }
  return {
    db,
    call: (name, input = {}) => commands[name](ctx, input),
    visit: (path, init) => publicPage(ctx, new Request(new URL(path, origin), visitor(init)), handoff),
  }
}

test('after Restore, old and fresh buttons credit the releases that served the same revision', async t => {
  const destination = 'https://offer.example.org/start?plan=team%20trial#signup'
  const handoff = { destination, secret: crypto.randomUUID() }
  const { call, visit } = setup(t, handoff)
  t.mock.method(globalThis, 'fetch', visit)
  const fact = { assertion: 'Trials are available.', source: 'https://offer.example.org/', capturedAt: now }
  const { id: observationId } = await call('change.observe_site', { companySite: fact.source, question: 'Trial?', fact })
  async function publish(cta, prior) {
    const { revision } = await call('change.propose', {
      observationId, slug, previous: prior?.revision, rationale: 'Try a new button.',
      brief: { audience: 'Teams', channel: 'Search', offer: fact.assertion, goal: 'Trial', cta, href: destination, fact },
      copy: { title: 'Trial?', heading: 'Trial?', answer: fact.assertion, description: fact.assertion, indexed: false },
    })
    return call('release.publish', { revisionId: revision.id, expected: prior?.id ?? null, operation: revision.id })
  }
  async function button(release, campaign) {
    assert.equal((await call('release.verify', { releaseId: release.id })).outcome, 'verified')
    const html = await (await visit(release.url + '?utm_campaign=' + campaign)).text()
    return /href="(\/go\/[^"]+)"/.exec(html)[1].replaceAll('&amp;', '&')
  }
  const first = await publish('Learn more')
  const old = await button(first, 'spring')
  const second = await publish('View offer', first)
  const third = await publish('Continue', second)
  assert.equal((await visit(old)).status, 404)
  const back = await call('release.rollback', { releaseId: first.id, expected: third.id, operation: 'restore' })
  assert.equal(back.revision, first.revision)
  assert.notEqual(back.id, first.id)
  const fresh = await button(back, 'summer')
  for (const [link, release, campaign] of [[old, first, 'spring'], [fresh, back, 'summer']]) {
    const click = await visit(link)
    assert.equal(click.status, 303)
    const { campaigns } = await call('campaign.results', { releaseId: release.id })
    assert.deepEqual(campaigns.named.map(c => [c.utm_campaign, c.visits, c.clicks]), [[campaign, 1, 1]])
    assert.equal(await readGoalReference(new URL(click.headers.get('Location')), origin, handoff), release.id)
  }
  // A link from before buttons named their release still works, but could belong to either one.
  assert.equal((await visit('/go/' + first.revision)).headers.get('Location'), destination)
  const { current, previous } = await call('campaign.results', { releaseId: back.id, previousReleaseId: first.id })
  assert.deepEqual([previous.counts.clicks, current.counts.clicks], [1, 1])
})

test('workspace follows the public route after releases and checks are restored in reverse order', async t => {
  const { db, call, visit } = setup(t)
  for (const id of ['first', 'second']) {
    const body = { id, slug, copy: { heading: id }, brief: { href: 'https://offer.example.test' } }
    await db.prepare('INSERT INTO tw_revisions VALUES (?,?,?,?,?)')
      .bind(id, slug, JSON.stringify(body), '<h1>' + id + '</h1>', 'test-digest').run()
  }

  const live = { id: 'live', revision: 'second', url, actor: 'operator', digest: 'test-digest',
    publishedAt: day(2), verifiedAt: day(3) }
  // Restore newest rows first, with predecessor references checked at commit.
  await db.batch([
    db.prepare('PRAGMA defer_foreign_keys=ON'),
    ...[
      ['new-b', 'new-a', 4], ['new-a', 'live', 4], ['live', 'old', 2], ['old', null, 1],
    ].map(([id, previous, published]) => db.prepare('INSERT INTO tw_releases VALUES (?,?,?,?,?,?)')
      .bind(id, slug, JSON.stringify(id === live.id ? live : {
        ...live, id, revision: 'first', publishedAt: day(published), verifiedAt: null,
      }), id, previous, 'publish')),
    db.prepare('INSERT INTO tw_routes VALUES (?,?)').bind(slug, live.id),
    ...[
      ['check-b', 3, 'verified'], ['check-a', 3, 'unverified'], ['check-z', 2, 'unverified'],
    ].map(([id, checked, outcome]) => db.prepare('INSERT INTO tw_checks VALUES (?,?,?,?,?,?)')
      .bind(id, live.id, day(checked), null, null, outcome)),
    db.prepare('INSERT INTO tw_followup (release_id,due_at) VALUES (?,?)').bind(live.id, day(9)),
  ])
  const response = await visit(url)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('X-Trowel-Release'), live.id)
  assert.equal(await response.text(), '<h1>second</h1>')

  const state = await call('workspace.read', { revisionId: 'first' })
  assert.deepEqual(state.current, {
    release: live, action: 'publish', previous: 'old', due_at: day(9), outcome: 'verified',
  })
  assert.deepEqual(state.history.map(({ release }) => release.id), ['new-b', 'new-a', 'live', 'old'])
  assert.deepEqual(state.history[2], state.current)
  assert.deepEqual(state.totals, { visits: 1, clicks: 0, leads: 0, goals: null })

  // Fill the history with 25 newer releases. The routed release still has a slot.
  await db.batch(Array.from({ length: 23 }, (_, index) => {
    const id = 'extra-' + index
    return db.prepare('INSERT INTO tw_releases VALUES (?,?,?,?,?,?)')
      .bind(id, slug, JSON.stringify({ ...live, id, publishedAt: day(4) }), id, null, 'publish')
  }))
  const full = (await call('workspace.read')).history
  assert.equal(full.length, 25)
  assert.deepEqual(full.at(-1), state.current)

  const routedVersion = await call('workspace.version')
  await db.prepare('DELETE FROM tw_routes WHERE slug=?').bind(slug).run()
  assert.notDeepEqual(await call('workspace.version'), routedVersion)
  assert.equal((await visit(url)).status, 404)
  const unrouted = await call('workspace.read')
  assert.equal(unrouted.current, null)
  assert.equal(unrouted.totals, null)
  assert.equal(unrouted.history.length, 25)
  assert.ok(unrouted.history.every(({ release }) => release.id !== live.id))
})

test('the newest page and draft stay first after a restore put the rows back in another order', async t => {
  const { db, call } = setup(t)
  const observation = { id: 'search', query: 'trial', start: day(1), end: day(2) }
  await db.prepare('INSERT INTO tw_observations VALUES (?,?)').bind(observation.id, JSON.stringify(observation)).run()
  for (const [id, previous, created] of [['c-newest', 'a-older', 4], ['a-older', 'b-oldest', 3], ['b-oldest', null, 2]]) {
    const body = { id, slug, previous, observation, copy: { heading: id }, brief: { href: 'lead' }, createdAt: day(created) }
    await db.prepare('INSERT INTO tw_revisions VALUES (?,?,?,?,?)').bind(id, slug, JSON.stringify(body), '<h1>' + id + '</h1>', id).run()
    await db.prepare('INSERT INTO tw_editorial_drafts VALUES (?,NULL,?,?,NULL,?,?)').bind(id, id, 'Copy', 'operator', day(created)).run()
  }
  const newestFirst = ['c-newest', 'a-older', 'b-oldest']
  assert.deepEqual((await call('workspace.read')).revisions.map(row => row.id), newestFirst)
  const { matches } = await listAnswers({ db, origin, now }, new URLSearchParams())
  assert.deepEqual(matches.map(row => row.revision), ['c-newest'])
  for (const view of ['drafts', 'revisions']) {
    const first = await history({ db, origin, now }, { limit: 2 }, view)
    const rest = await history({ db, origin, now }, { limit: 2, after: first.next }, view)
    assert.deepEqual([...first.items, ...rest.items].map(row => row.id), newestFirst, view)
  }
})

test('workspace version tracks agent writes across ordinary public traffic', async t => {
  const { call, visit } = setup(t)
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = visit

  const version = async () => (await call('workspace.version')).version
  let last = await version()
  async function write(name, input) {
    const result = await call(name, input)
    const next = await version()
    assert.notEqual(next, last, name)
    last = next
    return result
  }

  const query = 'Trial'
  const observation = await write('search.snapshot_import', {
    query, url, source: 'Brief', capturedAt: now, start: '2026-01-01', end: '2026-01-04',
    impressions: null, clicks: null, coverage: 'One page',
  })
  const assertion = 'Trials are available'
  const { revision } = await write('change.propose', {
    observationId: observation.id, slug, rationale: 'Answer the trial query.',
    brief: { audience: 'Buyers', channel: 'search', offer: assertion, goal: 'Trials',
      cta: 'Learn more', href: 'https://offer.example.test',
      fact: { assertion, source: url, capturedAt: now } },
    copy: { title: query, heading: query + '?', answer: assertion, description: assertion, indexed: false },
  })
  const { expected } = await call('release.prepare', { revisionId: revision.id })
  assert.equal(await version(), last)

  const live = await write('release.publish', { revisionId: revision.id, expected, operation: 'publish' })
  assert.equal((await visit(url)).status, 200)
  assert.equal((await visit('/go/' + revision.id)).status, 303)
  assert.deepEqual((await call('workspace.read')).totals, { visits: 1, clicks: 1, leads: 0, goals: null })
  assert.equal(await version(), last)

  const check = await write('release.verify', { releaseId: live.id })
  assert.equal(check.outcome, 'verified')
  const rollback = await write('release.rollback', { releaseId: live.id, expected: live.id, operation: 'rollback' })
  const retired = await write('release.unpublish', { expected: rollback.id, operation: 'retire' })
  const state = await call('workspace.read')
  assert.equal(state.current.release.id, retired.id)
  assert.equal(state.current.action, 'unpublish')
  assert.equal(state.totals, null)
  assert.equal((await visit(url)).status, 404)
})
