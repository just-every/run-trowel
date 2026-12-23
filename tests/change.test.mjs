import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { commands } from '../src/trowel/change/index.ts'

const origin = 'https://site.example.com'
const publicUrl = origin + '/offer'
const oldHtml = '<title>Old answer</title>'
const newHtml = '<title>New answer</title>'
const via = { kind: 'permitted', via: 'authorized publishing interface' }
const sha256 = html => createHash('sha256').update(html).digest('hex')

function fixture(t) {
  const sql = new DatabaseSync(':memory:')
  sql.exec('CREATE TABLE tw_revisions (id TEXT PRIMARY KEY, body TEXT NOT NULL, html TEXT NOT NULL)')
  sql.exec(readFileSync(new URL('../migrations/core/0027_change.sql', import.meta.url), 'utf8'))
  sql.exec(readFileSync(new URL('../migrations/core/0022_sites.sql', import.meta.url), 'utf8'))
  sql.prepare("INSERT INTO trowel_sites VALUES ('site',?,'/offer',?,?,'proof','2026-01-01','owner','2026-01-01','owner')").run(origin,publicUrl,publicUrl)
  const insert = sql.prepare('INSERT INTO tw_revisions VALUES (?, ?, ?)')
  for (const [id, previous, html] of [['old', null, oldHtml], ['new', 'old', newHtml]]) {
    const capturedAt = '2026-12-01T00:00:00Z'
    const body = {
      id, previous, slug: 'offer', actor: 'author', createdAt: capturedAt, rationale: 'clarify the answer',
      observation: { id: 'query', url: publicUrl, query: 'offer', source: 'crawl', capturedAt,
        start: capturedAt, end: capturedAt, impressions: null, clicks: null, coverage: 'public page' },
      brief: { audience: 'buyers', channel: 'search', offer: 'trial', goal: 'start', cta: 'Try',
        href: origin + '/trial', fact: { assertion: 'Trial available', source: origin, capturedAt } },
      copy: { title: id, heading: 'Offer', answer: 'Trial available', description: 'Offer details', indexed: true },
    }
    insert.run(id, JSON.stringify(body), html)
  }
  t.after(() => sql.close())

  const db = {
    prepare(query) {
      const statement = sql.prepare(query)
      const bind = (...args) => ({
        first: async () => statement.get(...args) ?? null,
        run: async () => ({ meta: { changes: Number(statement.run(...args).changes) } }),
      })
      return { ...bind(), bind }
    },
  }
  const ctx = { db, origin: 'https://app.example.com', actor: 'agent', now: '2026-12-01T12:00:00Z' }
  const html = text => new Response(text, { headers: { 'content-type': 'text/html' } })
  const web = {
    serve: () => html(oldHtml),
    ipv6: [],
    calls: [],
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const endpoint = new URL(url)
    if (endpoint.hostname === 'cloudflare-dns.com') {
      return Response.json({
        Status: 0,
        Answer: endpoint.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : web.ipv6,
      })
    }
    web.calls.push(endpoint.href)
    assert.equal(init.redirect, 'manual')
    assert.equal(init.method, 'GET')
    assert.equal(endpoint.href, publicUrl)
    return web.serve()
  })
  const run = (command, input) => commands['change.' + command](ctx, input)
  const stage = (id, extras = {}) => run('stage', {
    id,
    revision: 'new',
    expectedVersion: 'commit-before',
    target: { kind: 'git', providerUrl: 'https://git.example.com/org/repo', resource: 'main:offer.html', publicUrl },
    ...extras,
  })
  const handoff = (id, key, route = via) => run('handoff', { id, key, route })
  const poll = ({ id, operation }, key) => run('reconcile', { id, operation, key })
  const report = ({ id, operation }, key, extras = {}) => run('record_receipt', {
    id,
    key,
    operation,
    status: 'published',
    revision: 'new',
    expectedVersion: 'commit-before',
    version: 'commit-after',
    reference: 'deployment-1',
    reportedActor: 'publisher',
    ...extras,
  })
  return { web, html, run, stage, handoff, poll, report }
}

