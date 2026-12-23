import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { commands, verified } from '../src/trowel/sites/index.ts'

const origin = 'https://site.example.com'
const migration = readFileSync(new URL('../migrations/core/0022_sites.sql', import.meta.url), 'utf8')

function setup(t) {
  const sqlite = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  sqlite.exec(migration)
  t.after(() => sqlite.close())
  const ctx = {
    origin: 'https://trowel.example.com', now: '2026-12-01T01:02:03Z', actor: 'operator',
    db: {
      prepare(sql) {
        const statement = sqlite.prepare(sql)
        return {
          bind(...params) {
            return {
              first: async () => statement.get(...params) ?? null,
              run: async () => statement.run(...params),
            }
          },
        }
      },
    },
  }
  const urls = []
  const routes = new Map()
  const unexpected = []
  t.after(() => assert.deepEqual(unexpected, []))
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    // Every address is looked up before it is opened. Here all names lead to one public address.
    if (new URL(url).hostname === 'cloudflare-dns.com') {
      return Response.json({ Status: 0, Answer: new URL(url).searchParams.get('type') === 'A' ? [{ type: 1, data: '93.184.216.34' }] : [] })
    }
    urls.push(url)
    assert.equal(options.redirect, 'manual')
    assert.equal(options.cache, 'no-store')
    const headers = new Headers(options.headers)
    assert.equal(headers.has('cookie'), false)
    assert.equal(headers.has('authorization'), false)
    const route = routes.get(url)
    if (!route) {
      unexpected.push(url)
      throw new Error('Unexpected URL in test')
    }
    return route()
  })
  return { ctx, sqlite, urls, routes, call: (command, input) => commands['site.' + command](ctx, input) }
}

function html(body, headers = {}) {
  return new Response(body, { headers: { 'Content-Type': 'text/html', ...headers } })
}

const redirect = location => new Response(null, { status: 302, headers: { location } })
const cooldown = () => delay(225)

test('ownership is proved at the exact origin and only grants the declared path', async t => {
  const { ctx, urls, routes, call } = setup(t)
  for (const url of [
    'http://site.example.com/', 'https://site.example.com:8443/', 'https://@site.example.com/',
    'https://127.1/', 'https://0x7f000001/', 'https://[::1]/', 'https://machine.local/',
    'https://singlelabel/', 'https://127.0.0.1.nip.io.local/', 'https://site.example.com/docs/%252fsecret',
    'https://site.example.com/docs/%c0%afsecret', 'https://site.example.com/docs/%EF%BC%8Fsecret',
  ]) {
    await assert.rejects(call('register', { url }), { status: 400 })
    assert.equal(await verified(ctx, url), false)
  }
  await assert.rejects(call('register', { url: origin, scope: '//foreign.example.com/' }), { status: 400 })

  const observed = 'https://SITE.example.com/'
  const site = await call('register', { url: observed, scope: '/docs/' })
  const { siteId, verification } = site
  assert.equal(site.observedUrl, observed)
  assert.equal(site.entryUrl, origin + '/docs/')
  assert.equal((await call('register', { url: origin, scope: '/docs' })).siteId, siteId)
  await assert.rejects(call('crawl', { siteId }), { status: 403 })
  assert.equal(await verified(ctx, origin + '/docs'), false)
  assert.deepEqual(urls, [])

  routes.set(verification.url, () => redirect('https://foreign.example.com/proof'))
  const rejected = await call('verify', { siteId })
  assert.equal(rejected.verified, false)
  assert.deepEqual(urls, [verification.url])
  await cooldown()

  routes.set(verification.url, () => new Response(verification.token + '\n'))
  assert.equal((await call('verify', { siteId })).verification.verifiedBy, ctx.actor)
  for (const path of ['/docs', '/docs/', '/docs/topic?one=1#paragraph']) {
    assert.equal(await verified(ctx, origin + path), true)
  }
  for (const url of [origin, origin + '/docset', origin + '/docs/../outside', 'https://sub.site.example.com/docs/']) {
    assert.equal(await verified(ctx, url), false)
  }
})

