// Run after build. The owner proves a website and their agent checks its pages on the built Worker. Only the network edge is faked.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { worker } from './hosted-worker.mjs'
import { ownAgents } from './own-agents.mjs'

const website = 'https://www.coffee.example.com'

test('a page is read on the built Worker, and one behind a name turned private is told as not read', async t => {
  const routes = new Map(), opened = []
  // The name looks public to whoever asks. What a request for it then meets is up to the edge.
  const edge = request => {
    const url = new URL(request.url)
    if (url.hostname === 'cloudflare-dns.com') {
      return Response.json({ Status: 0, Answer: url.searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] })
    }
    opened.push(url.href)
    return (routes.get(url.href) ?? (() => new Response(null, { status: 404 })))()
  }
  const page = title => () => new Response(`<!doctype html><title>${title}</title><h1>${title}</h1>`, { headers: { 'Content-Type': 'text/html' } })
  const installed = await worker(t, undefined, undefined, { localOwner: true, mail: { fetch: edge } })
  const { request, origin, cookie } = installed, { view, make, connect } = ownAgents(installed)
  const post = fields => request(origin + '/app/checks', { method: 'POST', redirect: 'manual', headers: { origin, cookie }, body: new URLSearchParams(fields) })

  assert.equal((await post({ add: website + '/' })).status, 303)
  const agent = connect((await make('Checker', 'work')).key.token)
  const { canCheck, websites: [{ siteId, proof }] } = (await agent.call('site.list')).result
  assert.equal(canCheck, true)
  routes.set(proof.file, () => new Response(proof.text))
  assert.equal((await post({ prove: siteId })).status, 303)

  const check = async path => {
    await delay(225) // Trowel leaves a website a pause between two visits.
    const answer = await agent.call('site.check_page', { url: website + path, idempotency_key: randomUUID() })
    assert.ok(answer.result, JSON.stringify(answer))
    return answer.result
  }
  routes.set(website + '/menu', page('Menu'))
  const read = await check('/menu')
  assert.deepEqual([read.outcome, read.title, read.issues], ['html', 'Menu', []])

  routes.set(website + '/old', () => new Response(null, { status: 302, headers: { Location: '/inside' } }))
  routes.set(website + '/inside', () => new Response('error code: 1016', { status: 530 }))
  const refused = await check('/old')
  assert.deepEqual([refused.outcome, refused.title, refused.issues], ['no_public_server', null, null])
  assert.match(refused.meaning, /Cloudflare reached no public server/)
  assert.deepEqual(opened.slice(-2), [website + '/old', website + '/inside'])
  assert.match((await view('/app/checks')).html, /Not read\. Cloudflare reached no public server/)
})
