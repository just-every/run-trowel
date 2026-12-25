// A request that somebody dealt with by telephone or from their own mailbox, and what came of the requests of each month.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, importArchive } from '@runeditrun/rer/modules/portability/files'
import { portabilityPolicy } from '../scripts/installer/portability.mjs'
import { elsewhereSummary, latestMark, markColumns, recordElsewhere } from '../src/trowel/leads/elsewhere.ts'
import { colleagues, elsewhereForm } from '../src/trowel/leads/elsewhere-view.ts'
import { commands } from '../src/trowel/leads/index.ts'
import { monthTable } from '../src/trowel/leads/months.ts'
import { outsideList } from '../src/trowel/leads/outside.ts'
import { accept } from '../src/trowel/leads/public-capture.ts'
import { standings } from '../src/trowel/leads/reply/standing.ts'
import { eraseLead, expireLeads } from '../src/trowel/leads/retention.ts'
import { store } from './store.mjs'

const origin = 'https://trowel.example', today = () => new Date().toISOString().slice(0, 10)

function setup(t, before) {
  const db = store(before), { sql } = db
  t.after(() => db.close())
  const release = { id: crypto.randomUUID(), url: origin + '/p/pumps' }
  sql.exec(`INSERT INTO tw_revisions VALUES('revision','pumps','{"brief":{},"copy":{},"observation":{}}','','')`)
  sql.prepare(`INSERT INTO tw_releases(id,slug,body,operation,action) VALUES (?,'pumps','{"revision":"revision","url":"${release.url}"}','publish','publish')`).run(release.id)
  sql.prepare("INSERT INTO tw_routes VALUES ('pumps',?)").run(release.id)
  sql.prepare("INSERT INTO lead_forms(release_id,notice) VALUES (?,'Notice')").run(release.id)
  const person = (id, name = '', role = 'owner', status = 'active') => sql.prepare(
    'INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,?,?,?,0)').run(id, id + '@company.invalid', name, role, status)
  person('marta', 'Marta Quill')
  person('noor')
  const ctx = (actor = 'marta', now = new Date().toISOString()) => ({ db, origin, actor, now })
  const ask = async (name, now, request = crypto.randomUUID(), more = {}) => {
    const form = new URLSearchParams({ release: release.id, request, email: name + '@example.invalid', consent: 'on', ...more })
    return { ...await accept(ctx('visitor', now), release, form, false), request }
  }
  const row = id => sql.prepare(`SELECT r.resent,r.assessment_ref AS assessmentRef,(SELECT COALESCE(MAX(version),0) FROM lead_elsewhere WHERE lead_id=r.id) AS version
    FROM lead_receipts r WHERE id=?`).get(id)
  const state = id => `${row(id).version}-${row(id).resent}`
  const mark = (id, fields = {}, actor = 'marta', as = state(id)) => recordElsewhere(ctx(actor), new URLSearchParams({ releaseId: release.id, id, state: as, who: actor, how: 'telephone', day: today(), ...fields }))
  const takeBack = (id, as = state(id)) => recordElsewhere(ctx(), new URLSearchParams({ releaseId: release.id, id, state: as }))
  const line = async id => (await standings({ db }, [id], Date.now()))[0]
  const reply = (id, disposition, started = Date.now()) => sql.prepare(`INSERT INTO lead_replies(lead_id,version,operation_id,sponsor,agent_id,call_hash,started_at,delivery_id,sender_ref,disposition)
    VALUES(?,1,?,'marta','a','h',?,?,'s',?)`).run(id, 'o' + id, started, 'd' + id, disposition)
  const decide = (id, decision) => sql.prepare("INSERT INTO lead_qualifications(lead_id,version,criterion,decision,recorded_at,sponsor) VALUES(?,1,'fit-v1',?,0,'marta')").run(id, decision)
  const agent = { qualificationAgent: { sponsor: 'marta', agentId: 'writer', operationId: 'op' } }
  const requests = async input => commands['lead.requests']({ ...ctx(), ...agent }, input)
  const months = async () => (await requests({ view: 'months' }))
  return { db, sql, release, person, ctx, ask, row, state, mark, takeBack, line, reply, decide, agent, requests, months }
}