test('scoped audit saves live findings and verifies resolutions against fresh responses', async t => {
  const { ctx, sqlite, urls, routes, call } = setup(t)
  const site = await call('register', { url: origin + '/', scope: '/docs/' })
  const { siteId, verification } = site
  routes.set(verification.url, () => new Response(verification.token))
  await call('verify', { siteId })
  await cooldown()

  const at = path => origin + '/docs/' + path
  routes.set(origin + '/robots.txt', () => new Response([
    'User-agent: *', 'Disallow: /docs/', 'User-agent: TrowelAudit', 'Disallow: /docs/private*',
    'Allow: /docs/private-ok$', 'Sitemap: https://foreign.example.com/map.xml', 'Sitemap: ' + at('map.xml'),
  ].join('\n')))
  routes.set(at('map.xml'), () => new Response(
    '<sitemapindex><sitemap><loc>' + at('pages.xml') + '</loc></sitemap></sitemapindex>',
  ))
  routes.set(at('pages.xml'), () => new Response(
    '<urlset><url><loc>' + at('mapped?x=1&amp;y=2') + '</loc></url><url><loc>' + origin + '/outside</loc></url></urlset>',
  ))
  routes.set(at('mapped?x=1&y=2'), () => html('<title>From sitemap</title>', { 'X-Robots-Tag': 'googlebot: noindex' }))
  routes.set(at('private-ok'), () => html('<h1>Allowed by robots</h1>'))
  routes.set(at('protected'), () => new Response('Protected', { status: 401 }))
  routes.set(at('a'), () => redirect('b'))
  routes.set(at('b'), () => redirect('a'))
  routes.set(at('gone'), () => new Response(null, { status: 404 }))
  routes.set(at('off'), () => redirect('/docs/../outside'))
  routes.set(at('local'), () => redirect('https://169.254.169.254/'))
  routes.set(at('foreign'), () => redirect('https://foreign.example.com/docs/'))

  const links = paths => paths.map(path => '<a href="' + path + '">Link</a>').join('')
  routes.set(at(''), () => html([
    '<title>Guide &amp; API</title><meta name="description" content="Public docs"><h1>Guide</h1>',
    '<link rel="canonical" href="./"><meta name="robots" content="noindex, follow">',
    '<script type="application/ld+json">{bad}</script><script src="/app.js"></script>',
    links(['a', 'gone', 'private', 'private-ok', 'protected', 'off', 'local', 'foreign', '/docset']),
  ].join(''), { Link: '<' + at('another') + '>; rel="canonical"' }))

  const run = await call('crawl', { siteId, requestId: 'original' })
  const home = run.pages.find(page => page.requestedUrl === at(''))
  assert.equal(run.actor, ctx.actor)
  assert.equal(home.evidence.html.title, 'Guide & API')
  assert.equal(home.evidence.html.description, 'Public docs')
  assert.equal(home.evidence.html.headings[0], 1)
  assert.equal(home.render, 'javascript_unrendered')
  assert.equal(home.indexState, 'unknown')
  assert.ok(home.evidence.canonicals.some(item => item.observed === './' && item.url === at('')))
  for (const code of ['redirect_loop', 'missing_url', 'broken_internal_link', 'conflicting_canonical', 'noindex', 'invalid_structured_data']) {
    assert.ok(run.issues.some(issue => issue.code === code && issue.evidence && issue.scope.scope === '/docs'))
  }
  const page = path => run.pages.find(sample => sample.requestedUrl === at(path))
  assert.equal(page('private').outcome, 'robots_blocked')
  assert.equal(page('protected').outcome, 'protected')
  assert.equal(page('off').outcome, 'outside_scope')
  assert.equal(page('local').outcome, 'invalid_redirect')
  assert.equal(page('foreign').outcome, 'outside_scope')
  assert.equal(page('mapped?x=1&y=2').source, 'sitemap')
  assert.ok(run.issues.some(issue => issue.url === at('mapped?x=1&y=2') &&
    issue.code === 'noindex' && issue.method === 'http_headers'))
  assert.ok(run.skips.some(item => item.url === origin + '/docset' && item.reason === 'outside_scope'))
  assert.ok(run.skips.some(item => item.kind === 'sitemap' && item.url === 'https://foreign.example.com/map.xml'))
  assert.ok(urls.every(url => url === origin + '/robots.txt' || url === verification.url || url.startsWith(at(''))))
  assert.equal(urls.includes(at('private')), false)
  assert.ok(urls.includes(at('private-ok')))

  const baselineFetches = urls.length
  assert.deepEqual(await call('crawl', { siteId, requestId: 'original' }), run)
  assert.equal(urls.length, baselineFetches)
  await assert.rejects(call('crawl', { siteId, requestId: 'original', url: at('gone') }), { status: 409 })
  await assert.rejects(call('crawl', { siteId, url: origin + '/docset' }), { status: 400 })

  await cooldown()
  routes.set(at(''), () => html('<title>Guide</title><link rel="canonical" href="./">' + links(['gone'])))
  routes.set(at('a'), () => html('<title>Loop repaired</title>'))
  routes.set(at('gone'), () => html('<title>Destination restored</title>'))
  routes.set(at('mapped?x=1&y=2'), () => html('<title>From sitemap</title>'))
  const recheck = await call('crawl', { siteId, recheck: run.auditId })
  assert.equal(recheck.recheck.issues.length, run.issues.length)
  assert.ok(recheck.recheck.issues.every(result => result.outcome === 'resolved'))
  assert.equal(recheck.sitemaps.length, 0)
  const row = sqlite.prepare('SELECT receipt_json FROM trowel_site_audits WHERE id = ?').get(run.auditId)
  assert.equal(JSON.parse(row.receipt_json).issues.length, run.issues.length)

  await cooldown()
  const beforeDenial = urls.length
  routes.set(origin + '/robots.txt', () => new Response(null, { status: 403 }))
  const blocked = await call('crawl', { siteId, recheck: run.auditId, url: at('') })
  assert.equal(blocked.robots.state, 'protected')
  assert.equal(blocked.pages[0].outcome, 'robots_unavailable')
  assert.ok(blocked.recheck.issues.length > 0)
  assert.ok(blocked.recheck.issues.every(result => result.outcome === 'unconfirmed'))
  assert.deepEqual(urls.slice(beforeDenial), [origin + '/robots.txt'])
})

test('an origin lease bounds concurrent work across independently registered scopes', async t => {
  const { urls, routes, call } = setup(t)
  const first = await call('register', { url: origin + '/first/' })
  const second = await call('register', { url: origin + '/second/' })
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  routes.set(first.verification.url, () => {
    entered.resolve()
    return release.promise
  })
  const verifying = call('verify', { siteId: first.siteId })
  try {
    await entered.promise
    await assert.rejects(call('verify', { siteId: second.siteId }), { status: 429 })
    assert.deepEqual(urls, [first.verification.url])
  } finally {
    release.resolve(new Response(first.verification.token))
    assert.equal((await verifying).verified, true)
  }
})