test('checks the expected state, distinguishes a provider publish, and verifies reversal', async t => {
  const { stage, handoff, report, poll, run, web, html } = fixture(t)
  await stage('git')
  web.serve = () => html('<title>Intervening edit</title>')
  const stale = await handoff('git', 'stale')
  assert.equal(stale.event.state.preflight.result, 'conflict')
  assert.equal(stale.action, undefined)

  web.serve = () => html(oldHtml)
  const sent = await handoff('git', 'apply')
  assert.equal(sent.action.expectedVersion, 'commit-before')
  assert.equal(sent.action.before.html, oldHtml)
  assert.equal(sent.action.after.html, newHtml)
  const duplicate = await handoff('git', 'apply')
  assert.equal(duplicate.replayed, true)
  assert.equal(duplicate.action, undefined)
  await assert.rejects(report(sent, 'wrong', { expectedVersion: 'stale' }), { status: 409 })

  const reported = await report(sent, 'reported')
  assert.equal(reported.event.state.phase, 'provider_reported')
  const staleLive = await poll(sent, 'still-old')
  assert.equal(staleLive.event.state.phase, 'verification_failed')
  assert.equal(staleLive.event.state.live.response.sha256, sha256(oldHtml))
  web.serve = () => html(newHtml)
  const verified = await poll(sent, 'live')
  assert.equal(verified.event.state.phase, 'verified')
  assert.equal(verified.event.state.live.response.sha256, sha256(newHtml))

  const reversed = await run('reverse', { id: sent.id, key: 'undo', route: via })
  assert.equal(reversed.action.expectedVersion, 'commit-after')
  assert.equal(reversed.action.before.html, newHtml)
  assert.equal(reversed.action.after.html, oldHtml)
  await assert.rejects(poll(sent, 'old-operation'), { status: 409 })
  await report(reversed, 'reported-undo', { revision: 'old', expectedVersion: 'commit-after', version: 'commit-reverted' })
  web.serve = () => html(oldHtml)
  assert.equal((await poll(reversed, 'restored')).event.state.phase, 'reversed')
})

test('captures a native draft, supplies a specific prerequisite, and skips a prohibited act', async t => {
  const { stage, handoff, report, poll, web, html } = fixture(t)
  await stage('cms', {
    target: {
      kind: 'wordpress',
      providerUrl: 'https://cms.example.com/wp-admin/post.php?post=24&action=edit',
      resource: 'page:24',
      publicUrl,
    },
    beforeCheck: { kind: 'fragment', html: oldHtml },
    afterCheck: { kind: 'fragment', html: newHtml },
  })
  const sent = await handoff('cms', 'draft-it')
  const draft = await report(sent, 'drafted', { status: 'draft' })
  assert.equal(draft.event.state.phase, 'draft')

  const waiting = await handoff('cms', 'reserved-act', {
    kind: 'restricted', reason: 'Provider reserves the native approval',
    entitledActor: 'site owner', step: 'Approve draft 71', waitingFor: 'Native approval receipt for draft 71',
  })
  assert.equal(waiting.event.state.phase, 'reserved')
  assert.equal(waiting.action, undefined)
  assert.equal(waiting.prerequisite.after.revision, 'new')
  assert.match(waiting.prerequisite.target.providerUrl, /post=24/)
  assert.equal(waiting.prerequisite.route.step, 'Approve draft 71')

  web.serve = () => html('<main>' + newHtml + '</main>')
  assert.equal((await poll(sent, 'waiting')).event.state.phase, 'reserved')
  await report(sent, 'approved', { reportedActor: 'site owner' })
  const verified = await poll(sent, 'verified')
  assert.equal(verified.event.state.phase, 'verified')
  assert.equal(verified.event.state.provider.reportedActor, 'site owner')
  assert.equal(verified.event.state.provider.recordedBy, 'agent')

  await stage('banned')
  const count = web.calls.length
  const skipped = await handoff('banned', 'skip', { kind: 'prohibited', reason: 'Provider forbids the act' })
  assert.equal(skipped.event.state.phase, 'skipped')
  assert.equal(skipped.action, undefined)
  assert.equal(skipped.prerequisite, undefined)
  assert.equal(web.calls.length, count)
})

