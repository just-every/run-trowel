// A mail when a request arrives: who gets it, what it says, and what keeps it back. Only the mail service is simulated.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, importArchive } from '@runeditrun/rer/modules/portability/files'
import { portabilityPolicy } from '../scripts/installer/portability.mjs'
import { takeHour } from '../src/trowel/schedule.ts'
import { accept } from '../src/trowel/leads/public-capture.ts'
import { chooseNotices, noticeState, sendNotices, expireNotices, together } from '../src/trowel/leads/notices/index.ts'
import { noticeMail, noticeSetup } from '../src/trowel/leads/notices/mail.ts'
import { noticePanel } from '../src/trowel/leads/notices/view.ts'
import { commands } from '../src/trowel/leads/index.ts'
import { eraseLead } from '../src/trowel/leads/retention.ts'
import { store } from './store.mjs'

const origin = 'https://trowel.example'
const email = 'visitor@example.invalid'

function setup(t) {
  const db = store(), { sql } = db
  t.after(() => db.close())
  const release = { id: crypto.randomUUID(), url: origin + '/p/pumps' }
  sql.prepare("INSERT INTO tw_releases(id,slug,body,operation,action) VALUES (?,'pumps','{}','publish','publish')").run(release.id)
  sql.prepare("INSERT INTO tw_routes VALUES ('pumps',?)").run(release.id)
  sql.prepare("INSERT INTO lead_forms(release_id,notice) VALUES (?,'Notice')").run(release.id)
  const person = (id, role = 'owner', status = 'active') => sql.prepare(
    'INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,?,?,?,0)').run(id, id + '@company.invalid', id, role, status)
  person('mara')
  const sent = []
  const edge = { status: 'accepted' }
  const mail = { from: 'pages@company.invalid', sender: { async send(message) {
    sent.push(message)
    if (edge.lost) throw new Error('lost')
    return { provider: 'resend', status: edge.status, providerMessageId: null }
  } } }
  const ctx = (actor = 'mara') => ({ db, origin, actor, now: new Date().toISOString(), notices: { on: true, missing: [] } })
  const ask = async (question, extra = {}) => {
    const form = new URLSearchParams({ release: release.id, request: crypto.randomUUID(), email, consent: 'on' })
    const now = new Date(Date.now() - (extra.age ?? 0)).toISOString()
    return accept({ ...ctx('visitor'), now, ...extra }, release, form, false)
  }
  const send = () => sendNotices(db, mail, origin)
  const later = () => sql.exec('UPDATE lead_notice_people SET next_at=0')
  const sendFrom = from => sendNotices(from, mail, origin)
  return { db, sql, release, person, sent, edge, ctx, ask, send, sendFrom, later }
}

test('everybody who can answer gets one mail with a link and nothing about the visitor', async t => {
  const { release, person, sent, ask, send, sql } = setup(t)
  person('noor')
  person('editor', 'admin')
  person('former', 'owner', 'inactive')
  person('invited', 'owner', 'invited')
  const { id } = await ask()
  sql.prepare("UPDATE lead_receipts SET question='My cellar is under water',telephone='030 901820'").run()
  await send(); await send()
  assert.deepEqual(sent.map(mail => mail.to), [['mara@company.invalid'], ['noor@company.invalid']])
  for (const mail of sent) {
    assert.equal(mail.subject, 'New request on /p/pumps')
    assert.ok(mail.text.includes(`${origin}/app/leads?release=${release.id}&receipt=${id}`))
    assert.ok(mail.text.includes(origin + '/app/requests#mail'))
    assert.doesNotMatch(JSON.stringify(mail), /visitor@|cellar|901820/)
    assert.equal(mail.kind, 'transactional')
  }
})

