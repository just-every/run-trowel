// TROWEL_V041_DIST is the untouched build from ba118ef0d17258e98a5eac09bc4f6f9f2f2495ca.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { step } from './hosted-worker.mjs'
import { ownAgents } from './own-agents.mjs'
import { screenshot, web } from './pictures.mjs'
import { fixture } from './reply-fixture.mjs'

const at = name => name + '@example.invalid'
const said = '2026-03-01T10:00:00.000Z'
const every = { rules: [{ id: 'all', class: '*', do: 'approval', approver: ['person:owner'], wait: 'P30D' }] }

test('requests, answers, stops, keys and pages go from v0.1.41 to this version, back and forward again', async t => {
  const old = process.env.TROWEL_V041_DIST
  assert.ok(old)
  const dir = await mkdtemp('.requests-return-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  await cp('dist/server/assets', dir + '/server/assets', { recursive: true })
  await cp(old, dir, { recursive: true })
  const site = await fixture(t, dir + '/server/wrangler.json')
  const { adopt, call, capture, cookie, database, messages, edge, origin, page, plan, post, qualified, rebind, request, scheduled, send, status, target, view } = site
  const own = ownAgents(site)
  const swap = async build => {
    await cp(build, dir, { recursive: true })
    await rebind([])
    assert.equal((await request(origin + '/health')).status, 200)
  }
  const rows = async (sql, ...args) => (await (await database()).prepare(sql).bind(...args).all()).results
  const sent = () => messages.map(mail => mail.body.to[0].split('@')[0])
  const subjects = () => edge.notices.map(mail => mail.subject)
  const until = async ready => {
    for (let i = 0; i < 100 && !await ready(); i++) await new Promise(resolve => setTimeout(resolve, 50))
    assert.ok(await ready())
  }
  const decide = async id => {
    const path = '/agents/api/approvals/' + id
    const { approval: { revision, summary_sha256 } } = await (await request(origin + path, { headers: { cookie } })).json()
    const data = await (await post(path + '/approve', { revision, summary_sha256 }, { cookie })).json()
    return data.approval ?? data
  }
  const take = (name, rest) => call('stops.take', { stops: [{ email: at(name), at: said, said_to: 'A call' }] }, rest, { scope: 'stops:write' })
  /** What the owner does on the Answer screen: write, read the whole mail, send it. */
  const answer = async (item, text = 'Yes, we do that.') => {
    const form = fields => request(origin + '/app/answer', { method: 'POST', redirect: 'manual', headers: { origin, cookie }, body: new URLSearchParams(fields) })
    const shown = await form({ releaseId: item.releaseId, id: item.id, text, step: 'read' }), html = await shown.text()
    const hidden = Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map(m => [m[1], m[2]]))
    if (!hidden.key) return { status: shown.status, html }
    const done = await form({ ...hidden, text, step: 'send' })
    return { status: done.status, html: await done.text() }
  }
  const visit = async () => (await (await request(page.url)).text()).replace(/(name="request" value=")[^"]+/, '$1')
  const keys = async () => (await (await request(origin + '/agents/api/keys', { headers: { cookie } })).json()).keys.map(({ name, scopes, state }) => ({ name, scopes, state }))

  // On v0.1.41: two requests nobody answered, an answer that waits, a stop, a call that waits and an agent's key.
  const early = await capture(at('early'), false), stopped = await capture(at('stopped'), false), later = await capture(at('later'), false)
  const waiting = await qualified(at('waiting'))
  await take('stopped')
  const [{ id: observationId }] = await rows('SELECT id FROM tw_observations')
  const plain = { ...step('change.propose'), observationId, previous: null }
  const { revision: ready } = await call('change.propose', { ...plain, slug: 'ready' })
  await adopt({ ...autonomousPolicy(), ...every })
  const reply = await send(waiting.args, 'approval_required')
  const change = await call('change.propose', { ...plain, slug: 'change' }, 'approval_required')
  const publishing = await call('release.publish', { revisionId: ready.id, expected: null, operation: ready.id }, 'approval_required')
  await adopt(autonomousPolicy())
  const work = await own.make('Old work', 'work'), worker = own.connect(work.key.token), oldKeys = await keys()
  const before = await visit()
  assert.deepEqual([sent(), subjects()], [[], []])

  await swap('dist')
  assert.equal(await visit(), before, 'a published page keeps its bytes')
  await scheduled()
  await scheduled()
  assert.deepEqual(subjects(), [], 'nobody is told about requests from before the update')
  // The owner answers an old request. The stop from before holds the other.
  assert.equal((await answer(early)).status, 303)
  assert.match((await answer(stopped)).html, /told the company \(A call\) to stop/)
  for (const waits of [reply, change, publishing]) assert.equal((await decide(waits)).state, 'executed')
  assert.equal((await request(origin + '/p/ready')).status, 200)
  assert.deepEqual(sent(), ['early', 'waiting'])
  // An old key keeps what it had. The new tools need a new one.
  assert.deepEqual(await keys(), oldKeys)
  assert.equal((await worker.call('stops.read')).status, 200)
  assert.equal((await worker.call('site.list')).code, 'insufficient_scope')
  const fresh = await own.make('New work', 'work'), newWorker = own.connect(fresh.key.token)
  assert.deepEqual((await newWorker.call('site.list')).result.checks, [])
  // A new request is told at once, the next one waits for the ten minutes.
  await capture(at('first'), false)
  await until(() => subjects().length === 1)
  const second = await capture(at('second'), false)
  await scheduled()
  assert.equal(subjects().length, 1)
  assert.equal((await rows("SELECT 1 FROM lead_notices WHERE state='waiting'")).length, 1)
  // A page with the company's look, and calls that wait for the owner.
  await call('page.set_look', { version: 0, colour: '#14284F', photos: [{ data: web, alt: 'Rolls in a basket', standard: true }, { data: screenshot, alt: 'The price list', standard: false }] })
  const { photos: [photo, list] } = await call('page.look', {})
  const { revision } = await call('change.propose', { ...step('change.propose'), observationId, previous: null, slug: 'with-a-look', ownHeading: 'Welcome', photos: [photo.id] })
  const dressed = await call('release.publish', { revisionId: revision.id, expected: null, operation: revision.id })
  assert.equal((await call('release.verify', { releaseId: dressed.id })).outcome, 'verified')
  assert.match(await (await request(dressed.url)).text(), /<h1>Welcome<\/h1>/)
  // A version that is only saved here goes live on the older Worker. Until then nobody sees its picture.
  const { revision: saved } = await call('change.propose', { ...step('change.propose'), observationId, previous: null, slug: 'saved-first', photos: [list.id] })
  const listed = () => request(origin + '/picture/' + list.id)
  assert.equal((await listed()).status, 404)
  const newer = await qualified(at('newer'))
  await adopt({ ...autonomousPolicy(), ...every })
  const newerReply = await send(newer.args, 'approval_required')
  const lookWaits = await call('page.set_look', { version: 1, colour: '#7A1F3D' }, 'approval_required')
  await adopt(autonomousPolicy())
  const newKeys = await keys(), told = subjects().length

  await swap(old)
  assert.equal(await visit(), before)
  // A page with a look keeps its colour and heading. Its pictures do not open, and a new version made there has none of it.
  const kept = await request(dressed.url), html = await kept.text()
  assert.equal(kept.status, 200)
  assert.ok(html.includes('#14284F') && html.includes('<h1>Welcome</h1>') && html.includes('/picture/' + photo.id))
  assert.notEqual((await request(origin + '/picture/' + photo.id)).headers.get('content-type'), 'image/webp')
  const { revision: undressed } = await call('change.propose', { ...step('change.propose'), observationId, previous: revision.id, slug: 'with-a-look' })
  assert.deepEqual([undressed.look, undressed.ownHeading], [undefined, undefined])
  await call('release.publish', { revisionId: saved.id, expected: null, operation: saved.id })
  // Runs every five minutes, as the newer version left the trigger, do nothing twice.
  for (let run = 0; run < 4; run++) await scheduled(Date.now() + run * 300_000)
  assert.equal(subjects().length, told)
  // The person the owner answered gets no second answer from an agent, and the stop holds.
  const again = await target(early)
  assert.equal((await status(again)).eligibility, 'already_attempted')
  const held = await plan(stopped)
  assert.equal((await status(held.selection)).eligibility, 'suppressed')
  await send(held.args, 'revision_conflict')
  assert.equal((await decide(newerReply)).state, 'executed')
  assert.equal((await decide(lookWaits)).state, 'refused')
  assert.deepEqual(sent(), ['early', 'waiting', 'newer'])
  assert.deepEqual(await keys(), newKeys)
  assert.equal((await newWorker.call('stops.read')).status, 200)
  assert.equal((await newWorker.call('site.list')).code, 'tool_not_found')
  assert.ok((await view('/app/requests')).includes(at('second')))
  const between = await capture(at('between'), false)
  await take('later')

  await swap('dist')
  for (const picture of [photo, list]) assert.equal((await request(origin + '/picture/' + picture.id)).status, 200)
  assert.deepEqual(await keys(), newKeys)
  assert.match((await answer(later)).html, /told the company \(A call\) to stop/)
  assert.match((await answer(early)).html, /One request gets one answer from here/)
  assert.equal((await answer(second)).status, 303)
  assert.equal((await answer(between)).status, 303)
  assert.deepEqual(sent(), ['early', 'waiting', 'newer', 'second', 'between'])
  // Everything that waited is answered by now, so nothing more is told. What came on v0.1.41 is not told either.
  await (await database()).prepare('UPDATE lead_notice_people SET next_at=0').run()
  await scheduled()
  await scheduled()
  assert.equal(subjects().length, told)
  await capture(at('last'), false)
  await until(() => subjects().length === told + 1)
})
