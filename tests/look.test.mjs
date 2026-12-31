import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { createPortability, readArchive } from '@runeditrun/rer/modules/portability'
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history'
import { portabilityPolicy } from '../scripts/installer/portability.mjs'
import { store } from './store.mjs'
import * as samples from './pictures.mjs'
import { origin, plainPages, revisionOf } from './look-samples.mjs'
import { visitor } from './visitor.mjs'
import { app } from '../src/trowel/app.ts'
import { commands } from '../src/trowel/look/index.ts'
import { colourChanges, colourNotes, contrast, contrasts, palette, readColour } from '../src/trowel/look/colour.ts'
import { checkOwnHeading } from '../src/trowel/look/heading.ts'
import { cleanPicture, pictureLimit } from '../src/trowel/look/picture.ts'
import { companyLook, erasePicture, olderPictures, pageLook, pictureResponse, planLook, saveLook, storedPicture, withPictures } from '../src/trowel/look/store.ts'
import { pageAddress } from '../src/trowel/pages/address.ts'
import { diff, renderPage } from '../src/trowel/pages/index.ts'
import { receivedPage } from '../src/trowel/pages/render.ts'
import { publish, verify } from '../src/trowel/publishing.ts'
import { publicPage } from '../src/trowel/public.ts'
import { digest } from '../src/trowel/revisions.ts'

const bytes = name => new Uint8Array(Buffer.from(samples[name], 'base64'))
const joined = (...parts) => new Uint8Array(Buffer.concat(parts.map(part => Buffer.from(part))))
const chunk = (name, body) => {
  const named = Buffer.concat([Buffer.from(name), body]), out = Buffer.alloc(named.length + 8)
  out.writeUInt32BE(body.length, 0)
  named.copy(out, 4)
  out.writeUInt32BE(crc32(named), named.length + 4)
  return out
}
// A picture of noise, which nothing makes smaller.
function png(width, height, extra = []) {
  const rows = Buffer.alloc(height * (width * 3 + 1))
  let seed = width * 31 + height
  for (let i = 0; i < rows.length; i++) rows[i] = i % (width * 3 + 1) ? (seed = seed * 1103515245 + 12345 & 0x7fffffff) >> 16 : 0
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8)
  return joined(Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), ...extra, chunk('IDAT', deflateSync(rows, { level: 0 })), chunk('IEND', Buffer.alloc(0)))
}
const now = '2026-02-01T10:00:00.000Z'
function setup(t) {
  const db = store()
  t.after(() => db.close())
  return { db, actor: 'owner', origin, now }
}
async function saved(ctx, change = {}, id = 'page-one', previous = null) {
  const page = { ...revisionOf({}, {}, previous, pageLook(await companyLook(ctx.db), change.photos, previous)), ...change.page, id }
  const html = renderPage(page, origin)
  await ctx.db.prepare('INSERT INTO tw_revisions(id,slug,body,html,digest) VALUES(?,?,?,?,?)').bind(id, page.slug, JSON.stringify(page), html, await digest(html)).run()
  return page
}
const read = (ctx, id, owner) => pictureResponse(ctx.db, new Request(origin + '/picture/' + id), id, owner)

test('a page without a look keeps the exact bytes it had before looks existed', () => {
  // Taken from the version before. Change them only with a deliberate change to Trowel's own design.
  assert.deepEqual(Object.fromEntries(Object.entries(plainPages()).map(([name, page]) => [name, createHash('sha256').update(renderPage(page, origin)).digest('hex')])), {
    form: 'e05efd63b9a1051cc23f9c126ad50dc38d595491b95bd1718f4712e47f20e0a2',
    asks: '46a49fea40cd15f46236f5da6c6e327d64e9a98894df433a4acb6d33c3f34b6d',
    link: '479c75bc9a24838cd190d0dd5bf8cb645b9a70aad407c9904ad0d7ece7446f8b',
  })
  const { form } = plainPages(), html = renderPage(form, origin)
  // Neither does a look with nothing in it change one.
  assert.equal(renderPage({ ...form, look: { colour: null, logo: null, photos: [], own: true } }, origin), html)
  assert.equal(pageLook({ version: 3, colour: null, logo: null, photos: [] }, undefined, null), undefined)
  assert.equal('look' in form || 'ownHeading' in form, false)
})