test('every mail service that carries the sign-in links takes the mail', async t => {
  const { db, sql, ask, later } = setup(t)
  const calls = [], real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  globalThis.fetch = async (url, init) => {
    const { host } = new URL(url)
    calls.push({ host, body: JSON.parse(init.body) })
    return {
      'api.resend.com': () => Response.json({ id: crypto.randomUUID() }),
      'api.sendgrid.com': () => new Response(null, { status: 202, headers: { 'X-Message-Id': 'm1' } }),
      'api.cloudflare.com': () => Response.json({ success: true, errors: [], messages: [],
        result: { message_id: 'c1', delivered: ['mara@company.invalid'], permanent_bounces: [], queued: [] } }),
      'relay.example.invalid': () => Response.json({ accepted: true, queued: true, messageId: '<n1@relay.example.invalid>' }, { status: 202 }),
    }[host]()
  }
  const env = { AUTH_LOCAL: 'false', MAIL_FROM: 'pages@company.invalid', MAIL_API_KEY: 'synthetic', MAIL_ACCOUNT_ID: 'a'.repeat(32),
    MAIL_RELAY_URL: 'https://relay.example.invalid/api/managed-mail/send' }
  for (const MAIL_PROVIDER of ['resend', 'sendgrid', 'cloudflare', 'rer']) {
    await ask(null, { email: MAIL_PROVIDER + '@example.invalid' })
    later()
    await sendNotices(db, noticeMail({ ...env, MAIL_PROVIDER }), origin)
    assert.deepEqual(sql.prepare('SELECT DISTINCT state FROM lead_notices').all().map(row => row.state), ['told'], MAIL_PROVIDER)
  }
  assert.deepEqual(calls.map(call => call.host), ['api.resend.com', 'api.sendgrid.com', 'api.cloudflare.com', 'relay.example.invalid'])
  assert.match(calls[3].body.messageKey, /^notice:[a-f0-9-]{36}$/)
})

test('many requests in a short time become one mail', async t => {
  const { sent, ask, send, later } = setup(t)
  await ask()
  await send()
  for (let i = 0; i < 4; i++) { await ask(); await send() }
  assert.equal(sent.length, 1)
  assert.equal(together, 600_000)
  later()
  await send()
  await send()
  assert.equal(sent.length, 2)
  assert.equal(sent[1].subject, '4 new requests')
  assert.match(sent[1].text, /\/p\/pumps: 4/)
  assert.ok(sent[1].text.includes(origin + '/app/requests\n'))
})

test('no mail goes during Pause or Stop, and what waited is told once afterwards', async t => {
  const { sql, person, sent, ask, send, ctx } = setup(t)
  sql.exec('INSERT INTO agent_door_state(id,local_paused) VALUES(1,1)')
  // Somebody who turned the mails off relies on the one who gets them, and reads that they wait.
  person('noor')
  await chooseNotices(ctx('noor'), new URLSearchParams({ mail: 'off' }))
  assert.match(await noticePanel(ctx('noor')), /mara gets one\.[^]*Agents are paused, so no mail goes now/)
  await ask(); await ask()
  await send()
  assert.equal(sent.length, 0)
  assert.equal((await noticeState(ctx())).reason, 'agents-paused')
  assert.match(await noticePanel(ctx(), 'mara'), /told in one mail after you/)
  sql.exec(`UPDATE agent_door_state SET local_paused=0,envelope='{"paused":true}'`)
  await send()
  sql.exec("UPDATE agent_door_state SET envelope=NULL")
  sql.exec("INSERT INTO bs_settings(singleton,stopped) VALUES(1,1) ON CONFLICT(singleton) DO UPDATE SET stopped=1")
  await send()
  assert.equal(sent.length, 0)
  assert.equal((await noticeState(ctx())).reason, 'business-stopped')
  sql.exec('UPDATE bs_settings SET stopped=0')
  await send(); await send()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].subject, '2 new requests')
})

