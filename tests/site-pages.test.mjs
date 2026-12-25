// One page of the company's own website at a time: whose it is, what may be opened, and what is told about it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { installation, installEditor, origin as trowel } from './agent-installation.mjs'
import { store } from './store.mjs'
import { app } from '../src/trowel/app.ts'
import { CORE_CAPABILITIES, createAgentDoor, operatorAuthPeople } from '../src/modules/agent-door/index.ts'
import { nativeCommands } from '../src/trowel/agent/native.ts'
import { agentRegistry } from '../src/trowel/agent/tools.ts'
import { observeSite } from '../src/trowel/observations/site.ts'
import { siteTools } from '../src/trowel/agent/site.ts'
import { commands, pageChecks, proofTag, siteLimit, tagged, websites } from '../src/trowel/sites/pages.ts'

// What a Worker knows of its own settings, as rer deploys it.
const runtime = globalThis.Cloudflare = { compatibilityFlags: { global_fetch_strictly_public: true } }

const site = 'https://www.coffee.example.com'
const cooldown = () => delay(225)
const html = (body, headers = {}) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers } })
const missing = () => new Response(null, { status: 404 })
const to = location => new Response(null, { status: 301, headers: { location } })

// The company's web server and the lookup of names are the only things faked. A page it does not know answers 404 as a real one does.
function web(t) {
  const routes = new Map(), opened = [], names = { A: ['93.184.216.34'], AAAA: [], status: 0 }
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    const url = String(address), lookup = new URL(url)
    if (lookup.hostname === 'cloudflare-dns.com') {
      const type = lookup.searchParams.get('type')
      assert.equal(lookup.searchParams.get('name'), 'www.coffee.example.com')
      return Response.json({ Status: names.status, Answer: names[type].map(data => ({ type: type === 'A' ? 1 : 28, data })) })
    }
    opened.push(url)
    assert.equal(options.redirect, 'manual')
    assert.deepEqual([...new Headers(options.headers).keys()].sort(), ['accept', 'user-agent'])
    return (routes.get(url) ?? missing)(options)
  })
  return { routes, opened, names }
}

function owner(t, pageChecks = true) {
  const db = store()
  t.after(() => db.close())
  const ctx = { db, origin: 'https://go.coffee.example.com', actor: 'owner', now: '2026-12-01T09:00:00.000Z', pageChecks }
  const at = path => new Request(ctx.origin + path)
  const screen = async () => (await app(ctx, at('/app/checks'), 'Trowel')).text()
  const post = (fields, role) => app(ctx, new Request(ctx.origin + '/app/checks', { method: 'POST', body: new URLSearchParams(fields), headers: { Origin: ctx.origin } }), 'Trowel', role)
  const check = url => commands['site.check_page'](ctx, { url })
  const stored = () => db.sql.prepare('SELECT count(*) AS n FROM trowel_site_audits').get().n
  return { ctx, db, screen, post, check, stored }
}

async function prove(t, company, { routes }, address = site + '/') {
  assert.equal((await company.post({ add: address })).status, 303)
  const listed = (await websites(company.ctx)).find(entry => entry.website === address)
  routes.set(listed.proof.file, () => new Response(listed.proof.text + '\n'))
  assert.equal((await company.post({ prove: listed.siteId })).status, 303)
  await cooldown()
  return listed
}

test('pages are opened by a hosted installation only', async t => {
  const hosted = { AUTH_ORIGIN: 'https://go.coffee.example.com', AUTH_LOCAL: 'false' }
  assert.equal(pageChecks(hosted), true)
  for (const env of [{ ...hosted, AUTH_LOCAL: 'true' }, { ...hosted, RER_DEMO: '1' }, {}, { AUTH_ORIGIN: '' },
    ...['http://127.0.0.1:8787', 'http://trowel.localhost:8787', 'https://trowel.local', 'https://trowel.invalid', 'https://192.168.1.4', 'https://go.coffee.example.com:8443'].map(AUTH_ORIGIN => ({ AUTH_ORIGIN }))]) {
    assert.equal(pageChecks(env), false, JSON.stringify(env))
  }
  const { opened } = web(t)
  const local = owner(t, false)
  assert.equal((await local.post({ add: site + '/' })).status, 403)
  await assert.rejects(local.check(site + '/'), { status: 403 })
  const screen = await local.screen()
  assert.match(screen, /This is a trial copy\. [^<]*Trowel opens none/)
  assert.doesNotMatch(screen, /<form method="post" action="\/app\/checks"/)
  assert.match(screen, /<h2>Site changes<\/h2>/)
  assert.equal((await commands['site.list'](local.ctx, {})).canCheck, false)
  assert.deepEqual(opened, [])
})

