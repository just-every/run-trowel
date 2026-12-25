// Run after build. The owner proves a website and their agent checks its pages on the built Worker. Only the network edge is faked.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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

  const agent = connect((await make('Checker', 'work')).key.token)
  // Before the owner has added a website, the agent learns the owner's first step.
  assert.match((await agent.call('site.list')).result.next, /Ask the owner to add it under Site checks, \/app\/checks\./)
  const early = await agent.call('site.check_page', { url: website + '/menu', idempotency_key: randomUUID() })
  assert.equal(early.code, 'forbidden')
  assert.match(early.problem.next, /^Tell the owner what this names\./)
  assert.equal((await post({ add: website + '/' })).status, 303)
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
  assert.deepEqual([refused.outcome, refused.finalUrl, refused.title, refused.issues], ['unreachable', website + '/inside', null, null])
  assert.match(refused.meaning, /^Not read\. .* status 530\. .*cannot tell why/)
  assert.deepEqual(opened.slice(-2), [website + '/old', website + '/inside'])
  // A redirect that ends at a page names the page that was read.
  routes.set(website + '/today', () => new Response(null, { status: 301, headers: { Location: '/menu' } }))
  const moved = await check('/today')
  assert.deepEqual([moved.outcome, moved.url, moved.finalUrl, moved.title], ['html', website + '/today', website + '/menu', 'Menu'])
  // Pages approved together are read one after another. None is refused because another is being read.
  const together = await Promise.all(['/a', '/b', '/c', '/d'].map(path => {
    routes.set(website + path, page(path))
    return agent.call('site.check_page', { url: website + path, idempotency_key: randomUUID() })
  }))
  assert.deepEqual(together.map(answer => answer.result?.title), ['/a', '/b', '/c', '/d'])
  const { html } = await view('/app/checks')
  assert.equal(html.match(/Not read\. The request to the website was answered with status 530/g).length, 1)
  assert.equal(html.match(/No problem found in what was read/g).length, 6)
  assert.ok(html.includes('Visitors are sent on to ' + website + '/menu') && html.includes('Visitors are sent on to ' + website + '/inside'))
})

for (const [setting, flags] of [['without the setting', []], ['with the opposite setting', ['global_fetch_private_origin']]]) {
  test(`the built Worker ${setting} opens no page and tells the owner and their agent why`, async t => {
    const dir = await mkdtemp('.site-check-')
    t.after(() => rm(dir, { recursive: true, force: true }))
    await cp('dist', dir, { recursive: true })
    const file = dir + '/server/wrangler.json', config = JSON.parse(await readFile(file, 'utf8'))
    assert.ok(config.compatibility_flags.includes('global_fetch_strictly_public'))
    await writeFile(file, JSON.stringify({ ...config, compatibility_flags: ['nodejs_compat', ...flags] }))
    const opened = []
    const installed = await worker(t, undefined, undefined, { wrangler: file, localOwner: true, mail: { fetch(request) { opened.push(request.url); return new Response(null, { status: 404 }) } } })
    const { request, origin, cookie } = installed, { view, make, connect } = ownAgents(installed)
    const why = /without the Cloudflare setting global_fetch_strictly_public.*rer deploy/
    const { html } = await view('/app/checks')
    assert.match(html, why)
    assert.doesNotMatch(html, /<form method="post" action="\/app\/checks"/)
    const added = await request(origin + '/app/checks', { method: 'POST', headers: { origin, cookie }, body: new URLSearchParams({ add: website + '/' }) })
    assert.equal(added.status, 403)
    const agent = connect((await make('Checker', 'work')).key.token)
    const { result } = await agent.call('site.list')
    assert.equal(result.canCheck, false)
    assert.match(result.why, why)
    const refused = await agent.call('site.check_page', { url: website + '/', idempotency_key: randomUUID() })
    assert.equal(refused.code, 'forbidden')
    assert.deepEqual(opened, [])
  })
}