test('each person turns the mails off and on for themselves', async t => {
  const { person, sent, ask, send, later, ctx } = setup(t)
  person('noor')
  await ask()
  const choose = (mail, actor) => chooseNotices(ctx(actor), new URLSearchParams({ mail }))
  await choose('off', 'mara')
  await send()
  assert.deepEqual(sent.flatMap(mail => mail.to), ['noor@company.invalid'])
  await ask()
  await choose('on', 'mara')
  later()
  await send()
  assert.deepEqual(sent.flatMap(mail => mail.to), ['noor@company.invalid', 'noor@company.invalid'])
  await ask()
  await send()
  assert.equal(sent.at(-1).to[0], 'mara@company.invalid')
  assert.equal(sent.at(-1).subject, 'New request on /p/pumps')
  await choose('off', 'mara'); await choose('off', 'noor')
  assert.equal((await noticeState(ctx())).state, 'nobody')
  assert.match(await noticePanel(ctx()), /You get no mail[\s\S]*Nobody else is told/)
  await choose('on', 'noor')
  assert.match(await noticePanel(ctx()), /You get no mail[^]*noor gets one\./, 'who is told stands there by name')
  assert.match(await noticePanel(ctx('noor')), /You get a mail[^]*Nobody else gets one\./)
  await assert.rejects(chooseNotices(ctx(), new URLSearchParams({ mail: 'on', person: 'noor' })), { status: 400 })
})

test('a refused mail goes again with what came since, and an uncertain one never does', async t => {
  const { person, sent, edge, ask, send, later, ctx, sql, db } = setup(t)
  edge.status = 'rejected'
  await ask()
  await send(); await send()
  assert.equal(sent.length, 1, 'the wait between attempts holds')
  assert.equal((await noticeState(ctx())).reason, 'mail-service-refused')
  assert.match(await noticePanel(ctx()), /refused the last mail/)
  await ask()
  later()
  edge.status = 'accepted'
  await send()
  assert.equal(sent.length, 2)
  assert.equal(sent[1].subject, '2 new requests')
  assert.equal((await noticeState(ctx())).reason, null)
  // One refused mailbox does not hold the others, and somebody who left counts no more.
  person('noor')
  sql.exec("INSERT INTO lead_notice_people(operator_id,answer) VALUES('noor','rejected')")
  const { id } = db.sql.prepare('SELECT id FROM lead_receipts LIMIT 1').get()
  sql.prepare("INSERT INTO lead_notices(lead_id,operator_id,queued_at) VALUES(?,'noor',1)").run(id)
  assert.deepEqual([(await noticeState(ctx())).state, (await noticeState(ctx(), 'noor')).reason, (await noticeState(ctx())).waiting], ['mail', 'mail-service-refused', 1])
  sql.exec("UPDATE oa_operators SET role='member' WHERE id='noor'")
  assert.deepEqual([(await noticeState(ctx())).state, (await noticeState(ctx())).waiting], ['mail', 0])
  edge.lost = true
  await ask()
  later()
  await send()
  edge.lost = false
  later()
  await send()
  assert.equal(sent.length, 3)
  assert.equal((await noticeState(ctx(), 'mara')).uncertain, 1)
  const { lead_id: unsure } = sql.prepare("SELECT lead_id FROM lead_notices WHERE state='uncertain'").get()
  assert.match(await noticePanel(ctx()), new RegExp('A mail about 1 request may not have gone out\\. It is not sent again\\. Open the request: <a href="/app/leads\\?release=[^"]+&amp;receipt=' + unsure + '">[^<]+</a>\\.'))
  // A Worker that went away in the middle leaves the same doubt.
  await ask()
  sql.exec("UPDATE lead_notices SET state='sending',mail_id='gone',sent_at=1 WHERE state='waiting'")
  await expireNotices(db)
  later()
  await send()
  assert.equal(sent.length, 3)
})