test('a hosted installation without the public route of Cloudflare opens nothing and says why', async t => {
  for (const file of ['../wrangler.jsonc', '../deploy.json']) {
    assert.match(readFileSync(new URL(file, import.meta.url), 'utf8'), /"global_fetch_strictly_public"/, file)
  }
  t.after(() => { runtime.compatibilityFlags = { global_fetch_strictly_public: true } })
  runtime.compatibilityFlags = { global_fetch_private_origin: true, global_fetch_strictly_public: false }
  const hosted = { AUTH_ORIGIN: 'https://go.coffee.example.com', AUTH_LOCAL: 'false' }
  const why = pageChecks(hosted)
  assert.match(why, /without the Cloudflare setting global_fetch_strictly_public.*rer deploy/)
  assert.equal(pageChecks({ ...hosted, AUTH_LOCAL: 'true' }), false)
  assert.equal(pageChecks({ ...hosted, RER_DEMO: '1' }), false)
  // A runtime that says nothing of its settings opens nothing either.
  runtime.compatibilityFlags = undefined
  assert.equal(pageChecks(hosted), why)
  const { opened } = web(t), { ctx, screen, post, check } = owner(t, why)
  assert.equal((await post({ add: site + '/' })).status, 403)
  await assert.rejects(check(site + '/'), { status: 403, message: why })
  const shown = await screen()
  assert.ok(shown.includes(why))
  assert.doesNotMatch(shown, /trial copy|<form method="post" action="\/app\/checks"/)
  const listed = await commands['site.list'](ctx, {})
  assert.deepEqual([listed.canCheck, listed.why], [false, why])
  assert.deepEqual(opened, [])
})

test('only an address the company shows to be its own is opened', async t => {
  const internet = web(t), company = owner(t)
  const { routes, opened } = internet, { post, check, screen, ctx } = company
  for (const address of ['http://www.coffee.example.com/', 'https://10.0.0.4/', 'https://[::1]/', 'https://nas.local/', 'https://router/', 'https://a:b@www.coffee.example.com/',
    'https://www.coffee.example.com:8443/', ctx.origin + '/', site + '/?next=/other']) {
    assert.equal((await post({ add: address })).status, 400, address)
  }
  await assert.rejects(post({ add: site + '/' }, 'editor'), { status: 403 })
  await assert.rejects(check(site + '/'), { status: 403, message: /Site checks/ })
  assert.equal((await post({ add: site + '/' })).status, 303)
  assert.deepEqual(opened, [])
  const [{ siteId, proof, provenAt }] = await websites(ctx)
  assert.equal(provenAt, null)
  assert.match(await screen(), /Not proven yet/)
  await assert.rejects(check(site + '/'), { status: 403 })
  assert.deepEqual(opened, [])

  const looked = async () => { const text = await (await post({ prove: siteId })).text(); await cooldown(); return /role="alert"[^>]*>([^<]*)/.exec(text)?.[1] }
  assert.match(await looked(), /answered with status 404/)
  // Somebody else's words in the body, another website or a redirect prove nothing.
  routes.set(site + '/', () => html(`<head><title>Coffee</title></head><body><p>Comment</p>${proof.tag}</body>`))
  assert.match(await looked(), /Neither the file nor the tag/)
  routes.set(site + '/', () => html(`<head><template>${proof.tag}</template></head>`))
  assert.match(await looked(), /Neither the file nor the tag/)
  routes.set(site + '/', () => to('https://coffee.example.com/'))
  assert.match(await looked(), /sends visitors on to https:\/\/coffee\.example\.com\. Add that address instead/)
  assert.ok(opened.every(url => url.startsWith(site + '/')))
  assert.equal((await websites(ctx))[0].provenAt, null)

  routes.set(site + '/', () => html(`<!doctype html><html><head><title>Coffee</title>${proof.tag}</head><body></body></html>`))
  assert.equal((await post({ prove: siteId })).status, 303)
  await cooldown()
  assert.equal((await check(site + '/')).title, 'Coffee')
  await cooldown()

  // The proof is read again each time. Without it the page stays closed and nothing is recorded.
  routes.set(site + '/', () => html('<title>Coffee</title>'))
  routes.set(site + '/menu', () => html('<title>Menu</title>'))
  opened.length = 0
  await assert.rejects(check(site + '/menu'), { status: 403, message: /does not show the company’s proof now/ })
  assert.ok(!opened.includes(site + '/menu'))
  assert.equal(company.stored(), 1)
})

