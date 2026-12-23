import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { step, worker } from './hosted-worker.mjs'
import { autonomousPolicy } from './agent-signing.mjs'
import { camera, screenshot, web } from './pictures.mjs'

const words = async response => Buffer.from(await response.arrayBuffer()).toString('latin1')

async function company(t) {
  const site = await worker(t, undefined, undefined, { fixturePreparation: true })
  const { call, request, origin, cookie } = site
  const { id: observationId } = await call('search.snapshot_import', step('search.snapshot_import'))
  const propose = async (previous, extra) => (await call('change.propose', { ...step('change.propose'), observationId, previous: previous?.revision ?? null, ...extra })).revision
  const publish = async (revision, expected = null) => {
    const page = await call('release.publish', { revisionId: revision.id, expected, operation: revision.id })
    assert.equal((await call('release.verify', { releaseId: page.id })).outcome, 'verified')
    return page
  }
  const open = async path => {
    const response = await request(origin + path, { headers: { cookie } })
    assert.equal(response.status, 200, path)
    return response.text()
  }
  const send = async (fields, headers = { origin, cookie }) => {
    const form = new FormData()
    for (const [name, value] of Object.entries(fields)) form.append(name, typeof value === 'string' ? value : new File([value], 'photo.jpg', { type: 'image/jpeg' }))
    const encoded = new Request(origin, { method: 'POST', body: form })
    return request(origin + '/app/look', { method: 'POST', redirect: 'manual', headers: { ...headers, 'Content-Type': encoded.headers.get('Content-Type') }, body: await encoded.arrayBuffer() })
  }
  return { ...site, propose, publish, open, send }
}