test('text stays readable on every colour, and every change is said', () => {
  const steps = [0, 17, 51, 85, 102, 119, 128, 153, 187, 204, 238, 255]
  const hex = value => value.toString(16).padStart(2, '0').toUpperCase()
  for (const r of steps) for (const g of steps) for (const b of steps) {
    const colour = '#' + hex(r) + hex(g) + hex(b), p = palette(colour)
    assert.equal(p.colour, colour)
    for (const pair of contrasts(p)) assert.ok(contrast(pair.text, pair.background) >= pair.needs, colour + ' ' + JSON.stringify(pair))
    const changes = colourChanges(p).join(' ')
    assert.equal(changes.includes('darker shade'), p.ink !== colour, colour)
    assert.equal(changes.includes('White text on'), p.onColour !== '#FFFFFF', colour)
    assert.equal(changes.includes('thin line'), p.outline !== null, colour)
  }
  assert.equal(contrast('#000000', '#FFFFFF'), 21)
  assert.deepEqual(colourNotes('#14284F'), ['#14284F fills the box with the button or form, exactly as chosen.', 'Nothing had to be changed: text is readable everywhere the colour is used.'])
  assert.equal(colourNotes('#FFF3B0').length, 4)
  assert.deepEqual(colourNotes(null), [])
  assert.equal(readColour('#ffb000'), '#FFB000')
  for (const wrong of ['ffb000', '#fb0', 'red', '#ffb00g', '#ffb000;}', 7]) assert.throws(() => readColour(wrong), { status: 400 })
  // The page states the checked colours.
  const html = renderPage({ ...revisionOf(), look: { colour: '#FFF3B0', logo: null, photos: [] } }, origin), p = palette('#FFF3B0')
  for (const rule of [`--fir: ${p.ink}`, `background: ${p.colour};`, `color: ${p.onColour};`, `background: ${p.button}; color: ${p.buttonText};`]) assert.ok(html.includes(rule), rule)
})

test('a picture is stored without place, device, time and notes, and stands upright', () => {
  for (const name of ['camera', 'turned', 'screenshot', 'web']) {
    const original = bytes(name), after = joined(original, 'SECRETTAIL')
    assert.match(Buffer.from(original).toString('latin1'), /SECRET|2026:01:02/)
    for (const picture of [cleanPicture(original), cleanPicture(after)]) {
      const text = Buffer.from(picture.body).toString('latin1')
      assert.doesNotMatch(text, /SECRET|2026:01|GPS|xmp|http/i, name)
      assert.deepEqual([picture.width, picture.height], name === 'turned' ? [16, 24] : [24, 16])
      // What is stored is a picture again, and cleaning it changes nothing more.
      assert.deepEqual(cleanPicture(picture.body), picture)
    }
  }
  // The only thing left of the camera's note is which way is up.
  const upright = Buffer.from(cleanPicture(bytes('camera')).body), turned = Buffer.from(cleanPicture(bytes('turned')).body)
  assert.equal(upright.includes('Exif'), false)
  assert.equal(turned.subarray(turned.indexOf('Exif') + 6, turned.indexOf('Exif') + 32).toString('hex'), '4d4d002a0000000800010112000300000001000600000000' + '0000')
  const time = png(20, 20, [chunk('tIME', Buffer.from([7, 234, 1, 2, 3, 4, 5])), chunk('zTXt', Buffer.from('SECRET')), chunk('iCCP', Buffer.from('SECRET'))])
  assert.deepEqual(cleanPicture(time).body, png(20, 20))
})