test('a check stays on the proven address and says why a page was not read', async t => {
  const internet = web(t), company = owner(t)
  const { routes, opened } = internet, { check } = company
  await prove(t, company, internet, site + '/shop')
  await assert.rejects(check(site + '/'), { status: 403 })
  await assert.rejects(check(site + '/shopping'), { status: 403 })
  routes.set(site + '/robots.txt', () => new Response('User-agent: *\nDisallow: /shop/private'))
  for (const [path, reply, outcome, meaning] of [
    ['/shop/away', () => to('https://elsewhere.example.com/'), 'outside_scope', /elsewhere\.example\.com/],
    ['/shop/up', () => to('/staff'), 'outside_scope', /outside the website you proved/],
    ['/shop/inside', () => to('https://169.254.169.254/'), 'invalid_redirect', /cannot be opened/],
    ['/shop/private', () => html('<title>Private</title>'), 'robots_blocked', /robots\.txt/],
    ['/shop/staff', () => new Response('', { status: 401 }), 'protected', /401/],
    ['/shop/broken', () => new Response('', { status: 500 }), 'http_error', /500/],
    ['/shop/list.pdf', () => new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }), 'unparsed', /not a web page/],
    ['/shop/huge', () => html('x'.repeat(1024 * 1024 + 1)), 'body_limit', /larger than 1 MB/],
  ]) {
    routes.set(site + path, reply)
    const result = await check(site + path)
    assert.equal(result.outcome, outcome, path)
    assert.match(result.meaning, meaning)
    assert.deepEqual([result.issues, result.title, result.mainHeadings], [null, null, null], path)
    await cooldown()
  }
  assert.ok(opened.every(url => url.startsWith(site + '/shop') || url.startsWith(site + '/.well-known/trowel-verification/') || url === site + '/robots.txt'))
  assert.ok(!opened.includes(site + '/shop/private') && !opened.includes(site + '/staff'))
  // The proof file comes from the server's root, and one redirect inside the address is followed.
  routes.set(site + '/shop/old', () => to('/shop/new'))
  routes.set(site + '/shop/new', () => html('<title>New</title><h1>New</h1><a href="/shop/unopened">More</a>'))
  const moved = await check(site + '/shop/old')
  assert.deepEqual([moved.outcome, moved.finalUrl, moved.title, moved.mainHeadings, moved.issues], ['html', site + '/shop/new', 'New', 1, []])
  assert.ok(!opened.includes(site + '/shop/unopened'))
  const screen = await company.screen()
  assert.equal(screen.match(/No problem found in what was read/g).length, 1)
})

test('the proof tag counts in the head, also where a page leaves out its end', () => {
  const tag = proofTag({ token: 'mine' }), counts = html => tagged('<!doctype html>' + html, 'mine')
  for (const html of [`<html><head><title>Coffee</title>${tag}</head><body></body>`, `<title>Coffee</title>${tag}<h1>Coffee</h1>`,
    `<head><noscript><img src="/count"></noscript><script>let a='<p>'</script>${tag}</head>`]) assert.equal(counts(html), true, html)
  for (const html of [`<title>Coffee</title><h1>Coffee</h1><div>${tag}</div>`, `<head></head>${tag}`, `<head><title>Coffee</title><body>${tag}`,
    `<head><template>${tag}</template></head>`, `<head>${tag.replace('mine', 'other')}</head>`]) assert.equal(counts(html), false, html)
})