test('a call or a mail from somebody’s own mailbox closes a request, can be corrected, and is never an answer from here', async t => {
  const { db, sql, release, person, ask, state, mark, takeBack, line, requests } = setup(t)
  person('gone', 'Former', 'owner', 'inactive')
  person('ed', 'Ed Itor', 'member')
  const { id } = await ask('ana')
  assert.match((await line(id)).words, /^Open\./)
  const item = async () => (await requests({ releaseId: release.id })).items[0]
  assert.equal((await item()).elsewhereState, '0-0')
  assert.equal((await item()).dealtElsewhere, undefined)

  for (const wrong of [{ how: 'fax' }, { day: '2026-02-30' }, { day: '2020-01-01' }, { day: '2999-01-01' }, { who: 'gone' }, { who: 'nobody' }, { extra: '1' }]) {
    await assert.rejects(mark(id, wrong), { status: 400 }, JSON.stringify(wrong))
  }
  await assert.rejects(takeBack(id), { status: 409, message: /Nothing is recorded/ })
  const first = state(id)
  await mark(id)
  assert.deepEqual(await line(id), { words: `Dealt with elsewhere. Marta Quill telephoned on ${today()}.` })
  assert.deepEqual((await item()).dealtElsewhere, { how: 'telephone', by: 'Marta Quill', day: today(), recordedBy: 'owner' })
  assert.deepEqual((await requests({ view: 'notices' })).items, [])
  assert.deepEqual((await outsideList.run({ since: '2026-01-01T00:00:00Z' }, { db, now: () => Date.now() })).result.events, [])

  // Another owner who still has the old page records nothing over it. The same thing twice is said, not stored.
  await assert.rejects(mark(id, { how: 'mail' }, 'noor', first), { status: 409, message: /Somebody else recorded something/ })
  await assert.rejects(mark(id), { status: 409, message: /recorded already/ })
  // An owner corrects it for a colleague who only edits. An agent does not learn an address in place of a name.
  await mark(id, { how: 'mail', who: 'ed' }, 'noor')
  assert.equal((await line(id)).words, `Dealt with elsewhere. Ed Itor wrote from their own mailbox on ${today()}.`)
  await mark(id, { how: 'in_person' }, 'noor')
  assert.match((await line(id)).words, /noor@company\.invalid spoke with them in person/)
  assert.equal((await item()).dealtElsewhere.by, null)
  await takeBack(id)
  assert.match((await line(id)).words, /^Open\./)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM lead_elsewhere').get().n, 4)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM lead_replies').get().n, 0)
  assert.equal(sql.prepare('SELECT count(*) AS n FROM lead_qualifications').get().n, 0)
})

test('an answer and a record exclude each other, whichever comes first and whichever version sends', async t => {
  const { sql, ask, mark, takeBack, line, reply } = setup(t)
  const dealt = (await ask('dealt')).id
  await mark(dealt)
  // The claim of any Worker on this store writes no row.
  reply(dealt, 'sending')
  assert.equal(sql.prepare('SELECT count(*) AS n FROM lead_replies').get().n, 0)
  await takeBack(dealt)
  reply(dealt, 'sending')
  await assert.rejects(mark(dealt), { status: 409, message: /being sent just now/ })
  sql.exec("UPDATE lead_replies SET disposition='accepted'")
  await assert.rejects(mark(dealt), { status: 409, message: /was answered from here/ })

  const unsure = (await ask('unsure')).id
  reply(unsure, 'uncertain')
  await mark(unsure)
  const shown = await line(unsure)
  assert.match(shown.words, /telephoned on .* An answer from here may have gone out as well\./)
  assert.deepEqual([shown.open, shown.writable, shown.unsure], [undefined, undefined, undefined])
})

