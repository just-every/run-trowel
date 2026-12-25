// Run after build. A request that somebody dealt with by telephone or from their own mailbox, on the built Worker.
// The mail provider beyond the network is the only simulated part.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { assessment, checks } from './hosted-worker.mjs'
import { yes, manager } from './delegated-qualification.mjs'
import { asked } from './one-decision-fixture.mjs'
import { access, contactPolicy } from './reply-fixture.mjs'

const today = () => new Date().toISOString().slice(0, 10)
const qualifier = { scope: 'trowel:lead:qualify' }, both = { scope: 'trowel:lead:read trowel:lead:qualify' }
const ask = kind => {
  const policy = autonomousPolicy()
  policy.rules.push({ id: 'ask', class: kind, do: 'approval', approver: ['person:owner'], wait: 'PT1H' })
  return policy
}

async function desk(t, policy) {
  const site = await asked(t, policy), { request, origin, cookie, view, call, live } = site, { change } = checks(site)
  const page = item => '/app/leads?release=' + item.releaseId + '&receipt=' + item.id
  const inputs = html => Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map(m => [m[1], m[2]]))
  /** The form on the request's page as the owner sees it now. */
  const form = async item => inputs((await view(page(item))).match(/<form action="\/app\/leads\/elsewhere"[^>]*>([\s\S]*?)<\/form>/)[1])
  const owner = async () => (await (await site.database()).prepare("SELECT id FROM oa_operators WHERE role='owner'").first()).id
  const mark = async (fields, more = {}) => change('elsewhere', { ...fields, who: await owner(), how: 'telephone', day: today(), ...more })
  const write = async fields => {
    const response = await request(origin + '/app/answer', { method: 'POST', redirect: 'manual', headers: { origin, cookie }, body: new URLSearchParams(fields) })
    return { status: response.status, html: await response.text() }
  }
  /** The whole mail as read, ready to send. */
  const read = async (item, text = 'By hand.') => ({ ...inputs((await write({ releaseId: item.releaseId, id: item.id, text, step: 'read' })).html), text, step: 'send' })
  const listed = async item => (await call('lead.requests', { releaseId: live.id }, undefined, both)).items.find(({ id }) => id === item.id)
  const record = async (item, dealt, code, rest) => {
    const { assessmentRef, elsewhereState } = await listed(item)
    return call('lead.record_elsewhere', { releaseId: item.releaseId, assessmentRef, state: elsewhereState, dealt, ...rest }, code, qualifier)
  }
  return { ...site, asks: site.write, change, page, form, mark, write, read, listed, record }
}