test('an address into a private network is refused, however it is written', async t => {
  const { opened } = web(t), { ctx, post, check, stored } = owner(t)
  for (const host of ['127.0.0.1', '127.1', '0x7f000001', '2130706433', '0.0.0.0', '10.0.0.4', '172.16.0.1', '192.168.1.4', '169.254.169.254', '100.64.0.1',
    '224.0.0.1', '255.255.255.255', '[::]', '[::1]', '[fd00::1]', '[fe80::1]', '[ff02::1]', '[::ffff:10.0.0.4]', '[::ffff:7f00:1]', '[64:ff9b::a00:4]', '[2002:a00:4::]',
    '93.184.216.34', 'localhost', 'app.localhost', 'nas.local', 'wiki.internal', 'router', 'www.coffee.example.com.']) {
    assert.equal((await post({ add: `https://${host}/` })).status, 400, host)
    await assert.rejects(check(`https://${host}/`), { status: 400 }, host)
  }
  for (const address of ['http://www.coffee.example.com/', 'ftp://www.coffee.example.com/', 'file:///etc/hosts', 'https://a:b@www.coffee.example.com/',
    'https://a@www.coffee.example.com/', 'https://www.coffee.example.com:8443/', 'https://www.coffee.example.com:22/']) {
    assert.equal((await post({ add: address })).status, 400, address)
    await assert.rejects(check(address), { status: 400 }, address)
  }
  assert.deepEqual([opened, await websites(ctx), stored()], [[], [], 0])
})

test('a name that leads into a private network is not opened, whatever it led to before', async t => {
  const internet = web(t), company = owner(t)
  const { routes, opened, names } = internet, { check, post, ctx } = company
  await prove(t, company, internet)
  routes.set(site + '/', () => html('<title>Coffee</title>'))
  opened.length = 0
  for (const [type, address] of [['A', '127.0.0.1'], ['A', '0.0.0.0'], ['A', '10.0.0.4'], ['A', '172.31.0.1'], ['A', '192.168.1.4'], ['A', '169.254.169.254'],
    ['A', '192.0.0.8'], ['A', '192.0.2.1'], ['A', '100.127.0.1'], ['A', '224.0.0.1'], ['A', '240.0.0.1'], ['AAAA', '::'], ['AAAA', '::1'], ['AAAA', 'fd00::1'], ['AAAA', 'fe80::1'], ['AAAA', 'ff02::1'],
    ['AAAA', '::ffff:10.0.0.4'], ['AAAA', '::ffff:7f00:1'], ['AAAA', '64:ff9b::a00:4'], ['AAAA', '2002:a00:4::1'], ['AAAA', '2001::1'], ['AAAA', '2001:db8::1']]) {
    // A public address beside it does not help.
    names.A = ['93.184.216.34']
    names.AAAA = []
    names[type] = [...names[type], address]
    await assert.rejects(check(site + '/'), { status: 403, message: /leads into a private network/ }, address)
  }
  const [{ siteId }] = await websites(ctx)
  assert.match(await (await post({ prove: siteId })).text(), /leads into a private network, so nothing was opened/)
  // A name nobody knows, or a lookup that fails, opens nothing either.
  Object.assign(names, { A: [], AAAA: [] })
  await assert.rejects(check(site + '/'), { status: 403, message: /gave no answer/ })
  Object.assign(names, { A: ['93.184.216.34'], status: 2 })
  await assert.rejects(check(site + '/'), { status: 403, message: /gave no answer/ })
  assert.deepEqual([opened, company.stored()], [[], 0])

  // Ordinary addresses are fine, in 192.0.0.0/16 and IPv6 too. Between two requests the name is looked up again, on a redirect too.
  Object.assign(names, { status: 0, A: ['192.0.78.24'], AAAA: ['2001:41d0:301::20', '2606:2800:220:1::1'] })
  assert.equal((await check(site + '/')).title, 'Coffee')
  await cooldown()
  routes.set(site + '/old', () => { names.A = ['10.0.0.4']; return to('/') })
  opened.length = 0
  const turned = await check(site + '/old')
  assert.deepEqual([turned.outcome, turned.title, turned.issues], ['private_address', null, null])
  assert.match(turned.meaning, /private network/)
  assert.equal(opened.at(-1), site + '/old')
})

