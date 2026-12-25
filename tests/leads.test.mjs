import assert from 'node:assert/strict'
import test from 'node:test'
import { commands, formNotice } from '../src/trowel/leads/index.ts'
import { accept } from '../src/trowel/leads/public-capture.ts'
import { proposedText } from '../src/trowel/leads/reply/by-owner.ts'
import { storageProblem } from '../src/trowel/readiness.ts'
import { store } from './store.mjs'

const release = { id: crypto.randomUUID() }
const notice = 'We process your address to respond to this request. Marketing is optional.'
const email = 'Visitor@example.invalid'

function setup(t) {
  const db = store(), sqlite = db.sql
  t.after(()=>db.close())
  sqlite.prepare("INSERT INTO tw_releases(id,slug,body,operation,action) VALUES (?,'offer','{}','publish','publish')").run(release.id)
  sqlite.prepare("INSERT INTO tw_routes VALUES ('offer',?)").run(release.id)
  const ctx = { db, origin: 'https://trowel.example', now: '2026-01-01T00:00:00.000Z', actor: 'operator' }
  const approve = (id, endpoint, releaseId = release.id) => sqlite.prepare(
    'INSERT INTO lead_destinations (release_id, id, endpoint, retention_days) VALUES (?, ?, ?, 30)'
  ).run(releaseId, id, endpoint)
  const call = (command, input = {}) => commands['lead.' + command](ctx, { releaseId: release.id, ...input })
  approve('crm', 'https://crm.example.com/receipt')
  return { sqlite, ctx, approve, call }
}

function form(marketing = false) {
  const data = new URLSearchParams({release:release.id,request:crypto.randomUUID()})
  data.set('email', email)
  data.set('consent', 'on')
  if (marketing) data.set('marketing', 'on')
  return data
}

test('validates native consent and scopes configuration to approved receivers', async t => {
  const { ctx, approve, call } = setup(t)
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Capture made a network request'))
  await assert.rejects(accept(ctx, release, form(), true), { status: 409 })
  await assert.rejects(call('configure', { destinationId: 'other', notice }), { status: 409 })
  await assert.rejects(call('configure', { releaseId: 'other-release', destinationId: 'crm', notice }), { status: 409 })
  approve('private', 'https://127.0.0.1/receipt')
  await assert.rejects(call('configure', { destinationId: 'private', notice }), { status: 409 })
  await call('configure', { destinationId: 'crm', notice })
  await assert.rejects(call('configure', { destinationId: 'crm', notice: 'Changed notice' }), { status: 409 })
  assert.equal(await formNotice(ctx, release), notice)

  const missing = form()
  missing.delete('consent')
  const duplicated = form()
  duplicated.append('email', email)
  const malformed = form()
  malformed.set('email', 'broken address')
  const ambiguous = form(true)
  ambiguous.append('marketing', 'off')
  for (const invalid of [missing, duplicated, malformed, ambiguous]) {
    await assert.rejects(accept(ctx, release, invalid, true), { status: 400 })
  }

  const { id } = await accept(ctx, release, form(), true)
  const receipt = await call('delivery_status', { id })
  assert.equal(receipt.status, 'captured')
  assert.equal(receipt.email, undefined)
  await assert.rejects(call('delivery_status', { releaseId: 'other-release', id }), { status: 404 })
  assert.equal((await call('delivery_status')).counts.captured, 1)
  assert.equal(network.mock.callCount(), 0)
})

test('the words of a waiting answer start the owner’s own only where they may read it, and while it waits', async t => {
  const { sqlite, ctx } = setup(t)
  const wait = (expires, state = 'pending') => {
    const id = crypto.randomUUID(), saved = { tool: 'trowel.lead.propose_reply', summary: { target: { id: 'reply-' + id } }, args: { text: 'Yes, we do.' }, expires_at: expires }
    sqlite.prepare('INSERT INTO agent_door_approvals(id,state,saved) VALUES(?,?,?)').run(id, state, JSON.stringify(saved))
    return 'reply-' + id
  }
  const as = reads => ({ ...ctx, decides: async () => ({ reads, decides: false, who: 'an editor of the company' }) })
  const waiting = wait('2999-01-01T00:00:00.000Z')
  assert.equal(await proposedText(as(true), waiting), 'Yes, we do.')
  assert.equal(await proposedText(as(false), waiting), '')
  assert.equal(await proposedText(as(true), wait('2020-01-01T00:00:00.000Z')), '')
  assert.equal(await proposedText(as(true), wait('2999-01-01T00:00:00.000Z', 'rejected')), '')
})