test('only a whole, still and reasonable picture is taken', () => {
  const camera = bytes('camera'), sideways = Buffer.from('4d4d002a000000080001011200030000000100060000000000 00'.replace(' ', ''), 'hex')
  const refused = {
    'nothing': new Uint8Array(), 'svg': new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'gif': new TextEncoder().encode('GIF89a' + ' '.repeat(40)),
    'half a photo': camera.slice(0, camera.length - 20), 'half a png': png(20, 20).slice(0, 200), 'a moving picture': bytes('moving'), 'a cut web picture': bytes('web').slice(0, 60),
    'too small': png(15, 40), 'too wide': png(4097, 16), 'sideways png': png(20, 20, [chunk('eXIf', sideways)]),
  }
  for (const [name, picture] of Object.entries(refused)) assert.throws(() => cleanPicture(picture), { status: 400 }, name)
  assert.throws(() => cleanPicture(refused['a moving picture']), /moves/)
  assert.throws(() => cleanPicture(refused['sideways png']), /on its side/)
  assert.throws(() => cleanPicture(refused['too wide']), /4097 × 16/)
  const broken = png(20, 20)
  broken[60] ^= 1
  assert.throws(() => cleanPicture(broken), /damaged/)
  assert.throws(() => cleanPicture(new Uint8Array(pictureLimit + 1)), { status: 413 })
  // Any change to a file is a picture or a refusal, never an error nobody can read.
  for (const name of ['camera', 'turned', 'screenshot', 'web']) for (let i = 0; i < bytes(name).length; i++) for (const value of [0, 0xff]) {
    const changed = bytes(name)
    changed[i] = value
    try { cleanPicture(changed) } catch (error) { assert.ok(error.status, name + ' ' + i + ' ' + error) }
  }
})

test('a heading in the company’s own words can greet and invite, and cannot promise', async () => {
  for (const heading of ['Bread that tastes like Sunday', 'Welcome to Harbour Bakes', 'Come in, the oven is warm']) assert.equal(checkOwnHeading(heading), heading)
  for (const heading of ['Bread for 5 euros', 'Free delivery', 'The cheapest bread in town', 'We guarantee fresh bread', 'Now 20% off', 'Two\nlines']) {
    assert.throws(() => checkOwnHeading(heading), { status: 400 }, heading)
  }
  const own = revisionOf({ ownHeading: 'Welcome to Harbour Bakes' })
  const html = renderPage(own, origin)
  assert.ok(html.includes('<h1>Welcome to Harbour Bakes</h1>'))
  assert.ok(html.includes('<title>Welcome to Harbour Bakes</title>'))
  const { check } = diff(null, own)
  assert.deepEqual([check.heading, check.title], ['Welcome to Harbour Bakes', 'Welcome to Harbour Bakes'])
  // A title somebody chose stays, and so does the page of a version saved before the tab took the heading.
  const titled = revisionOf({ ownHeading: 'Welcome to Harbour Bakes', copy: { ...own.copy, title: 'Looking for bread for a wedding?' } })
  assert.ok(renderPage(titled, origin).includes('<title>Looking for bread for a wedding?</title>'))
  const { tabTitle: _, ...older } = own
  assert.ok(renderPage(older, origin).includes('<title>Bread for a wedding?</title>'))
  assert.equal(revisionOf({ previous: older.id }, {}, older).tabTitle, 'Welcome to Harbour Bakes')
  // It stays with the page until somebody changes it.
  assert.equal(revisionOf({ previous: own.id }, {}, own).ownHeading, 'Welcome to Harbour Bakes')
  assert.equal('ownHeading' in revisionOf({ previous: own.id, ownHeading: null }, {}, own), false)
  assert.equal('ownHeading' in revisionOf({ ownHeading: 'Bread for a wedding?' }), false)
  assert.throws(() => revisionOf({ ownHeading: '<b>Hello</b>' }), { status: 400 })
  // The sourced heading can use the same greeting.
  assert.equal(revisionOf({ copy: { ...own.copy, heading: 'Welcome to Harbour Bakes' } }).copy.heading, 'Welcome to Harbour Bakes')
})

