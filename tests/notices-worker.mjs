// Run after build. The built Worker, its D1 and its schedule are real. Only the mail service beyond the network edge is simulated.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inquiries } from './inquiry-fixture.mjs'

const until = async (check, what) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.fail(what)
}

test('a request reaches the owner by mail, and the link opens it after the sign-in', async t => {
  const { form, submit, relay, request, origin, page, cookie, call, database, scheduled, decisions } = await inquiries(t)
  await submit(await form())
  await until(() => relay.notices.length === 1, 'the mail follows the visitor’s answer')
  const [mail] = relay.notices
  const slug = new URL(page.url).pathname
  assert.equal(mail.subject, 'New request on ' + slug)
  const link = new URL(mail.text.match(/Read and answer it: (\S+)/)[1])
  assert.equal(link.origin, origin)
  const away = await request(link.href, { redirect: 'manual' })
  assert.equal(away.status, 303)
  const signIn = new URL(away.headers.get('location'), origin)
  assert.equal(signIn.pathname, '/signin')
  assert.equal(signIn.searchParams.get('returnTo'), link.pathname + link.search)
  const opened = await request(link.href, { headers: { cookie } })
  assert.equal(opened.status, 200)
  assert.match(await opened.text(), /buyer@example\.invalid/)
  // The next ones wait for each other. The schedule tells them together once the time has passed.
  await submit(await form())
  await submit(await form())
  await scheduled()
  assert.equal(relay.notices.length, 1)
  const list = await call('lead.requests', { view: 'notices' }, undefined, { scope: 'trowel:lead:read' })
  assert.deepEqual([list.mail.state, list.mail.people, list.mail.waiting, list.items.length], ['mail', 1, 2, 3])
  assert.deepEqual(list.items.map(item => item.told).sort(), ['told', 'waiting', 'waiting'])
  assert.doesNotMatch(JSON.stringify([list, await decisions()]), /buyer@/)
  await (await database()).prepare('UPDATE lead_notice_people SET next_at=0').run()
  await scheduled()
  await scheduled()
  assert.equal(relay.notices.length, 2)
  assert.equal(relay.notices[1].subject, '2 new requests')
})

test('the owner stops the mails and starts them again on the Requests screen', async t => {
  const { form, submit, relay, request, origin, cookie, scheduled, post } = await inquiries(t)
  const screen = async () => (await request(origin + '/app/requests', { headers: { cookie } })).text()
  const choose = (mail, headers = {}) => request(origin + '/app/notices', { method: 'POST', redirect: 'manual',
    headers: { cookie, origin, ...headers }, body: new URLSearchParams({ mail }) })
  assert.match(await screen(), /You get a mail when a request arrives[\s\S]*Stop these mails/)
  assert.equal((await choose('off', { origin: 'https://elsewhere.example.invalid' })).status, 403)
  const response = await choose('off')
  assert.deepEqual([response.status, response.headers.get('location')], [303, '/app/requests#mail'])
  assert.match(await screen(), /You get no mail when a request arrives/)
  await submit(await form())
  await scheduled()
  assert.equal(relay.notices.length, 0)
  assert.equal((await choose('on')).status, 303)
  const pause = async paused => assert.equal((await post('/agents/api/pause', { paused }, { cookie })).status, 200)
  await pause(true)
  await submit(await form())
  await submit(await form())
  await scheduled()
  assert.equal(relay.notices.length, 0)
  assert.match(await screen(), /Agents are paused, so no mail goes now/)
  await pause(false)
  await scheduled()
  await scheduled()
  assert.deepEqual(relay.notices.map(mail => mail.subject), ['2 new requests'])
})