test('the record stands for what was asked then, and goes with the contact', async t => {
  const { db, sql, release, ctx, ask, mark, line, requests } = setup(t)
  const { id } = await ask('ben')
  await mark(id)
  sql.prepare('UPDATE lead_receipts SET resent=resent+1 WHERE id=?').run(id)
  const again = await line(id)
  assert.match(again.words, /^Open\. Marta Quill telephoned on .* The form came again since with something else/)
  assert.deepEqual([again.open, again.writable], [true, true])
  const { items: [item] } = await requests({ releaseId: release.id })
  assert.deepEqual([item.dealtElsewhere, item.dealtBefore.how, item.elsewhereState], [undefined, 'telephone', '1-1'])
  await mark(id)
  assert.match((await line(id)).words, /^Dealt with elsewhere\./)
  await eraseLead(ctx(), release.id, id)
  assert.equal(db.sql.prepare('SELECT count(*) AS n FROM lead_elsewhere').get().n, 0)
  await assert.rejects(mark(id, {}, 'marta', '2-1'), { status: 404 })
})

test('an agent records what the person it acts for told it, and only that', async t => {
  const { db, release, ctx, ask, row, state, mark, takeBack, agent, line, requests } = setup(t)
  const { id } = await ask('cleo')
  const call = (input, as = agent) => commands['lead.record_elsewhere']({ ...ctx('agent'), ...as }, { releaseId: release.id, assessmentRef: row(id).assessmentRef, state: state(id), ...input })
  const dealt = { how: 'mail', day: today() }
  await assert.rejects(call({ dealt }, {}), { status: 403 })
  const { items } = await elsewhereSummary({ releaseId: release.id, assessmentRef: row(id).assessmentRef, state: '0-0', dealt }, db, new Date().toISOString(), { id: 'marta', name: 'Marta Quill' })
  assert.match(items[0], /Dealt with elsewhere: Marta Quill wrote from their own mailbox on/)
  assert.doesNotMatch(JSON.stringify(items), /cleo/)
  assert.deepEqual(await call({ dealt }), { status: 'recorded', state: '1-0' })
  assert.equal((await requests({ releaseId: release.id })).items[0].dealtElsewhere.recordedBy, 'agent')
  assert.match((await line(id)).words, /Marta Quill wrote from their own mailbox/)
  await assert.rejects(elsewhereSummary({ releaseId: release.id, assessmentRef: row(id).assessmentRef, state: '0-0', dealt }, db, new Date().toISOString(), { id: 'marta', name: 'M' }), { status: 409 })
  assert.deepEqual(await call({ dealt: null }), { status: 'recorded', state: '2-0' })
  // What somebody else did stays as an owner recorded it.
  await mark(id, { who: 'noor' })
  for (const change of [dealt, null]) await assert.rejects(call({ dealt: change }), { status: 409, message: /Somebody else at the company/ })
  assert.match((await line(id)).words, /noor@company\.invalid telephoned/)
  await takeBack(id)
  db.sql.exec("UPDATE oa_operators SET role='member' WHERE id='marta'")
  await assert.rejects(call({ dealt }), { status: 409 })
})

test('a second request of somebody the company dealt with says so, and stays open', async t => {
  const { release, ask, mark, takeBack, line, requests } = setup(t)
  const first = (await ask('dora')).id, second = (await ask('dora')).id, other = (await ask('emil')).id
  await mark(first)
  const shown = await line(second)
  assert.match(shown.words, /^Open\. Somebody dealt with another request from this address elsewhere\./)
  assert.deepEqual([shown.open, shown.writable], [true, true])
  assert.equal((await line(other)).words, 'Open. No answer has gone out from here.')
  const seen = async input => Object.fromEntries((await requests(input)).items.map(item => [item.id, item.otherAnswer]))
  assert.deepEqual(await seen({ view: 'notices' }), { [second]: 'dealt_elsewhere', [other]: undefined })
  assert.equal((await seen({ releaseId: release.id }))[second], 'dealt_elsewhere')
  await takeBack(first)
  assert.equal((await seen({ view: 'notices' }))[second], undefined)
})