test('the owner chooses a look on one screen, sees it in the preview and publishes it', async t => {
  const { call, request, origin, cookie, propose, publish, open, send } = await company(t)
  const first = await propose(null), plain = await publish(first)
  // Each visit gets a number of its own for its form.
  const visit = async url => (await (await request(url)).text()).replace(/(name="request" value=")[^"]+/, '$1')
  const before = await visit(plain.url)
  assert.doesNotMatch(before, /<img|class="logo"/)

  const choice = { do: 'save', version: '0', colour: '#FFF3B0', logo: Buffer.from(screenshot, 'base64'), logoAlt: 'Harbour Bakes', logoOn: 'light',
    photo: Buffer.from(camera, 'base64'), photoAlt: 'A loaf on a table', photoStandard: 'on' }
  // Nobody else changes it: no session, and no form on another site.
  assert.notEqual((await send(choice, { origin })).headers.get('location'), '/app/look?saved')
  assert.equal((await send(choice, { origin: 'https://other.example.org', cookie })).status, 403)
  assert.equal((await call('page.look', {})).version, 0)
  const saved = await send(choice)
  assert.equal(saved.status, 303, await saved.text())
  assert.equal(saved.headers.get('location'), '/app/look?saved')

  // The agent reads the same look, and the screen says the same about the colour.
  const look = await call('page.look', {})
  assert.deepEqual([look.version, look.colour, look.logo.alt, look.photos.map(({ alt }) => alt)], [1, '#FFF3B0', 'Harbour Bakes', ['A loaf on a table']])
  assert.equal(look.colourChanged, true)
  assert.ok(look.contrast.every(({ ratio, needs }) => ratio >= needs))
  const screen = await open('/app/look')
  for (const note of look.colourNotes) assert.ok(screen.includes(note), note)
  assert.equal(await visit(plain.url), before, 'a published page keeps its bytes')

  const picture = '/picture/' + look.photos[0].id
  assert.equal((await request(origin + picture)).status, 404)
  const made = await send({ do: 'page', revision: first.id, ownHeading: 'Welcome to Harbour Bakes', photo: look.photos[0].id })
  assert.equal(made.status, 303, await made.text())
  const id = new URL(made.headers.get('location'), origin).searchParams.get('revision')
  const preview = await open('/app/preview/' + id)
  assert.ok(preview.includes('<h1>Welcome to Harbour Bakes</h1>') && preview.includes('src="data:image/jpeg;base64,'))
  assert.equal((await request(origin + picture)).status, 404, 'a private version makes no picture public')

  const page = await publish({ id }, plain.id)
  const html = await (await request(page.url)).text()
  assert.ok(html.includes('src="' + picture + '"') && html.includes('<h1>Welcome to Harbour Bakes</h1>'))
  const shown = await request(origin + picture)
  assert.deepEqual([shown.status, shown.headers.get('content-type'), shown.headers.get('x-content-type-options')], [200, 'image/jpeg', 'nosniff'])
  assert.doesNotMatch(await words(shown), /SECRET|2026:01|Exif/)

  // The answer to a request comes in the same look, and the picture stays while the page shows it.
  const body = new URLSearchParams({ release: page.id, request: html.match(/name="request" value="([^"]+)"/)[1], email: 'ana@example.org', consent: 'on' })
  const thanks = await (await request(origin + '/lead/' + page.revision, { method: 'POST', headers: { origin }, body })).text()
  assert.ok(thanks.includes('Request received') && thanks.includes('/picture/' + look.logo.id))
  assert.equal((await send({ do: 'erase', id: look.photos[0].id })).status, 409)
  await call('release.rollback', { releaseId: plain.id, expected: page.id, operation: randomUUID() })
  // The restored page differs only in the release its form names.
  const release = /(name="release" value=")[^"]+/
  assert.equal((await visit(plain.url)).replace(release, '$1'), before.replace(release, '$1'))
  assert.equal((await send({ do: 'erase', id: look.photos[0].id })).headers.get('location'), '/app/look?erased')
  assert.equal((await request(origin + picture)).status, 404)
})

test('an agent changes the look, and whoever approves it reads what changes', async t => {
  const { call, request, origin, cookie, adopt, database, propose, publish } = await company(t)
  const set = { version: 0, colour: '#14284F', photos: [{ data: web, alt: 'Rolls in a basket', standard: true }] }
  assert.match(await call('page.set_look', { ...set, photos: [{ data: Buffer.from('GIF89a' + ' '.repeat(40)).toString('base64'), alt: 'x' }] }, 'invalid_arguments'), /PNG, JPEG or WebP/)
  const policy = autonomousPolicy()
  policy.rules.push({ id: 'asks', class: 'sensitive', do: 'approval', approver: ['person:owner'], wait: 'PT1H' })
  await adopt(policy)
  const key = randomUUID(), id = await call('page.set_look', { ...set, idempotency_key: key }, 'approval_required')
  const path = '/agents/api/approvals/' + id
  const { approval } = await (await request(origin + path, { headers: { cookie } })).json()
  assert.ok(approval.summary.items.some(item => /New photo “Rolls in a basket” · WEBP, 24 × 16 pixels/.test(item)), JSON.stringify(approval.summary))
  assert.ok(approval.summary.items.includes('No published page changes. New page versions take this look.'))
  const yes = await request(origin + path + '/approve', { method: 'POST', headers: { origin, cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: approval.revision, summary_sha256: approval.summary_sha256 }) })
  assert.equal(yes.status, 200, await yes.text())
  await call('page.set_look', { ...set, idempotency_key: key })
  // The call and its answer keep nothing of the picture as it was sent.
  const db = await database(), rows = JSON.stringify([(await db.prepare('SELECT * FROM agent_door_approvals').all()).results, (await db.prepare('SELECT * FROM agent_door_calls').all()).results])
  assert.equal(rows.includes(web.slice(0, 60)), false)
  await adopt(autonomousPolicy())
  const look = await call('page.look', {})
  assert.deepEqual([look.version, look.colour, look.colourChanged, look.photos[0].alt], [1, '#14284F', false, 'Rolls in a basket'])

  const page = await publish(await propose(null, { ownHeading: 'Welcome to Harbour Bakes', photos: [look.photos[0].id] }))
  const html = await (await request(page.url)).text()
  assert.ok(html.includes('<h1>Welcome to Harbour Bakes</h1>') && html.includes('/picture/' + look.photos[0].id) && html.includes('#14284F'))
  assert.doesNotMatch(await words(await request(origin + '/picture/' + look.photos[0].id)), /SECRET|2026:01|EXIF|XMP/)
  assert.equal((await call('page.look', {})).pages.find(row => row.slug === page.url.split('/').at(-1)).hasThisLook, true)
})
