import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { accept, commands, formNotice } from '../src/trowel/leads/index.ts'

const migration = readFileSync(new URL('../migrations/core/0025_leads.sql', import.meta.url), 'utf8')
const release = { id: 'release-1' }
const notice = 'We process your address to respond to this request. Marketing is optional.'
const email = 'Visitor@example.invalid'

function setup(t) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  sqlite.exec(migration)

  // Adapt the D1 calls to real SQLite, including transactional batches.
  const prepare = source => ({
    bind(...values) {
      const statement = sqlite.prepare(source)
      return {
        first: async column => {
          const row = statement.get(...values)
          return column ? row?.[column] ?? null : row ?? null
        },
        all: async () => ({ results: statement.all(...values) }),
        run: async () => statement.run(...values),
        rows: () => ({ results: statement.all(...values) })
      }
    }
  })
  const db = {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map(statement => statement.rows())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    }
  }
  const ctx = { db, origin: 'https://trowel.example', now: '2026-01-01T00:00:00.000Z', actor: 'operator' }
  const approve = (id, endpoint, releaseId = release.id) => sqlite.prepare(
    'INSERT INTO lead_destinations (release_id, id, endpoint, retention_days) VALUES (?, ?, ?, 30)'
  ).run(releaseId, id, endpoint)
  const call = (command, input = {}) => commands['lead.' + command](ctx, { releaseId: release.id, ...input })
  approve('crm', 'https://crm.example.com/receipt')
  return { sqlite, ctx, approve, call }
}

function form(marketing = false) {
  const data = new FormData()
  data.set('email', email)
  data.set('consent', 'on')
  if (marketing) data.set('marketing', 'on')
  return data
}

test('validates native consent and scopes configuration to approved receivers', async t => {
  const { ctx, approve, call } = setup(t)
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Capture made a network request'))
  await assert.rejects(accept(ctx, release, form()), { status: 409 })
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
    await assert.rejects(accept(ctx, release, invalid), { status: 400 })
  }

  const { id } = await accept(ctx, release, form())
  const receipt = await call('delivery_status', { id })
  assert.equal(receipt.status, 'captured')
  assert.equal(receipt.email, undefined)
  await assert.rejects(call('delivery_status', { releaseId: 'other-release', id }), { status: 404 })
  assert.equal((await call('delivery_status')).counts.captured, 1)
  assert.equal(network.mock.callCount(), 0)
})

test('rejected delivery is recoverable and replay retains one idempotency key', async t => {
  const { sqlite, ctx, call } = setup(t)
  await call('configure', { destinationId: 'crm', notice })
  const { id } = await accept(ctx, release, form())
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

test('an uncertain send recovers with the same receiver operation', async t => {
  const { ctx, call } = setup(t)
  await call('configure', { destinationId: 'crm', notice })
  const { id } = await accept(ctx, release, form())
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
  assert.equal((await call('redeliver', { id, key: 'recover' })).status, 'delivered')
  assert.deepEqual([...accepted], [uncertain.deliveryId])
  assert.equal(network.mock.callCount(), 2)
})
