// Run after build. The owner's own answer, without a connected Business. The Worker, its store and the owner's
// session are real. Only the mail service beyond the network edge is simulated.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { assessment, checks, requestFixture } from './hosted-worker.mjs'
import { mailRelay } from './relay-fixture.mjs'

const text = 'Yes, we repair gears. Bring it on Tuesday, or write to workshop@studio.example.invalid.'

function sendgrid() {
  const mails = [], notices = [], edge = { mails, notices, next: null,
    bindings: { MAIL_PROVIDER: 'sendgrid', MAIL_FROM: 'hello@studio.example.invalid', MAIL_API_KEY: 'synthetic' },
    async fetch(request) {
      assert.deepEqual([request.method, request.url], ['POST', 'https://api.sendgrid.com/v3/mail/send'])
      const body = await request.json(), to = body.personalizations[0].to[0].email
      if (to === 'owner@example.invalid') { notices.push(body); return new Response(null, { status: 202, headers: { 'X-Message-Id': 'n' + notices.length } }) }
      mails.push({ to, from: body.from.email, subject: body.subject, text: body.content[0].value })
      return edge.next ? edge.next() : new Response(null, { status: 202, headers: { 'X-Message-Id': 'm' + mails.length } })
    } }
  return edge
}

async function desk(t, edge = sendgrid()) {
  const site = await requestFixture(t, undefined, edge)
  const { request, origin, cookie, page } = site
  const path = item => '/app/answer?release=' + item.releaseId + '&receipt=' + item.id
  const post = async (fields, headers = { origin, cookie }) => {
    const response = await request(origin + '/app/answer', { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams(fields) })
    return { status: response.status, location: response.headers.get('location'), html: await response.text() }
  }
  const fields = html => Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map(m => [m[1], m[2]]))
  /** Writes an answer and reads the whole mail. Returns the form that sends it. */
  const read = async (item, words = text) => {
    const shown = await post({ releaseId: item.releaseId, id: item.id, text: words, step: 'read' })
    assert.equal(shown.status, 200)
    return { ...fields(shown.html), text: words, step: 'send', html: shown.html }
  }
  const send = ({ html: _html, ...form }, headers) => post(form, headers)
  const sql = async query => (await (await site.database()).prepare(query).all()).results
  const pause = async paused => assert.equal((await site.post('/agents/api/pause', { paused }, { cookie })).status, 200)
  return { ...site, edge, path, post, read, send, sql, pause, page }
}

test('an owner without a Business answers a request through the company’s own mail service', async t => {
  const { capture, view, path, read, send, edge, request, origin, cookie, sql, post, page } = await desk(t)
  const item = await capture('visitor@example.invalid', false)
  assert.ok((await view('/app/requests')).includes(path(item).replaceAll('&', '&amp;')))
  const away = await request(origin + path(item), { redirect: 'manual' })
  assert.equal(new URL(away.headers.get('location'), origin).searchParams.get('returnTo'), path(item))
  assert.match(await view(path(item)), /visitor@example\.invalid[\s\S]*Your answer/)
  for (const [words, reason] of [['  ', /Write the answer first/], ['a'.repeat(2001), /At most 2000 fit/], ['a\u202eb', /nobody can see/], ['a\u200b\u200b\u200b\u200bb', /nobody can see/]]) {
    const refused = await post({ releaseId: item.releaseId, id: item.id, text: words, step: 'read' })
    assert.equal(refused.status, 400)
    assert.match(refused.html, reason)
  }
  const form = await read(item)
  assert.match(form.html, /hello@studio\.example\.invalid[\s\S]*visitor@example\.invalid[\s\S]*Re: Your request/)
  assert.equal(edge.mails.length, 0)
  const change = await post({ ...form, html: '', step: 'write' })
  assert.ok(change.html.includes(text))
  assert.equal((await send(form, { origin: 'https://elsewhere.example.invalid', cookie })).status, 403)
  // One yes, clicked twice, is one mail.
  const [first, second] = [await send(form), await send(form)]
  assert.deepEqual([first.status, second.status], [303, 303])
  assert.equal(first.location, path(item).replace('/answer', '/leads'))
  assert.deepEqual(edge.mails, [{ to: 'visitor@example.invalid', from: 'hello@studio.example.invalid', subject: 'Re: Your request',
    text: text + '\n\nYou get this mail because you sent us a request on ' + page.url }])
  const shown = await view(first.location)
  assert.match(shown, /Answered from here/)
  assert.doesNotMatch(shown, /href="\/app\/answer/)
  assert.match(await view(path(item)), /One request gets one answer from here/)
  const other = await post({ ...form, html: '', key: randomUUID(), text: 'A second answer' })
  assert.equal(other.status, 409)
  assert.equal(edge.mails.length, 1)
  assert.deepEqual(await sql('SELECT decision FROM lead_qualifications'), [{ decision: 'qualified' }])
  assert.deepEqual(edge.notices.map(mail => mail.subject), ['New request on ' + new URL(page.url).pathname])
  assert.deepEqual(await sql('SELECT state FROM lead_notices'), [{ state: 'told' }])
  // The words are in the mail alone.
  assert.ok(!JSON.stringify(await sql('SELECT * FROM lead_replies')).includes('gears'))
})

test('Pause, a stop, erasure and a request that was ruled out hold the owner’s answer too', async t => {
  const site = await desk(t)
  const { capture, read, send, edge, pause, view, call } = site
  const { change } = checks(site), { fields, save } = assessment(site)
  const item = await capture('paused@example.invalid', false), form = await read(item)
  await pause(true)
  const held = await send(form)
  assert.equal(held.status, 409)
  assert.match(held.html, /Trowel is paused/)
  await pause(false)
  assert.equal((await send(form)).status, 303)
  const stopped = await capture('stopped@example.invalid', false), late = await read(stopped)
  const suppress = (await view('/app/leads?release=' + stopped.releaseId + '&receipt=' + stopped.id)).match(/name="replyRef" value="([^"]+)"/)[1]
  assert.equal(await change('suppress', { releaseId: stopped.releaseId, id: stopped.id, replyRef: suppress }), 303)
  assert.match((await send(late)).html, /told this installation to stop/)
  const out = await capture('out@example.invalid', false), before = await read(out)
  assert.equal(await save(await fields(out), 'ruled_out'), 303)
  assert.match((await send(before)).html, /You ruled this request out/)
  const gone = await capture('gone@example.invalid', false), last = await read(gone)
  assert.equal(await change('erase', { releaseId: gone.releaseId, id: gone.id }), 303)
  assert.equal((await send(last)).status, 404)
  assert.deepEqual(edge.mails.map(mail => mail.to), ['paused@example.invalid'])
  assert.equal((await call('lead.requests', { releaseId: item.releaseId })).counts.erased, 1)
})