test('rejected delivery is recoverable and replay retains one idempotency key', async t => {
  const { sqlite, ctx, call } = setup(t)
  await call('configure', { destinationId: 'crm', notice })
  const { id } = await accept(ctx, release, form(), true)
  const keys = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.href, 'https://crm.example.com/receipt')
    assert.equal(init.redirect, 'manual')
    keys.push(init.headers['Idempotency-Key'])
    assert.deepEqual(JSON.parse(init.body), { email, marketing: false, synthetic: false })
    return keys.length === 1 ? new Response('receiver debug ' + email, { status: 422 }) : new Response(null, { status: 204 })
  })

  const rejected = await call('redeliver', { id, key: 'first' })
  assert.equal(rejected.status, 'rejected')
  assert.equal(rejected.httpStatus, 422)
  assert.doesNotMatch(JSON.stringify(rejected), /@|https:|receiver debug/)
  assert.equal((await call('redeliver', { id, key: 'first' })).status, 'rejected')

  const delivered = await call('redeliver', { id, key: 'recovery' })
  assert.equal(delivered.status, 'delivered')
  await call('redeliver', { id, key: 'recovery' })
  await call('redeliver', { id, key: 'after-success' })
  assert.ok(delivered.deliveryId)
  assert.deepEqual(keys, [delivered.deliveryId, delivered.deliveryId])
  assert.deepEqual((await call('delivery_status')).counts, {
    captured: 0, sending: 0, delivered: 1, rejected: 0, uncertain: 0, erased: 0
  })

  assert.equal((await call('erase', { id })).status, 'erased')
  assert.equal((await call('redeliver', { id, key: 'after-erasure' })).status, 'erased')
  assert.equal((await call('erase', { id })).deliveryId, null)
  assert.equal((await call('delivery_status')).counts.erased, 1)
  const stored = sqlite.prepare('SELECT email, marketing, destination_id FROM lead_receipts WHERE id = ?').get(id)
  assert.deepEqual({ ...stored }, { email: null, marketing: null, destination_id: null })
  assert.deepEqual(sqlite.prepare('SELECT lead_id, event_key FROM lead_attempts').all().map(row => Object.values(row)), [
    [null, null], [null, null]
  ])
  assert.equal(keys.length, 2)
})

test('serializes delivery, excludes synthetic tests and rejects erasure during a send', async t => {
  const { call } = setup(t)
  await call('configure', { destinationId: 'crm', notice })
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const network = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    started.resolve(JSON.parse(init.body))
    await finish.promise
    return new Response(null, { status: 204 })
  })
  const request = call('test', { key: 'test-event' })
  try {
    assert.deepEqual(await Promise.race([started.promise, request]), {
      email: 'lead-test@example.invalid', marketing: false, synthetic: true
    })
    const inFlight = await call('test', { key: 'test-event' })
    assert.equal(inFlight.status, 'sending')
    assert.equal((await call('redeliver', { id: inFlight.id, key: 'another-event' })).status, 'sending')
    await assert.rejects(call('erase', { id: inFlight.id }), { status: 409 })
  } finally {
    finish.resolve()
  }
  assert.equal((await request).status, 'delivered')
  assert.equal((await call('test', { key: 'test-event' })).status, 'delivered')
  assert.equal(network.mock.callCount(), 1)
  assert.equal((await call('delivery_status')).counts.delivered, 0)
})

test('never follows a redirect or changes a captured receipt’s destination', async t => {
  const { sqlite, ctx, approve, call } = setup(t)
  await call('configure', { destinationId: 'crm', notice })
  const { id } = await accept(ctx, release, form(true))
  approve('replacement', 'https://other.example.com/receipt')
  await call('configure', { destinationId: 'replacement', notice })
  const network = t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(url.href, 'https://crm.example.com/receipt')
    assert.equal(init.redirect, 'manual')
    assert.equal(JSON.parse(init.body).marketing, true)
    return new Response(null, { status: 302, headers: { Location: 'https://127.0.0.1/' } })
  })
  assert.equal((await call('redeliver', { id, key: 'redirect' })).status, 'rejected')
  sqlite.prepare('UPDATE lead_destinations SET enabled = 0 WHERE id = ?').run('crm')
  assert.equal((await call('redeliver', { id, key: 'disabled' })).destinationEnabled, 0)
  assert.equal(network.mock.callCount(), 1)
})

test('an uncertain send blocks redelivery even with a fresh operation', async t => {
  const { ctx, call } = setup(t)
  await call('configure', { destinationId: 'crm', notice })
  const { id } = await accept(ctx, release, form(), true)
  const accepted = new Set()
  const network = t.mock.method(globalThis, 'fetch', (_url, init) => {
    const key = init.headers['Idempotency-Key']
    const alreadyAccepted = accepted.has(key)
    accepted.add(key)
    if (!alreadyAccepted) throw new Error('Response lost after acceptance')
    return new Response(null, { status: 204 })
  })

  await assert.rejects(call('redeliver', { releaseId: 'other-release', id, key: 'lost-response' }), { status: 404 })
  await assert.rejects(call('erase', { releaseId: 'other-release', id }), { status: 404 })
  assert.equal(network.mock.callCount(), 0)
  const uncertain = await call('redeliver', { id, key: 'lost-response' })
  assert.equal(uncertain.status, 'uncertain')
  assert.equal(uncertain.failure, 'network')
  assert.equal((await call('redeliver', { id, key: 'recover' })).status, 'uncertain')
  assert.equal((await call('delivery_status')).counts.uncertain, 1)
  assert.deepEqual([...accepted], [uncertain.deliveryId])
  assert.equal(network.mock.callCount(), 1)
})

test('an update that stopped half way is named, with what to run', async t => {
  const { sqlite, ctx } = setup(t)
  assert.equal(await storageProblem(ctx.db), undefined)
  sqlite.exec('DROP TABLE lead_stops')
  const problem = await storageProblem(ctx.db)
  assert.equal(problem.reason, 'migrations_missing')
  assert.equal(problem.missing, 'no such table: lead_stops')
  assert.match(problem.next, /rer deploy/)
})