test('blocks non-public readback and checks redirects without following them', async t => {
  const { stage, handoff, report, poll, web } = fixture(t)
  await assert.rejects(stage('internal', {
    target: { kind: 'external', providerUrl: origin, resource: 'offer', publicUrl: 'https://127.1/offer' },
  }), { status: 400 })
  await assert.rejects(stage('unscoped', {
    target: { kind: 'external', providerUrl: origin, resource: 'offer', publicUrl: 'https://other.example.com/offer' },
  }), { status: 403 })
  await stage('redirect', { afterCheck: { kind: 'redirect', status: 301, location: origin + '/new-offer' } })
  web.ipv6 = [{ type: 28, data: 'fd00::1' }]
  const blocked = await handoff('redirect', 'bad-dns')
  assert.equal(blocked.event.state.preflight.evidence.reason, 'dns')
  assert.equal(web.calls.length, 0)

  // An ordinary address below 2001:, where many web servers are, is public.
  web.ipv6 = [{ type: 28, data: '2001:41d0:301::20' }]
  const sent = await handoff('redirect', 'apply')
  await report(sent, 'published')
  web.serve = () => new Response(null, { status: 301, headers: { location: 'https://other.example.com/private?token=x' } })
  const badRedirect = await poll(sent, 'wrong-route')
  assert.equal(badRedirect.event.state.phase, 'verification_failed')
  assert.equal(badRedirect.event.state.live.response.location, null)
  web.serve = () => new Response(null, { status: 301, headers: { location: '/new-offer' } })
  const matched = await poll(sent, 'right-route')
  assert.equal(matched.event.state.phase, 'verified')
  assert.equal(matched.event.state.live.response.location, origin + '/new-offer')
  assert.deepEqual(web.calls, [publicUrl, publicUrl, publicUrl])
})

test('keeps uncertain changes reserved and reverses from the observed failed release', async t => {
  const { stage, handoff, report, poll, run, web, html } = fixture(t)
  await stage('a')
  await stage('b')
  const attempts = await Promise.allSettled([handoff('a', 'apply'), handoff('b', 'apply')])
  const sent = attempts.find(entry => entry.status === 'fulfilled').value
  const blocked = attempts.find(entry => entry.status === 'rejected')
  assert.equal(blocked.reason.status, 409)
  await report(sent, 'timeout', { status: 'uncertain' })
  assert.equal((await poll(sent, 'check-uncertainty')).event.state.phase, 'uncertain')
  await assert.rejects(handoff(sent.id, 'no-blind-retry'), { status: 409 })

  await report(sent, 'published')
  web.serve = () => html('<title>Unexpected deploy output</title>')
  assert.equal((await poll(sent, 'bad-live')).event.state.phase, 'verification_failed')
  const reverse = await run('reverse', { id: sent.id, key: 'undo', route: via })
  assert.equal(reverse.action.publicBefore.sha256, sha256('<title>Unexpected deploy output</title>'))
  assert.equal(reverse.action.expectedVersion, 'commit-after')
  assert.equal(reverse.action.after.html, oldHtml)
})

test('releases a confirmed provider conflict only after reconciling the public state', async t => {
  const { stage, handoff, report, poll } = fixture(t)
  await stage('initial')
  const sent = await handoff('initial', 'apply')
  await report(sent, 'conflict', { status: 'conflict', version: 'intervening-commit' })

  await stage('updated', { expectedVersion: 'intervening-commit' })
  await assert.rejects(handoff('updated', 'busy'), { status: 409 })
  const conflict = await poll(sent, 'current')
  assert.equal(conflict.event.state.phase, 'conflict')
  assert.equal(conflict.event.state.active, false)
  const retry = await handoff('updated', 'apply')
  assert.equal(retry.action.expectedVersion, 'intervening-commit')
})