test('a refused answer can be corrected, and an uncertain one is never repeated', async t => {
  const site = await desk(t), { fields, save } = assessment(site)
  const { capture, read, send, edge, view, path, sql } = site
  const item = await capture('visitor@example.invalid', false)
  edge.next = () => new Response('{}', { status: 400 })
  const refused = await send(await read(item))
  assert.equal(refused.status, 409)
  assert.match(refused.html, /refused the answer, so it did not go out/)
  assert.ok(refused.html.includes(text))
  assert.match((await send(await read(item))).html, /refused this same text/)
  assert.equal(edge.mails.length, 1)
  edge.next = () => new Response('{}', { status: 429, headers: { 'Retry-After': '3600' } })
  assert.match((await send(await read(item, 'Shorter.'))).html, /takes this answer again from|takes no more mail/)
  assert.equal(edge.mails.length, 2)
  assert.match(await view(path(item)), /takes this answer again from/)
  // Without a time to try again it stays open, and nobody is led to an answer that cannot leave.
  const requestPage = item => view(path(item).replace('/answer', '/leads'))
  assert.match(await requestPage(item), />Answer<\/a>/)
  const [{ retry_at: retryAt }] = await sql('SELECT retry_at FROM lead_replies')
  await sql('UPDATE lead_replies SET retry_at=NULL')
  assert.match(await requestPage(item), /took no more mail just then[^<]*It cannot be sent again from here\./)
  assert.doesNotMatch(await requestPage(item), />Answer<\/a>/)
  await sql('UPDATE lead_replies SET retry_at=' + retryAt)
  const other = await capture('other@example.invalid', false)
  edge.next = () => new Response(null, { status: 503 })
  const form = await read(other)
  assert.equal((await send(form)).status, 303)
  assert.match(await view(path(other)), /may have gone out/)
  edge.next = null
  assert.match((await send({ ...form, key: randomUUID(), text: 'Again' })).html, /may have gone out[^]*wrote it, \d{4}-[^]*Nothing was sent just now\./)
  assert.equal(edge.mails.length, 3)
  assert.deepEqual((await sql('SELECT disposition FROM lead_replies ORDER BY started_at')).map(row => row.disposition), ['rate_limited', 'uncertain'])
  // Setting the assessment back to unknown after a refusal closes nothing for good.
  const third = await capture('third@example.invalid', false)
  edge.next = () => new Response('{}', { status: 400 })
  assert.equal((await send(await read(third))).status, 409)
  edge.next = null
  assert.equal(await save(await fields(third), 'unknown'), 303)
  assert.match(await view(path(third)), /Record on the request that it is qualified/)
  assert.equal(await save(await fields(third), 'qualified'), 303)
  assert.equal((await send(await read(third, 'Other words.'))).status, 303)
  assert.equal(edge.mails.length, 5)
})