test('a website that Cloudflare cannot reach is told as not read, with what is known, what may be and what to do', async t => {
  const internet = web(t), company = owner(t)
  const { routes, opened, names } = internet, { check, post, screen, ctx } = company
  // The lookup keeps answering with a public address. The network edge looks again for the request itself and answers so,
  // for a name that has turned private like for a server that is off. The status does not tell them apart.
  const words = /answered with status 530\. .*cannot tell why\. The server may be off, or the name may lead nowhere or into a private network\. Open the website yourself/
  const refused = () => new Response('error code: 1016', { status: 530 })
  const { siteId, proof } = await prove(t, company, internet)
  const proven = routes.get(proof.file)
  const reached = async path => {
    const result = await check(site + path)
    assert.deepEqual([result.outcome, result.status, result.title, result.issues], ['unreachable', null, null, null], path)
    assert.match(result.meaning, /^Not read\. /)
    assert.match(result.meaning, words)
    await cooldown()
    return result
  }
  routes.set(site + '/', refused)
  await reached('/')
  // On a redirect the next name is judged again, and nothing behind it is asked for.
  routes.set(site + '/old', () => to('/new'))
  routes.set(site + '/new', refused)
  opened.length = 0
  assert.equal((await reached('/old')).finalUrl, site + '/new')
  assert.deepEqual(opened.slice(-2), [site + '/old', site + '/new'])
  // The same while robots.txt is read: the reason is told, and the page is left alone.
  routes.set(site + '/robots.txt', refused)
  routes.set(site + '/menu', () => html('<title>Menu</title>'))
  await reached('/menu')
  assert.ok(!opened.includes(site + '/menu'))
  // Where the lookup itself turns private there, that is the reason told.
  routes.set(proof.file, () => { names.A = ['10.0.0.4']; return proven() })
  assert.equal((await check(site + '/menu')).outcome, 'private_address')
  await cooldown()
  names.A = ['93.184.216.34']

  const shown = await screen()
  assert.equal(shown.match(/answered with status 530/g).length, 3)
  assert.doesNotMatch(shown, /No problem found/)
  assert.equal((await commands['site.list'](ctx, { limit: 2 })).checks[1].outcome, 'unreachable')
  // While the proof is read, too.
  routes.set(proof.file, refused)
  await assert.rejects(check(site + '/'), { status: 403, message: /The request to www\.coffee\.example\.com was answered with status 530\./ })
  await cooldown()
  const unproven = await (await post({ prove: siteId })).text()
  assert.match(unproven, /Not proven yet\. The request to www\.coffee\.example\.com/)
  assert.match(unproven, words)
})

test('a website that is down is not told that its proof is gone, and what was seen of a page is told exactly', async t => {
  const internet = web(t), company = owner(t)
  const { routes } = internet, { check } = company
  const { proof } = await prove(t, company, internet)
  const proven = routes.get(proof.file), down = () => new Response(null, { status: 522 })
  const refused = async message => { await assert.rejects(check(site + '/'), { status: 403, message }); await cooldown() }
  routes.set(proof.file, down)
  routes.set(site + '/', down)
  await refused(/The file could not be read, and https:\/\/www\.coffee\.example\.com\/ was answered with status 522\. Open it yourself/)
  routes.set(site + '/', () => html('<title>Coffee</title>'))
  await refused(/The file could not be read, and the tag is not in the head of/)
  routes.set(proof.file, () => new Response('other words'))
  await refused(/The file holds something else, and the tag is not in the head of/)
  routes.set(proof.file, () => html('<title>Coffee</title>' + ' '.repeat(2000)))
  await refused(/The file holds something else, and the tag is not in the head of/)
  routes.set(proof.file, proven)

  const told = async path => { const { outcome, issues, meaning } = await check(site + path); await cooldown(); return [outcome, issues, meaning] }
  routes.set(site + '/busy', down)
  assert.deepEqual(await told('/busy'), ['http_error', null, 'Not read. The page was answered with status 522. Open it yourself to see what visitors get, then try again.'])
  routes.set(site + '/later', () => new Response('<title>One moment</title>', { status: 202, headers: { 'Content-Type': 'text/html' } }))
  assert.match((await told('/later'))[2], /^Not read\. The page was answered with status 202\. Open it yourself/)
  routes.set(site + '/half', () => html(new ReadableStream({ start: body => body.enqueue(new TextEncoder().encode('<title>Half')), pull: body => body.error(new Error('reset')) }, { highWaterMark: 0 })))
  assert.deepEqual(await told('/half'), ['network_error', null, 'Not read. The answer broke off before the page was complete. Try again later.'])
  routes.set(site + '/robots.txt', () => new Response('User-agent: *\nDisallow: /private'))
  routes.set(site + '/open', () => to('/private'))
  assert.deepEqual(await told('/open'), ['robots_blocked', null, `Not read. The page sends visitors on to an address that the robots.txt of the website asks programs not to open: ${site}/private`])
  assert.match((await told('/private'))[2], /asks programs not to open this page\.$/)
  // A pause the server asks for is kept, so this comes last.
  routes.set(proof.file, () => new Response(null, { status: 503, headers: { 'Retry-After': '60' } }))
  await refused(/The server of www\.coffee\.example\.com asked for a pause\. Try again later\./)
})