test('a corrected form that arrives twice does not reopen what was dealt with, and something new does', async t => {
  const { ask, mark, line, months } = setup(t), request = crypto.randomUUID()
  const slip = (await ask('fay-slip', undefined, request)).id
  await mark(slip)
  const right = (await ask('fay', undefined, request)).id
  assert.match((await line(slip)).words, /^Open\. Marta Quill telephoned/)
  await mark(slip)
  await mark(right)
  assert.equal((await ask('fay', undefined, request)).id, right)
  for (const id of [slip, right]) assert.match((await line(id)).words, /^Dealt with elsewhere\./)
  assert.deepEqual((await months()).items.map(({ dealtElsewhere, open }) => [dealtElsewhere, open]), [[2, 0]])
})

test('no other company gets a request that was dealt with elsewhere', async t => {
  const { sql, release, ctx, ask, mark, takeBack, requests } = setup(t), receiver = 'https://crm.example.com/requests'
  sql.prepare('INSERT INTO lead_destinations VALUES (?,?,?,?,?)').run(release.id, 'request-v1', receiver, 30, 1)
  sql.prepare(`UPDATE tw_revisions SET body=json_set(body,'$.requestReceiver',?)`).run(receiver)
  const { id } = await ask('gil')
  sql.prepare("UPDATE lead_receipts SET destination_id='request-v1' WHERE id=?").run(id)
  const as = { ...ctx('agent'), requestReceiver: receiver }
  const offered = async () => (await commands['lead.requests'](as, { releaseId: release.id })).items[0].receiver
  const sent = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 202 }))
  const handoff = () => commands['lead.handoff'](as, { releaseId: release.id, id, receiver, key: crypto.randomUUID() })
  assert.equal(await offered(), receiver)
  await mark(id)
  assert.equal(await offered(), null)
  assert.equal((await handoff()).status, 'not_authorized')
  assert.equal(sent.mock.callCount(), 0)
  assert.deepEqual((await requests({ view: 'notices' })).items, [])
  await takeBack(id)
  assert.equal((await handoff()).status, 'delivered')
  assert.equal(sent.mock.callCount(), 1)
})

test('the form names nobody else when the one who dealt with it has left', async t => {
  const { person, sql, ctx, ask, mark, release } = setup(t)
  person('lee', 'Lee Ving')
  const { id } = await ask('hal')
  await mark(id, { who: 'lee' })
  const form = async () => {
    const row = sql.prepare(`SELECT r.id,r.resent,NULL AS reply,${markColumns} FROM lead_receipts r ${latestMark} WHERE r.id=?`).get(id)
    return elsewhereForm(row, release.id, await colleagues(ctx()), Date.now())
  }
  assert.match(await form(), /<option value="lee" selected>/)
  sql.exec("UPDATE oa_operators SET status='inactive' WHERE id='lee'")
  assert.match(await form(), /name="who" required><option value="">Choose<\/option><option value="marta">/)
})