test('the relay’s own rules hold the owner’s answer, and nothing is spent', async t => {
  const relay = mailRelay()
  const { capture, read, send, view, path } = await desk(t, relay)
  const item = await capture('visitor@example.invalid', false)
  relay.outside = 'off'
  // The relay sets the sender and the footer, and what somebody writes back goes elsewhere than MAIL_FROM.
  assert.match(await view(path(item)), /their mail goes to your company’s support address in Run Edit Run/)
  assert.match((await read(item)).html, /Your company’s domain[\s\S]*adds its own footer below/)
  assert.match((await send(await read(item))).html, /Switch on Mail to customers and prospects/)
  relay.outside = 'on'
  assert.equal((await send(await read(item))).status, 303)
  assert.equal(relay.messages.length, 1)
  assert.match(relay.messages[0].text, /You get this mail because you sent us a request on /)
  assert.ok(relay.messages[0].headers?.['List-Unsubscribe'] ?? relay.messages[0].listUnsubscribe)
  const gone = await capture('gone@example.invalid', false)
  relay.stop('gone@example.invalid')
  assert.match((await send(await read(gone))).html, /told another of (your|the) company’s tools/)
  assert.match(await view(path(gone)), /told another of the company’s tools/)
  // No clear answer about the person is no permission. The letter stays in the form and goes once the relay is well.
  const held = await capture('held@example.invalid', false)
  const status = body => () => Response.json({ outside: 'on', opted_out: [], invalid: [], sends: [], ...body })
  for (const [answer, reason] of [
    [() => new Response(null, { status: 503 }), /did not say whether this person may be written to/],
    [status({ opt_outs: [{ email: 'held@example.invalid', at: new Date().toISOString() }] }), /did not say whether this person may be written to/],
    [() => Response.json({ limit: 'tool' }, { status: 429, headers: { 'Retry-After': '60' } }), /takes no more questions just now/],
    [() => new Response(null, { status: 401 }), /no longer accepts the saved key/],
  ]) {
    relay.instead['outside/status'] = answer
    const refused = await send(await read(held))
    assert.equal(refused.status, 409)
    assert.match(refused.html, reason)
    assert.ok(refused.html.includes(text))
  }
  assert.equal(relay.messages.length, 1)
  relay.instead = {}
  assert.equal((await send(await read(held))).status, 303)
  assert.equal(relay.messages.length, 2)
})

test('a stop heard by any tool holds the owner’s answer, said again too, and a report as spam is one', async t => {
  const mails = [], edge = { mails, event: 'sent', bindings: { MAIL_PROVIDER: 'resend', MAIL_FROM: 'hello@studio.example.invalid', MAIL_API_KEY: 'synthetic' },
    async fetch(request) {
      if (request.method === 'POST') {
        const body = await request.json(), mail = { ...body, id: randomUUID() }
        if (body.to[0] !== 'owner@example.invalid') mails.push(mail)
        return Response.json({ id: mail.id })
      }
      const mail = mails.find(mail => request.url === 'https://api.resend.com/emails/' + mail.id)
      return mail ? Response.json({ ...mail, last_event: edge.event }) : new Response(null, { status: 404 })
    } }
  const { capture, read, send, call, view, path, scheduled } = await desk(t, edge)
  const item = await capture('visitor@example.invalid', false), form = await read(item)
  const take = at => call('stops.take', { stops: [{ email: 'Visitor@example.invalid', at, said_to: 'Dial, a call' }] }, undefined, { scope: 'stops:write' })
  assert.equal((await take('2026-03-01')).taken, 1)
  assert.match((await send(form)).html, /told the company \(Dial, a call\) to stop/)
  assert.equal((await take('2026-04-01')).taken, 1)
  const again = await capture('visitor@example.invalid', false)
  assert.match(await view(path(again)), /told the company \(Dial, a call\) to stop/)
  assert.equal(mails.length, 0)
  const other = await capture('other@example.invalid', false)
  assert.equal((await send(await read(other))).status, 303)
  assert.equal(mails.length, 1)
  edge.event = 'complained'
  await scheduled()
  // That person has the answer. Nobody is told to write to them once more from their own mailbox.
  assert.match(await view(path(other)), /This request has its answer\.[^<]*an answer reported as spam\) to stop\./)
  assert.doesNotMatch(await view(path(other)), /your own mailbox/)
  const next = await capture('other@example.invalid', false)
  assert.match(await view(path(next)), /an answer reported as spam\) to stop/)
})

test('without a mail service the screen names what is missing and points to the owner’s own mailbox', async t => {
  const { capture, view, path, post } = await desk(t, null)
  const item = await capture('visitor@example.invalid', false)
  const html = await view(path(item))
  assert.match(html, /No answer can leave from here yet[\s\S]*MAIL_PROVIDER[\s\S]*mailto:visitor@example\.invalid/)
  const sent = await post({ releaseId: item.releaseId, id: item.id, text, step: 'send', key: randomUUID(), version: '0', precondition: 'x' })
  assert.equal(sent.status, 409)
})