test('an erased, answered, ruled out request or one dealt with elsewhere is not told any more', async t => {
  const { sql, release, sent, ask, send, ctx } = setup(t)
  sql.exec('INSERT INTO agent_door_state(id,local_paused) VALUES(1,1)')
  const [erased, ruledOut, answered, called, old] = [await ask(), await ask(), await ask(), await ask(), await ask(undefined, { age: 31 * 86_400_000 })]
  await eraseLead(ctx(), release.id, erased.id)
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM lead_notices').get().n, 4)
  sql.prepare("INSERT INTO lead_elsewhere(lead_id,version,how,who,day,resent,recorded_at,sponsor) VALUES(?,1,'telephone','mara','2026-12-01',0,0,'mara')").run(called.id)
  sql.prepare("INSERT INTO lead_qualifications(lead_id,version,criterion,decision,recorded_at,sponsor) VALUES(?,1,'fit-v1','ruled_out',0,'mara')").run(ruledOut.id)
  sql.prepare(`INSERT INTO lead_replies(lead_id,version,operation_id,sponsor,agent_id,call_hash,started_at,delivery_id,sender_ref,disposition)
    VALUES(?,1,'o','mara','a','h',0,'d','s','accepted')`).run(answered.id)
  sql.exec('UPDATE agent_door_state SET local_paused=0')
  await send()
  assert.equal(sent.length, 0, old.id)
})

test('a request that is sent twice is told once', async t => {
  const { release, sent, send, later, ctx } = setup(t)
  const form = new URLSearchParams({ release: release.id, request: crypto.randomUUID(), email, consent: 'on' })
  for (let i = 0; i < 3; i++) {
    await accept({ ...ctx('visitor') }, release, form, false)
    await send()
    later()
  }
  assert.equal(sent.length, 1)
})

test('a copy brought back from a backup tells nobody again about what waited then, and still tells what comes since', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T09:00:00Z') })
  const site = setup(t), { db, sql, sent, ask, send } = site
  const folder = await mkdtemp(join(tmpdir(), 'trowel-notices-'))
  t.after(() => rm(folder, { recursive: true }))
  await ask()
  await send()
  t.mock.timers.tick(60_000)
  await ask(); await ask()
  await send()
  assert.equal(sent.length, 1, 'two wait for the next mail')
  const path = join(folder, 'waiting.rer')
  await exportArchive(await createPortability({ db, policy: portabilityPolicy }), path, [])
  const tables = ['lead_notices', 'lead_notice_people', 'tw_schedule']
  const saved = tables.map(table => [table, sql.prepare('SELECT * FROM ' + table).all()])
  t.mock.timers.tick(10 * 60_000)
  await send()
  assert.equal(sent[1].subject, '2 new requests')
  // rer import into an empty store, at once.
  const copy = setup(t), target = store()
  t.after(() => target.close())
  await importArchive(await createPortability({ db: target, policy: portabilityPolicy }), path, [])
  target.sql.exec("UPDATE oa_operators SET role='owner',status='active'")
  await copy.sendFrom(target)
  assert.equal(copy.sent.length, 0)
  assert.deepEqual(target.sql.prepare('SELECT state FROM lead_notices ORDER BY state').all().map(row => row.state), ['told', 'uncertain', 'uncertain'])
  assert.equal((await noticeState({ ...copy.ctx(), db: target })).uncertain, 2)
  // An erasure there clears the record of the import. It is no second restore, so what came since is told.
  const { id: old, release } = target.sql.prepare('SELECT id,release_id AS release FROM lead_receipts LIMIT 1').get()
  await accept({ ...copy.ctx('visitor'), db: target }, { id: release, url: origin + '/p/pumps' },
    new URLSearchParams({ release, request: crypto.randomUUID(), email, consent: 'on' }), false)
  await eraseLead({ ...copy.ctx(), db: target }, release, old)
  assert.equal(target.sql.prepare('SELECT count(*) AS n FROM rer_portability_jobs').get().n, 0)
  target.sql.exec('UPDATE lead_notice_people SET next_at=0')
  await copy.sendFrom(target)
  assert.deepEqual(copy.sent.map(mail => mail.subject), ['New request on /p/pumps'])
  // The database put back as it was, half an hour later. A request that comes then is told.
  t.mock.timers.tick(30 * 60_000)
  for (const [table, rows] of saved) {
    sql.exec('DELETE FROM ' + table)
    for (const row of rows) sql.prepare(`INSERT INTO ${table}(${Object.keys(row)}) VALUES(${Object.keys(row).map(() => '?')})`).run(...Object.values(row))
  }
  await ask()
  await send()
  await send()
  assert.deepEqual(sent.slice(2).map(mail => mail.subject), ['New request on /p/pumps'])
})