test('a look is saved in versions, and a picture becomes public with the page that shows it', async t => {
  const ctx = setup(t)
  const first = await saveLook(ctx, { version: 0, colour: '#14284f', logo: { data: bytes('screenshot'), alt: 'Harbour Bakes' },
    photos: [{ data: bytes('camera'), alt: 'A loaf on a table', standard: true }] })
  const [photo] = first.photos, { logo } = first
  assert.equal(first.version, 1)
  assert.equal(first.colour, '#14284F')
  assert.deepEqual({ ...logo, id: '' }, { id: '', type: 'image/png', width: 24, height: 16, bytes: cleanPicture(bytes('screenshot')).body.length, alt: 'Harbour Bakes', on: 'light' })
  assert.equal(photo.id, createHash('sha256').update(cleanPicture(bytes('camera')).body).digest('hex'))
  assert.deepEqual(await companyLook(ctx.db), first)
  // Saving the same again is no new version, and an older screen cannot undo a newer change.
  assert.deepEqual(await saveLook(ctx, { version: 1, colour: '#14284F' }), first)
  await assert.rejects(saveLook(ctx, { version: 0, colour: null }), { status: 409 })
  const page = await saved(ctx)
  assert.deepEqual(page.look, { colour: '#14284F', logo, photos: [{ ...photo, standard: undefined }].map(({ standard: _, ...rest }) => rest) })
  const html = renderPage(page, origin)
  assert.ok(html.includes(`<div class="logo"><img src="/picture/${logo.id}" alt="Harbour Bakes" width="24" height="16"></div>`))
  assert.ok(html.includes(`<div class="photo"><img src="/picture/${photo.id}" alt="A loaf on a table" width="24" height="16"></div>`))
  // Private until it is published. The owner sees it, and the private preview carries it inside.
  for (const { id } of [logo, photo]) {
    assert.equal((await read(ctx, id)).status, 404)
    const own = await read(ctx, id, true)
    assert.deepEqual([own.status, own.headers.get('Cache-Control')], [200, 'private, no-store'])
  }
  const preview = await withPictures(ctx, html, page)
  assert.equal(preview.includes('/picture/'), false)
  assert.equal(preview.match(/src="data:image\/(?:png|jpeg);base64,/g).length, 2)
  const release = await publish(ctx, { revisionId: page.id, expected: null, operation: 'one' }, 'publish')
  const shown = await read(ctx, photo.id)
  assert.equal(shown.status, 200)
  for (const [name, value] of [['Content-Type', 'image/jpeg'], ['X-Content-Type-Options', 'nosniff'], ['Cache-Control', 'public, max-age=31536000, immutable']]) assert.equal(shown.headers.get(name), value)
  assert.deepEqual(new Uint8Array(await shown.arrayBuffer()), cleanPicture(bytes('camera')).body)
  assert.equal((await pictureResponse(ctx.db, new Request(origin + '/picture/' + photo.id, { method: 'POST' }), photo.id)).status, 405)
  assert.equal(await (await pictureResponse(ctx.db, new Request(origin + '/picture/' + photo.id, { method: 'HEAD' }), photo.id)).text(), '')
  t.mock.method(globalThis, 'fetch', async (url, init) => publicPage(ctx, new Request(url, visitor(init))))
  assert.equal((await verify(ctx, { releaseId: release.id })).outcome, 'verified')
  assert.equal(release.digest, await digest(html))
  // Results in the menu leads to the counts of each live page, for an editor too.
  for (const role of ['owner', 'editor']) {
    const results = await (await app(ctx, new Request(origin + '/app/results'), 'Harbour Bakes', role)).text()
    assert.ok(results.includes('<a href="/app/results" aria-current="page">Results</a>') && results.includes(`href="/app?revision=${page.id}&amp;tab=results"`))
    assert.equal(results.includes('href="/app/requests"'), role === 'owner')
  }
  // A new look changes no page. The next version of the page takes it.
  const second = await saveLook({ ...ctx, now: '2026-02-02T10:00:00.000Z' }, { version: 1, colour: null, logo: null, photos: [] })
  assert.deepEqual(second, { version: 2, colour: null, logo: null, photos: [] })
  assert.equal((await verify(ctx, { releaseId: release.id })).outcome, 'verified')
  assert.equal((await read(ctx, photo.id)).status, 200)
  const next = await saved(ctx, {}, 'page-two', page)
  assert.equal(next.look, undefined)
  const plain = await publish(ctx, { revisionId: next.id, expected: release.id, operation: 'two' }, 'publish')
  const back = await publish(ctx, { releaseId: release.id, expected: plain.id, operation: 'three' }, 'rollback')
  assert.equal(back.digest, release.digest)
  assert.equal((await verify(ctx, { releaseId: back.id })).outcome, 'verified')
})

test('the owner’s screen and an agent reach the same look, and an editor cannot change it', async t => {
  const agent = setup(t), owner = setup(t)
  const send = (ctx, fields, role = 'owner', from = origin) => {
    const body = new FormData()
    for (const [name, value] of Object.entries(fields)) body.append(name, typeof value === 'string' ? value : new File([value], 'file'))
    return app(ctx, new Request(origin + '/app/look', { method: 'POST', headers: { Origin: from }, body }), 'Harbour Bakes', role)
  }
  const fields = { do: 'save', version: '0', colour: '#fff3b0', logo: bytes('web'), logoAlt: 'Harbour Bakes', logoOn: 'colour', photo: bytes('camera'), photoAlt: 'A loaf', photoStandard: 'on' }
  await assert.rejects(send(owner, fields, 'editor'), { status: 403 })
  await assert.rejects(send(owner, fields, 'owner', 'https://other.example.org'), { status: 403 })
  await assert.rejects(app(owner, new Request(origin + '/app/look'), 'Harbour Bakes', 'editor'), { status: 403 })
  assert.equal((await companyLook(owner.db)).version, 0)
  assert.equal((await send(owner, fields)).headers.get('Location'), '/app/look?saved')
  const told = await commands['page.set_look'](agent, { version: 0, colour: '#FFF3B0', logo: { data: samples.web, alt: 'Harbour Bakes', on: 'colour' },
    photos: [{ data: samples.camera, alt: 'A loaf', standard: true }] })
  assert.deepEqual(await companyLook(owner.db), await companyLook(agent.db))
  // Both are told the same about what was changed for the colour.
  const screen = await (await app(owner, new Request(origin + '/app/look'), 'Harbour Bakes', 'owner')).text()
  for (const note of told.colourNotes) assert.ok(screen.includes(note), note)
  assert.equal(told.colourChanged, true)
  // A mistake is said in a plain sentence, saves nothing and keeps what was typed.
  for (const [change, says, status] of [[{ photo: new TextEncoder().encode('GIF89a' + ' '.repeat(40)) }, 'Choose a PNG, JPEG or WebP picture.', 400],
    [{ photo: new Uint8Array(pictureLimit + 1) }, 'This picture is larger than 750 KB.', 413], [{ colour: 'red' }, 'Write the colour as #', 400]]) {
    const answer = await send(owner, { do: 'save', version: '1', colour: '#336699', logoAlt: 'Harbour Bakes', [`photo:${told.photos[0].id}:alt`]: 'A loaf', photoAlt: 'Typed before', ...change })
    const html = await answer.text()
    assert.equal(answer.status, status)
    assert.ok(html.includes(says) && html.includes('Nothing was saved.') && html.includes('Typed before'), says)
  }
  assert.equal((await companyLook(owner.db)).version, 1)
})

test('photos chosen for one page stay with it, and a wrong request saves nothing', async t => {
  const ctx = setup(t)
  const { photos: [loaf, oven] } = await saveLook(ctx, { version: 0, photos: [{ data: bytes('camera'), alt: 'A loaf', standard: true }, { data: bytes('turned'), decorative: true }] })
  assert.equal(oven.alt, '')
  const own = await saved(ctx, { photos: [oven.id] })
  assert.deepEqual([own.look.own, own.look.photos.map(({ id }) => id)], [true, [oven.id]])
  const ids = async (chosen, previous) => pageLook(await companyLook(ctx.db), chosen, previous)?.photos.map(({ id }) => id)
  assert.deepEqual(await ids(undefined, own), [oven.id])
  assert.deepEqual(await ids(null, own), [loaf.id])
  assert.deepEqual(await ids([], own), [])
  await assert.rejects(ids(['0'.repeat(64)], own), { status: 400 })
  await assert.rejects(ids([loaf.id, loaf.id], own), { status: 400 })
  // Taken out of the look, a photo leaves the page with its next version and not before.
  await saveLook(ctx, { version: 1, photos: [{ id: loaf.id }] })
  assert.deepEqual(await ids(undefined, own), [])
  assert.equal((await read(ctx, oven.id, true)).status, 200)
  const wrong = [
    { photos: [{ id: oven.id }] }, { photos: [{ data: bytes('web') }] }, { photos: [{ data: bytes('web'), alt: ' ' }] }, { photos: [{ data: bytes('web'), alt: 'x'.repeat(201) }] },
    { photos: [{ data: bytes('web'), alt: 'A loaf', decorative: true }] }, { photos: [{ id: loaf.id }, { id: loaf.id }] }, { logo: { alt: 'Name' } },
    { logo: { data: bytes('web'), alt: 'Name', on: 'red' } }, { photos: Array(13).fill({ id: loaf.id }) }, { colour: 'red' },
  ]
  for (const change of wrong) await assert.rejects(saveLook(ctx, { version: 2, ...change }), { status: 400 }, JSON.stringify(Object.keys(change)))
  await assert.rejects(planLook(ctx.db, { version: 2, photos: [{ data: png(400, 400), alt: 'One' }, { data: png(401, 400), alt: 'Two' }] }), { status: 413 })
  assert.equal((await companyLook(ctx.db)).version, 2)
  assert.equal(ctx.db.sql.prepare('SELECT count(*) AS n FROM tw_pictures').get().n, 2)
  // A picture nothing uses any more is not kept.
  await saveLook(ctx, { version: 2, photos: [{ data: bytes('web'), alt: 'Rolls' }] })
  assert.deepEqual(ctx.db.sql.prepare('SELECT type FROM tw_pictures ORDER BY type').all().map(({ type }) => type), ['image/jpeg', 'image/webp'])
})

test('a deleted picture is gone from every version, and never from a page that is live', async t => {
  const ctx = setup(t)
  const { photos: [photo] } = await saveLook(ctx, { version: 0, photos: [{ data: bytes('camera'), alt: 'Two people at the counter', standard: true }] })
  const page = await saved(ctx)
  const release = await publish(ctx, { revisionId: page.id, expected: null, operation: 'one' }, 'publish')
  t.mock.method(globalThis, 'fetch', async (url, init) => publicPage(ctx, new Request(url, visitor(init))))
  assert.equal((await verify(ctx, { releaseId: release.id })).outcome, 'verified')
  // A new installation has no journal before its first erasure.
  const epoch = () => ctx.db.sql.prepare('SELECT epoch FROM rer_portability_state').get()?.epoch ?? 0, before = epoch()
  // Taken out of the look it stays on the page, and the owner still finds it to delete it.
  const form = () => app(ctx, new Request(origin + '/app/look'), 'Trowel').then(answer => answer.text())
  assert.deepEqual(await olderPictures(ctx.db), [])
  await saveLook(ctx, { version: 1, photos: [] })
  assert.deepEqual(await olderPictures(ctx.db), [{ id: photo.id, alt: 'Two people at the counter' }])
  assert.match(await form(), new RegExp(`name="id" value="${photo.id}"[\\s\\S]*Earlier picture 1</a> · Two people at the counter`))
  await assert.rejects(erasePicture(ctx, photo.id), { status: 409 })
  assert.equal(epoch(), before)
  assert.equal((await read(ctx, photo.id)).status, 200)
  await publish(ctx, { expected: release.id, operation: 'two' }, 'unpublish')
  await erasePicture(ctx, photo.id)
  assert.equal((await read(ctx, photo.id)).status, 404)
  assert.equal((await read(ctx, photo.id, true)).status, 404)
  assert.deepEqual((await companyLook(ctx.db)).photos, [])
  assert.equal(ctx.db.sql.prepare('SELECT count(*) AS n FROM tw_pictures WHERE data IS NOT NULL').get().n, 0)
  // An older backup would bring it back, so it no longer restores.
  assert.ok(epoch() > before)
  await assert.rejects(publish(ctx, { releaseId: release.id, expected: ctx.db.sql.prepare('SELECT current_id AS id FROM tw_routes').get().id, operation: 'three' }, 'rollback'), /picture of this page version was deleted/)
  await assert.rejects(erasePicture(ctx, photo.id), { status: 404 })
  assert.doesNotMatch(await form(), /Earlier picture/)
  // Publishing sent again answers with the release it made then.
  assert.equal((await publish(ctx, { revisionId: page.id, expected: null, operation: 'one' }, 'publish')).id, release.id)
})

test('a new page with a heading that cannot stand, or an address nobody has seen, stores nothing', async t => {
  const ctx = setup(t)
  const draft = (ownHeading, slug = 'wedding-bread') => app(ctx, new Request(origin + '/app/draft', { method: 'POST', headers: { origin }, body: new URLSearchParams({
    query: 'bread for a wedding', framing: 'direct', url: 'https://bakes.example.org/', source: 'Notes', start: '2026-01-01', end: '2026-01-31', coverage: 'Calls',
    slug, rationale: 'First page', audience: 'Couples', channel: 'Website', goal: 'Request', href: 'lead', indexed: 'yes',
    assertion: 'We bake bread for weddings.', factSource: 'https://bakes.example.org/', ownHeading }) }), 'Trowel')
  const count = () => ctx.db.sql.prepare('SELECT count(*) AS n FROM tw_observations').get().n
  await assert.rejects(draft('Bread in 3 days'), { status: 400, message: /Leave “3” out/ })
  // The form comes back with the address the words make, and with everything else that was filled in.
  for (const [typed, address] of [['Wedding Bread', 'wedding-bread'], [' Müller’s Süßes & Brot! ', 'mullers-susses-brot'], ['結婚式', '']]) {
    const response = await draft('Welcome to Harbour Bakes', typed), html = await response.text()
    assert.equal(response.status, 400)
    assert.match(html, new RegExp(`<input name="slug" [^>]*value="${address}"`))
    assert.ok(html.includes('name="ownHeading" value="Welcome to Harbour Bakes"') && html.includes('name="assertion" value="We bake bread for weddings."'))
  }
  assert.equal(count(), 0)
  assert.equal((await draft('Welcome to Harbour Bakes')).status, 303)
  assert.equal(count(), 1)
  // An address that is valid already stays as it is, and a long one ends between two words.
  for (const address of ['a', '2-for-tea', 'a'.repeat(80)]) assert.equal(pageAddress(address), address)
  assert.equal(pageAddress('fresh '.repeat(20)), Array(13).fill('fresh').join('-'))
  assert.equal(pageAddress('a'.repeat(90)).length, 80)
})

test('the thank-you page belongs to the page the request came from', () => {
  const look = { colour: '#FFB000', logo: { id: 'a'.repeat(64), type: 'image/png', width: 400, height: 100, bytes: 9, alt: 'Harbour “Bakes”', on: 'colour' }, photos: [] }
  const html = receivedPage(look, 'We answer <soon>.')
  assert.ok(html.includes('We answer &lt;soon&gt;.'))
  assert.ok(html.includes('/picture/' + look.logo.id))
  assert.ok(html.includes(palette('#FFB000').ink))
})

test('a backup brings the look and the largest picture back', async t => {
  const ctx = setup(t)
  let height = 490
  while (png(500, height + 1).length <= pictureLimit) height++
  const { logo } = await saveLook(ctx, { version: 0, colour: '#336699', logo: { data: png(500, height), alt: 'Noise' } })
  assert.ok(logo.bytes > pictureLimit - 2000)
  // One D1 row holds up to 2 MB.
  assert.ok(ctx.db.sql.prepare('SELECT length(data) AS n FROM tw_pictures').get().n < 1_100_000)
  await saved(ctx)
  const target = store(), folder = new URL('../migrations/core/', import.meta.url)
  t.after(() => target.close())
  const files = readdirSync(folder).filter(name => name.endsWith('.sql')).sort()
  for (const db of [ctx.db, target]) {
    db.sql.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)')
    for (const name of files) db.sql.prepare('INSERT INTO d1_migrations(name) VALUES(?)').run(name)
  }
  const from = await createPortability({ db: ctx.db, policy: portabilityPolicy })
  const job = await from.exports.create(), records = []
  while ((await from.exports.advance(job, { maxParts: 20 })).phase === 'building') {}
  for await (const row of readArchive(await from.exports.download(job))) records.push(row)
  const migrations = () => migrationReplay(files.map(name => ({ name, statements: [readFileSync(new URL(name, folder), 'utf8')] })), portabilityPolicy)
  const to = await createPortability({ db: target, policy: portabilityPolicy, migrations })
  const id = await to.imports.create(records[0])
  for (const part of records) if (part.kind === 'part') await to.imports.uploadPart(id, part.index, part)
  const { contentHash, archiveHash } = records.at(-1), { epoch, journal, sourceIdentity } = records[0]
  assert.equal((await to.imports.finalize(id, { contentHash, archiveHash, laterJournal: { epoch, journal, sourceIdentity } })).phase, 'complete')
  assert.deepEqual(await companyLook(target), await companyLook(ctx.db))
  const restored = new Uint8Array(await (await pictureResponse(target, new Request(origin), logo.id, true)).arrayBuffer())
  assert.equal((await storedPicture(restored)).id, logo.id)
})
