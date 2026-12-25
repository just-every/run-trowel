// TROWEL_V044_DIST is the untouched build from 9366b2861a7f164000df3f6d07ed8cd602b4f364.
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { assessment, checks } from './hosted-worker.mjs'
import { asked } from './one-decision-fixture.mjs'
import { intake } from './reply-fixture.mjs'

const today = () => new Date().toISOString().slice(0, 10)

test('open, answered and waiting requests go from v0.1.44 to this version, back and forward again, and one dealt with elsewhere stays unanswered', async t => {
  const old = process.env.TROWEL_V044_DIST
  assert.ok(old)
  const dir = await mkdtemp('.elsewhere-return-')
  t.after(() => rm(dir, { recursive: true, force: true }))
  await cp('dist/server/assets', dir + '/server/assets', { recursive: true })
  await cp(old, dir, { recursive: true })
  const site = await asked(t, undefined, dir + '/server/wrangler.json')
  const { args, call, cookie, database, decide, live, messages, open, origin, propose, rebind, request, view, write } = site
  const { change } = checks(site), { fields, save, path } = assessment(site)
  const swap = async build => {
    await cp(build, dir, { recursive: true })
    await rebind([])
    assert.equal((await request(origin + '/health')).status, 200)
  }
  const rows = async sql => (await (await database()).prepare(sql).all()).results
  const inputs = html => Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map(m => [m[1], m[2]]))
  const mark = async (item, how) => change('elsewhere', { ...inputs((await view(path(item))).match(/<form action="\/app\/leads\/elsewhere"[^>]*>([\s\S]*?)<\/form>/)[1]),
    who: (await rows("SELECT id FROM oa_operators WHERE role='owner'"))[0].id, how, day: today() })
  /** What the owner does on the Answer screen: write, read the whole mail, send it. */
  const byHand = async item => {
    const post = async form => {
      const response = await request(origin + '/app/answer', { method: 'POST', redirect: 'manual', headers: { origin, cookie }, body: new URLSearchParams(form) })
      return { status: response.status, html: await response.text() }
    }
    const shown = await post({ releaseId: item.releaseId, id: item.id, text: 'By hand.', step: 'read' }), hidden = inputs(shown.html)
    return hidden.key ? post({ ...hidden, text: 'By hand.', step: 'send' }) : shown
  }
  const months = async () => (await call('lead.requests', { view: 'months' })).items.map(({ month: _month, ...counts }) => counts)
  const sent = () => messages.map(mail => mail.body.to[0].split('@')[0])

  // On v0.1.44: one answered, one ruled out, three open, and one answer that waits for the owner.
  const answered = await write('answered@example.invalid'), out = await write('out@example.invalid')
  const early = await write('early@example.invalid'), called = await write('called@example.invalid'), waiting = await write('waiting@example.invalid')
  assert.equal((await byHand(answered)).status, 303)
  assert.equal(await save(await fields(out), 'ruled_out'), 303)
  const yes = await propose(await args(waiting), 'approval_required')
  assert.deepEqual(sent(), ['answered'])

  await swap('dist')
  // The store of this fixture has every migration from its first day, so it counted while v0.1.44 served.
  assert.match(await view('/app/requests'), /3 of these are open\./)
  assert.deepEqual(await months(), [{ asked: 5, answered: 1, dealtElsewhere: 0, ruledOut: 1, uncertain: 0, open: 3 }])
  assert.match(await view(path(answered)), /Answered from here\./)
  // The answer that waited goes out once on the owner's yes, and an earlier request can be recorded like any other.
  const done = await decide(yes)
  assert.equal(done.approval.state, 'executed', JSON.stringify(done))
  assert.equal(await mark(called, 'telephone'), 303)
  const fresh = await write('fresh@example.invalid'), later = await write('later@example.invalid')
  assert.equal(await mark(fresh, 'mail'), 303)
  assert.deepEqual(await months(), [{ asked: 7, answered: 2, dealtElsewhere: 2, ruledOut: 1, uncertain: 0, open: 2 }])
  const kept = await rows('SELECT * FROM lead_elsewhere')

  await swap(old)
  // The older version does not show the record, but neither an owner nor an agent gets an answer past it.
  assert.doesNotMatch(await view(path(called)), /Dealt with elsewhere/)
  for (const item of [called, fresh]) assert.equal((await byHand(item)).status, 409)
  const past = await propose(await args(called), 'approval_required')
  await open(past)
  assert.notEqual((await decide(past)).approval?.state, 'executed')
  assert.deepEqual(sent(), ['answered', 'waiting'])
  // Everything else goes on there, and the numbers follow it.
  assert.equal((await byHand(later)).status, 303)
  const between = await write('between@example.invalid')
  assert.equal(await save(await fields(between), 'ruled_out'), 303)
  assert.equal(await change('erase', { releaseId: later.releaseId, id: later.id }), 303)
  assert.deepEqual(await rows('SELECT * FROM lead_elsewhere'), kept)

  await swap('dist')
  assert.deepEqual(await months(), [{ asked: 8, answered: 3, dealtElsewhere: 2, ruledOut: 2, uncertain: 0, open: 1 }])
  assert.match(await view(path(called)), /<b>Dealt with elsewhere\. [^<]+ telephoned on/)
  assert.match((await byHand(called)).html, /Dealt with elsewhere\. [^<]+ No answer goes out from here\./)
  assert.match(await propose(await args(called), 'revision_conflict'), /dealt with this request elsewhere/)
  assert.equal((await byHand(early)).status, 303)
  assert.deepEqual(sent(), ['answered', 'waiting', 'later', 'early'])
  const { items } = await call('lead.requests', { releaseId: live.id }, undefined, intake)
  assert.deepEqual(items.filter(item => item.dealtElsewhere).map(item => item.id).sort(), [called.id, fresh.id].sort())
})