test('work for each hour is taken by one run in it, also after a missed one', async t => {
  const db = store()
  t.after(() => db.close())
  const start = Date.parse('2026-12-23T09:02:00Z'), taken = []
  for (let run = 0; run <= 36; run++) {
    if (run === 12) continue // This one never came.
    for (const again of [0, 40_000]) if (await takeHour(db, start + run * 300_000 + again)) taken.push(run * 5)
  }
  assert.deepEqual(taken, [0, 65, 125])
})

test('without a mail service the tool says that nobody is told, and an agent reads the same list', async t => {
  const { sent, ask, send, ctx, release } = setup(t)
  const env = { AUTH_LOCAL: 'false', MAIL_PROVIDER: 'none' }
  assert.deepEqual(noticeSetup(env), { on: false, missing: ['MAIL_PROVIDER'] })
  assert.deepEqual(noticeSetup({ ...env, MAIL_PROVIDER: 'resend' }).missing, ['MAIL_FROM', 'MAIL_API_KEY'])
  assert.equal(noticeSetup({ ...env, MAIL_PROVIDER: 'cloudflare', MAIL_FROM: 'a@b.invalid', MAIL_API_KEY: 'k' }).on, false)
  assert.equal(noticeSetup({ ...env, MAIL_PROVIDER: 'sendgrid', MAIL_FROM: 'a@b.invalid', MAIL_API_KEY: 'k' }).on, true)
  assert.equal(noticeSetup({ AUTH_LOCAL: 'true', MAIL_PROVIDER: 'resend', MAIL_FROM: 'a@b.invalid', MAIL_API_KEY: 'k' }).on, false)
  const none = { ...ctx(), notices: noticeSetup(env) }
  const { id } = await ask(undefined, { notices: none.notices })
  await send()
  assert.equal(sent.length, 0)
  assert.match(await noticePanel(none), /Nobody is told when a request arrives/)
  assert.doesNotMatch(await noticePanel(none), /<button/)
  const read = await commands['lead.requests'](none, { view: 'notices' })
  assert.deepEqual([read.mail.state, read.mail.reason, read.mail.people, read.mail.missing], ['nobody', 'no-mail-service', 0, ['MAIL_PROVIDER']])
  assert.deepEqual(read.items, [{ id, releaseId: release.id, page: '/p/pumps', capturedAt: read.items[0].capturedAt, told: 'nobody' }])
  // An answer that may have gone out leaves the request in the list, and the list says so.
  ctx().db.sql.prepare(`INSERT INTO lead_replies(lead_id,version,operation_id,sponsor,agent_id,call_hash,started_at,delivery_id,sender_ref,disposition)
    VALUES(?,1,'o','mara','a','h',0,'d','s','uncertain')`).run(id)
  assert.equal((await commands['lead.requests'](none, { view: 'notices' })).items[0].answer, 'uncertain')
  ctx().db.sql.exec('DELETE FROM lead_replies')
  assert.doesNotMatch(JSON.stringify(read), /visitor@/)
  // Once a mail service is there, only new requests are told.
  const next = await ask()
  await send()
  assert.equal(sent.length, 1)
  const told = await commands['lead.requests'](ctx(), { view: 'notices', limit: 1 })
  assert.deepEqual([told.mail.state, told.mail.people, told.items[0].id, told.items[0].told, told.more], ['mail', 1, next.id, 'told', true])
  await assert.rejects(commands['lead.requests'](ctx(), { view: 'notices', releaseId: release.id }), { status: 400 })
})
