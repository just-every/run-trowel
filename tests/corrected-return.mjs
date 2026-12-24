// Run after build. TROWEL_V042_DIST is the untouched build from a58534c1fc821914a7dc4d5879987544c327070c.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { checks } from './hosted-worker.mjs'
import { fixture } from './reply-fixture.mjs'

const at = name => name + '@example.invalid'

test('requests, corrections, stops and a waiting answer go from v0.1.42 to this version, back and forward again', async t => {
  const old = process.env.TROWEL_V042_DIST
  assert.ok(old)
  const dir = await mkdtemp('.corrected-return-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  await cp('dist/server/assets', dir + '/server/assets', { recursive: true })
  await cp(old, dir, { recursive: true })
  const site = await fixture(t, dir + '/server/wrangler.json')
  const { adopt, call, cookie, database, messages, origin, page, post, qualified, rebind, request, send } = site
  const swap = async build => {
    await cp(build, dir, { recursive: true })
    await rebind([])
    assert.equal((await request(origin + '/health')).status, 200)
  }
  const rows = async (sql, ...args) => (await (await database()).prepare(sql).bind(...args).all()).results
  const open = async () => (await (await request(page.url)).text()).match(/name="request" value="([^"]+)"/)[1]
  const write = async (key, name, fields) => {
    const body = new URLSearchParams({ release: page.id, request: key, email: at(name), consent: 'on', ...fields })
    return (await request(origin + '/lead/' + page.revision, { method: 'POST', headers: { origin }, body })).status
  }
  const id = async name => (await rows('SELECT id FROM lead_receipts WHERE email=?', at(name)))[0]?.id
  const erase = async name => assert.equal(await checks(site).change('erase', { id: await id(name), releaseId: page.id }), 303)
  /** What the contacts file says: the address, Marketing and Do not contact. */
  const contacts = async () => Object.fromEntries((await (await request(origin + '/app/contacts.csv', { headers: { cookie } })).text()).split('\r\n').slice(1, -1)
    .map(line => line.split(',')).map(cells => [cells[0].split('@')[0], cells.slice(5, 7).join(' ').trim()]))
  const marks = async () => Object.fromEntries((await rows('SELECT email,sent_as FROM lead_receipts WHERE email IS NOT NULL')).map(row => [row.email.split('@')[0], !!row.sent_as]))
  const visit = async () => (await (await request(page.url)).text()).replace(/(name="request" value=")[^"]+/, '$1')
  const every = { rules: [{ id: 'all', class: '*', do: 'approval', approver: ['person:owner'], wait: 'P30D' }] }

  // On v0.1.42: a request, one that was corrected, one that was erased, a stop, and an answer that waits.
  const plain = await open(), slipped = await open(), erased = await open(), early = await open()
  assert.equal(await write(plain, 'plain', { marketing: 'on' }), 200)
  assert.deepEqual([await write(slipped, 'slpi'), await write(slipped, 'slip')], [200, 200])
  assert.equal(await write(erased, 'wrong'), 200)
  await erase('wrong')
  // That version thanks for the corrected address and keeps nothing.
  assert.equal(await write(erased, 'right'), 200)
  assert.equal(await id('right'), undefined)
  assert.equal(await write(early, 'earyl'), 200)
  await call('stops.take', { stops: [{ email: at('early'), at: new Date().toISOString(), said_to: 'A call' }] }, undefined, { scope: 'stops:write' })
  const waiting = await qualified(at('waiting'))
  await adopt({ ...autonomousPolicy(), ...every })
  const reply = await send(waiting.args, 'approval_required')
  await adopt(autonomousPolicy())
  const published = await visit(), held = await contacts()

  await swap('dist')
  assert.deepEqual([await visit(), await contacts()], [published, held])
  const { approval } = await (await request(origin + '/agents/api/approvals/' + reply, { headers: { cookie } })).json()
  const decided = await (await post('/agents/api/approvals/' + reply + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 }, { cookie })).json()
  assert.equal((decided.approval ?? decided).state, 'executed')
  assert.deepEqual(messages.map(mail => mail.body.to), [[at('waiting')]])
  // A form from before: what v0.1.42 kept is found again, and where it erased the request nobody is thanked for nothing.
  assert.deepEqual([await write(slipped, 'slpi'), await write(slipped, 'slip')], [200, 200])
  assert.deepEqual([await write(erased, 'right'), await id('right')], [409, undefined])
  assert.equal(await write(await open(), 'right'), 200)
  // The box of a form that was open before the stop is no yes after it.
  assert.equal(await write(early, 'early', { marketing: 'on' }), 200)
  // A form of this version: the corrected address arrives after the first one was erased.
  const later = await open()
  assert.equal(await write(later, 'latre', { marketing: 'on' }), 200)
  await erase('latre')
  assert.equal(await write(later, 'later'), 200)
  const after = { plain: 'yes', slpi: 'no', slip: 'no', earyl: 'no', waiting: 'no', right: 'no', early: 'no yes', later: 'no' }
  assert.deepEqual(await contacts(), after)
  const marked = { plain: false, slpi: false, slip: false, earyl: false, waiting: false, right: true, early: true, later: true }
  assert.deepEqual(await marks(), marked)

  // Back on v0.1.42 with the column kept: every request, stop and page is there. Only the old rule for that yes is back.
  await swap(old)
  assert.equal(await visit(), published)
  assert.deepEqual(await contacts(), { ...after, early: 'yes yes' })
  const between = await open()
  assert.equal(await write(between, 'betwene'), 200)
  assert.equal(await write(later, 'latre'), 200)
  assert.equal(await id('latre'), undefined)

  await swap('dist')
  assert.equal(await visit(), published)
  assert.equal(await write(between, 'between'), 200)
  assert.deepEqual([await write(later, 'latre'), await write(later, 'later')], [200, 200])
  assert.deepEqual(await contacts(), { ...after, betwene: 'no', between: 'no' })
  assert.deepEqual(await marks(), { ...marked, betwene: false, between: true })
  assert.equal(messages.length, 1)
})