test('a slow server and a chain of redirects end the check', async t => {
  const internet = web(t), company = owner(t)
  const { routes, opened } = internet
  await prove(t, company, internet)
  for (let i = 0; i < 9; i++) routes.set(site + '/hop' + i, () => to('/hop' + (i + 1)))
  assert.equal((await company.check(site + '/hop0')).outcome, 'redirect_limit')
  assert.ok(!opened.includes(site + '/hop6'))
  await cooldown()
  // The server sends the start of a page and then nothing. Only the time limit ends that.
  routes.set(site + '/slow', () => html(new ReadableStream({ start: body => body.enqueue(new TextEncoder().encode('<title>Slow')) })))
  const slow = await company.check(site + '/slow')
  assert.deepEqual([slow.outcome, slow.title, slow.issues], ['timeout', null, null])
  assert.match(slow.meaning, /took too long\. Open the website yourself, then try again\.$/)
  await cooldown()
  // A pause the website asks for is kept, and is not called a slow server.
  routes.set(site + '/robots.txt', () => new Response('User-agent: *\nCrawl-delay: 20'))
  const paused = await company.check(site + '/calm')
  assert.deepEqual([paused.outcome, paused.issues], ['time_limit', null])
  assert.match(paused.meaning, /asks for a pause of 20 seconds/)
  assert.ok(!opened.includes(site + '/calm'))
})

test('the next check says what is resolved, and one that read nothing settles nothing', async t => {
  const internet = web(t), company = owner(t)
  const { routes } = internet, { check, screen, ctx } = company
  const { siteId } = await prove(t, company, internet)
  const page = site + '/wholesale'
  routes.set(page, () => html('<title>Wholesale &lt;b&gt;</title><meta name="robots" content="noindex"><script>1</script><link rel="canonical" href="http://127.0.0.1/">'))
  const first = await check(page)
  assert.deepEqual(first.issues.map(issue => issue.code), ['invalid_canonical', 'noindex'])
  assert.deepEqual([first.status, first.description, first.earlier], [200, null, []])
  assert.match(first.scripts, /not seen/)
  assert.match(await screen(), /“Wholesale &lt;b&gt;”[\s\S]*asks search engines not to list it/)

  await cooldown()
  ctx.now = '2026-12-02T09:00:00.000Z'
  routes.set(page, () => new Response('', { status: 503 }))
  const unread = await check(page)
  assert.deepEqual([unread.issues, unread.earlier.map(issue => issue.state)], [null, ['unconfirmed', 'unconfirmed']])
  await cooldown()
  ctx.now = '2026-12-03T09:00:00.000Z'
  routes.set(page, () => html('<title>Wholesale</title><meta name="robots" content="noindex">'))
  const repaired = await check(page)
  assert.deepEqual(repaired.earlier.map(({ code, state, foundAt }) => [code, state, foundAt]),
    [['invalid_canonical', 'resolved', '2026-12-01T09:00:00.000Z'], ['noindex', 'open', '2026-12-01T09:00:00.000Z']])
  assert.match(await screen(), /Resolved<\/span>[\s\S]*Still there/)
  const listed = await commands['site.list'](ctx, { url: page, limit: 2 })
  assert.deepEqual(listed.checks.map(entry => entry.checkedAt), ['2026-12-03T09:00:00.000Z', '2026-12-02T09:00:00.000Z'])

  // A quotation from another address is accepted as before, with or without a proven website.
  const quoted = await observeSite(ctx, { companySite: 'https://shop.example.org/', question: 'Do you deliver?',
    fact: { source: 'https://shop.example.org/delivery', capturedAt: '2026-12-01T00:00:00Z', assertion: 'We deliver.' } })
  assert.equal(quoted.siteRead.companySite, 'https://shop.example.org/')

  assert.equal((await company.post({ remove: siteId })).status, 303)
  assert.deepEqual([(await websites(ctx)).length, company.stored()], [0, 0])
  assert.equal((await company.post({ remove: siteId })).status, 404)
  await assert.rejects(check(page), { status: 403 })
  for (let i = 0; i < siteLimit; i++) assert.equal((await company.post({ add: `https://shop${i}.example.com/` })).status, 303)
  assert.equal((await company.post({ add: 'https://more.example.com/' })).status, 409)
})