test('the numbers of a month follow each request, stay when contacts go, and move with an archive', async t => {
  const site = setup(t), { db, sql, release, ctx, ask, mark, reply, decide, months } = site
  assert.deepEqual((await months()).items, [])
  assert.match((await months()).note, /starts with the next request/)
  assert.match(await monthTable(ctx()), /starts with the next request/)
  const now = new Date(), old = new Date(now - 20 * 86_400_000).toISOString()
  const asked = {}
  for (const name of ['answered', 'elsewhere', 'out', 'unsure', 'passed', 'open']) asked[name] = (await ask(name, old)).id
  reply(asked.answered, 'sending')
  const { month } = (await months()).items[0]
  assert.equal(month, old.slice(0, 7))
  const only = async () => { const { month: _month, ...counts } = (await months()).items.find(item => item.month === month); return counts }
  assert.deepEqual(await only(), { asked: 6, answered: 0, dealtElsewhere: 0, ruledOut: 0, uncertain: 1, open: 5 })
  sql.exec("UPDATE lead_replies SET disposition='accepted'")
  await mark(asked.elsewhere)
  decide(asked.out, 'ruled_out')
  reply(asked.unsure, 'uncertain')
  sql.prepare(`INSERT INTO lead_attempts(release_id,lead_id,event_key,actor,started_at,expires_at,outcome) VALUES(?,?,'k','a','2026',0,'delivered')`).run(release.id, asked.passed)
  const counts = { asked: 6, answered: 1, dealtElsewhere: 2, ruledOut: 1, uncertain: 1, open: 1 }
  assert.deepEqual(await only(), counts)
  // An answer that never left opens the request again.
  const back = (await ask('back')).id
  reply(back, 'sending')
  sql.prepare('DELETE FROM lead_replies WHERE lead_id=?').run(back)
  assert.equal((await months()).items[0].open, month === today().slice(0, 7) ? 2 : 1)
  sql.prepare('DELETE FROM lead_outcomes WHERE lead_id=?').run(back)

  await eraseLead(ctx(), release.id, asked.answered)
  await eraseLead(ctx(), release.id, asked.open)
  assert.deepEqual(await only(), counts)
  await expireLeads(ctx('schedule', new Date(+now + 40 * 86_400_000).toISOString()))
  assert.equal(sql.prepare('SELECT count(*) AS n FROM lead_outcomes').get().n, 0)
  assert.deepEqual(await only(), counts)
  const kept = JSON.stringify([sql.prepare('SELECT * FROM lead_months').all(), sql.prepare('SELECT * FROM lead_counting').all(), await months()])
  assert.doesNotMatch(kept, new RegExp(['@', ...Object.values(asked), release.id].join('|')))
  assert.equal((await months()).since, old.slice(0, 10))
  const table = await monthTable(ctx())
  assert.match(table, new RegExp(`<th scope="row">${month}</th><td[^>]*>6</td><td[^>]*>1</td><td[^>]*>2</td><td[^>]*>1</td><td[^>]*>1</td><td[^>]*>1</td>`))
  assert.match(table, new RegExp('Counted since ' + old.slice(0, 10)))

  const folder = await mkdtemp(join(tmpdir(), 'months-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const next = (await ask('next')).id
  await mark(next)
  await exportArchive(await createPortability({ db, policy: portabilityPolicy }), join(folder, 'a.rer'), [])
  const target = store()
  t.after(() => target.close())
  await importArchive(await createPortability({ db: target, policy: portabilityPolicy }), join(folder, 'a.rer'), [])
  for (const query of ['SELECT * FROM lead_elsewhere', 'SELECT * FROM lead_outcomes', 'SELECT * FROM lead_months ORDER BY month,outcome', 'SELECT * FROM lead_counting']) {
    assert.deepEqual(target.sql.prepare(query).all(), sql.prepare(query).all(), query)
  }
  // The copy goes on counting.
  target.sql.exec("INSERT INTO lead_elsewhere(lead_id,version,resent,recorded_at,sponsor) SELECT lead_id,version+1,resent,0,'marta' FROM lead_elsewhere")
  assert.deepEqual(target.sql.prepare('SELECT outcome FROM lead_outcomes').all().map(row => row.outcome), ['open'])
})

test('an update invents no earlier month, and counts from the first request after it', async t => {
  const { sql, release, ctx, ask, months } = setup(t, '0055')
  // What the older version left, because this one never writes to a store without the migration.
  const earlier = { id: 'e'.repeat(64) }
  sql.prepare('INSERT INTO lead_receipts(id,release_id,delivery_id,email,marketing,synthetic,captured_at) VALUES(?,?,?,?,0,0,?)').run(
    earlier.id, release.id, crypto.randomUUID(), 'earlier@example.invalid', new Date(Date.now() - 5 * 86_400_000).toISOString())
  sql.exec(readFileSync(new URL('../migrations/core/0055_dealt_elsewhere.sql', import.meta.url), 'utf8'))
  assert.deepEqual((await months()).items, [])
  await ask('later')
  assert.deepEqual((await months()).items.map(({ asked, open }) => [asked, open]), [[1, 1]])
  assert.equal((await months()).since, today())
  // What happens to the earlier one since counts nowhere.
  sql.prepare("INSERT INTO lead_elsewhere(lead_id,version,how,who,day,resent,recorded_at,sponsor) VALUES(?,1,'telephone','marta','2026-01-01',0,0,'marta')").run(earlier.id)
  assert.equal((await months()).items[0].asked, 1)
  assert.match(await monthTable(ctx()), /Requests that came before counting began are not counted, also on that day/)
})