test('an owner records a call, corrects it and takes it back, and nobody answers that person meanwhile', async t => {
  const site = await desk(t, ask('external'))
  const { asks, write: send, view, page, form, mark, read, listed, status, args, propose, open, decide, messages, call, edge } = site
  const item = await asks('ana@example.invalid')
  const waiting = await propose(await args(item), 'approval_required'), mine = await read(item)
  assert.match(await view('/app/requests'), /1 of these is open\./)
  const old = await form(item)
  assert.equal(await mark(old), 303)
  assert.equal(await mark(old, { how: 'mail' }), 409, 'a page from before the record records nothing over it')
  const shown = await view(page(item))
  assert.match(shown, new RegExp(`<b>Dealt with elsewhere\\. [^<]+ telephoned on ${today()}\\.</b>`))
  assert.doesNotMatch(shown, /Answered from here|href="\/app\/answer/)
  assert.match(await view('/app/requests'), /None of these is open\./)

  // The answer the owner had open, the one that waits for a yes and a new one of an agent all stay here.
  const late = await send(mine)
  assert.equal(late.status, 409)
  assert.match(late.html, /Dealt with elsewhere\. [^<]+ telephoned on [\d-]+\. No answer goes out from here\./)
  assert.match(await (await open(waiting)).text(), /Somebody has dealt with this request elsewhere\. A yes sends nothing\./)
  assert.notEqual((await decide(waiting)).approval?.state, 'executed')
  const now = await status(item)
  assert.deepEqual([now.eligibility, now.mayPropose, now.elsewhere.how, now.elsewhere.recordedBy], ['dealt_elsewhere', false, 'telephone', 'owner'])
  assert.match(await propose(await args(item), 'revision_conflict'), /dealt with this request elsewhere/)
  assert.deepEqual((await call('lead.requests', { view: 'notices' })).items, [])
  assert.equal(messages.length, 0)

  assert.equal(await mark(await form(item), { how: 'mail' }), 303)
  assert.match(await view(page(item)), /wrote from their own mailbox on/)
  assert.equal((await listed(item)).dealtElsewhere.how, 'mail')
  const { releaseId, id, state } = await form(item)
  assert.equal(await site.change('elsewhere', { releaseId, id, state }), 303)
  assert.match(await view(page(item)), /<b>Open\./)

  // Taken back, the owner answers as before. Whether that went out is not known, so the page names where to look.
  edge.post = () => new Response(null, { status: 503 })
  assert.equal((await send(await read(item))).status, 303)
  assert.equal(messages.length, 1)
  assert.match(await view(page(item)), /Look in the list of sent mails at <a href="https:\/\/resend\.com\/emails">Resend<\/a> for ana@example\.invalid at the time above/)
  assert.equal(await mark(await form(item)), 303)
  assert.match(await view(page(item)), /telephoned on [\d-]+\. An answer from here may have gone out as well\./)
  const { since, items: [month] } = await call('lead.requests', { view: 'months' })
  assert.deepEqual([since, month], [today(), { month: today().slice(0, 7), asked: 1, answered: 0, dealtElsewhere: 1, ruledOut: 0, uncertain: 0, open: 0 }])
  assert.match(await view('/app/requests'), /<h2 id="months">What came of them<\/h2>/)
  assert.equal(await site.change('erase', { releaseId, id }), 303)
  assert.deepEqual((await call('lead.requests', { view: 'months' })).items, [month])
  assert.doesNotMatch(await view(page(item)), /telephoned/)
})

test('an agent records a call under the company’s policy, and asks the owner where the policy says so', async t => {
  const site = await desk(t, ask('sensitive')), { adopt, listed, record, decide, open, view, page, messages, asks } = site
  await adopt(autonomousPolicy())
  const item = await asks('ben@example.invalid'), dealt = { how: 'telephone', day: today() }
  const { assessmentRef, elsewhereState } = await listed(item)
  await adopt(ask('sensitive'))
  const input = { releaseId: item.releaseId, assessmentRef, state: elsewhereState, dealt, idempotency_key: randomUUID() }
  const id = await site.call('lead.record_elsewhere', input, 'approval_required', qualifier)
  const question = await (await open(id)).text()
  assert.match(question, /Record that a request was dealt with elsewhere/)
  assert.match(question, /Dealt with elsewhere: [^<]+ telephoned on/)
  assert.match(question, /says nothing about whether the request fits/)
  assert.doesNotMatch(await site.stored(id), /ben@/)
  assert.doesNotMatch(await view(page(item)), /<b>Dealt with elsewhere/)
  assert.equal((await decide(id)).approval.state, 'executed')
  await adopt(autonomousPolicy())
  const { dealtElsewhere, elsewhereState: next } = await listed(item)
  assert.deepEqual([dealtElsewhere.how, dealtElsewhere.recordedBy, next], ['telephone', 'agent', '1-0'])
  assert.match(await view(page(item)), /The agent [^<]+ recorded the last entry for/)
  assert.deepEqual(await site.decisions(item), [], 'it is no judgement of the request')
  // The same call again tells what it did and records nothing. A new one on the old state is refused.
  assert.deepEqual(await site.call('lead.record_elsewhere', input, undefined, qualifier), { status: 'recorded', state: '1-0' })
  await site.call('lead.record_elsewhere', { ...input, idempotency_key: randomUUID() }, 'revision_conflict', qualifier)
  await site.call('lead.record_elsewhere', { ...input, idempotency_key: randomUUID() }, 'insufficient_scope', access)
  assert.deepEqual(await record(item, null), { status: 'recorded', state: '2-0' })
  assert.match(await view(page(item)), /<b>Open\./)
  assert.equal(messages.length, 0)
})

test('two owners, or an owner and an agent, at one request at the same moment: one record or one answer, never both', async t => {
  const site = await desk(t, contactPolicy()), { form, mark, read, record, messages, database, asks, call, args } = site
  const { prepare, submit } = manager(site)
  const rows = async (table, item) => (await (await database()).prepare('SELECT * FROM ' + table + ' WHERE lead_id=?').bind(item.id).all()).results
  let marked = 0, answered = 0
  for (let round = 0; round < 6; round++) {
    // Two owners record at once. Then one records while another sends an answer they had already read.
    const item = await asks(`owner${round}@example.invalid`), old = await form(item)
    const both = await Promise.all([mark(old), mark(old, { how: 'mail' })])
    assert.deepEqual(both.sort(), [303, 409])
    assert.equal((await rows('lead_elsewhere', item)).length, 1)

    const next = await asks(`race${round}@example.invalid`), fields = await form(next), mail = await read(next), before = messages.length
    const pair = [() => mark(fields), () => site.write(mail).then(({ status }) => status)]
    const [recorded, sent] = round % 2 ? await Promise.all(pair.map(run => run())) : (await Promise.all(pair.toReversed().map(run => run()))).reverse()
    const kept = await rows('lead_elsewhere', next), replies = await rows('lead_replies', next)
    assert.deepEqual([recorded === 303, sent === 303], [kept.length === 1, replies.length === 1], `${recorded} ${sent}`)
    assert.equal(kept.length + replies.length, 1)
    assert.equal(messages.length - before, replies.length)

    // An agent answers under policy while the owner records the call.
    const last = await asks(`agent${round}@example.invalid`)
    await submit(await prepare(last, yes))
    const open = await form(last), answer = await args(last), count = messages.length
    const [state] = await Promise.all([mark(open), call('lead.reply', answer, undefined, access).catch(() => null)])
    const done = await rows('lead_elsewhere', last), gone = await rows('lead_replies', last)
    assert.equal(done.length + gone.length, 1)
    assert.equal(state === 303, done.length === 1)
    assert.equal(messages.length - count, gone.length)
    marked += done.length + kept.length
    answered += gone.length + replies.length
  }
  t.diagnostic(`${marked} records and ${answered} answers`)
  // And an agent beside an owner who records.
  const item = await asks('pair@example.invalid'), fields = await form(item)
  const results = await Promise.allSettled([mark(fields).then(status => status === 303), record(item, { how: 'mail', day: today() }).then(() => true)])
  assert.equal(results.filter(({ value }) => value === true).length, 1)
  assert.equal((await rows('lead_elsewhere', item)).length, 1)
})