test('an agent checks a page of a website the owner has proven, and cannot prove one', async t => {
  const { routes, opened } = web(t)
  const { sql, env: { DB: db } } = await installation(t, () => nativeCommands)
  installEditor(sql)
  const people = operatorAuthPeople({ db, session: async () => null })
  let scopes = ['trowel:site:read', 'trowel:site:write']
  const door = createAgentDoor({
    seed: 'trowel', name: 'Trial', specialist: 'acquisition', origin: trowel, db, people, capabilities: [...CORE_CAPABILITIES],
    ...agentRegistry(nativeCommands, people.person, undefined, undefined, undefined, false, false, [], { pageChecks: true }),
    localCredentials: async () => ({ sponsor: { id: 'editor' }, agent: { id: 'reader', name: 'Reader' }, scopes }),
    currentScopes: async () => scopes,
  })
  const rpc = async (method, params = {}) => (await door.handle(new Request(trowel + '/mcp', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }) }))).json()
  const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result
  const names = (await rpc('tools/list')).result.tools.map(tool => tool.name)
  assert.deepEqual(names, ['trowel.site.check_page', 'trowel.site.list'])
  // Where no page can be opened, that is the reason, and not the missing proof.
  await assert.rejects(siteTools['site.check_page'].summary({ url: site + '/' }, { db, pageChecks: false }), /trial copy/)

  const ask = (url, key = crypto.randomUUID()) => call('trowel.site.check_page', { url, idempotency_key: key })
  const refused = await ask(site + '/')
  assert.equal(refused._meta['com.runeditrun/error'].code, 'forbidden')
  assert.match(JSON.stringify(refused), /\/app\/checks/)
  assert.deepEqual(opened, [])

  sql.prepare("INSERT INTO trowel_sites VALUES('site',?,'/',?,?,'proof-text','2026-12-01T00:00:00Z','owner','2026-12-01T00:00:00Z','owner')").run(site, site + '/', site + '/')
  routes.set(site + '/.well-known/trowel-verification/site.txt', () => new Response('proof-text'))
  routes.set(site + '/', () => html('<title>Coffee</title><h1>Coffee</h1>'))
  const key = crypto.randomUUID(), result = await ask(site + '/', key)
  assert.equal(result.isError, false, JSON.stringify(result))
  assert.match(JSON.stringify(result), /Coffee/)
  const before = opened.length
  await ask(site + '/', key)
  assert.equal(opened.length, before)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM trowel_site_audits').get().n, 1)
  assert.match(JSON.stringify(await call('trowel.site.list')), /canCheck/)
  scopes = ['trowel:site:read']
  assert.deepEqual((await rpc('tools/list')).result.tools.map(tool => tool.name), ['trowel.site.list'])
})
