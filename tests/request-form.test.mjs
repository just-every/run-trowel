import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createPortability, readArchive } from '@runeditrun/rer/modules/portability'
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history'
import { portabilityPolicy } from '../scripts/installer/portability.mjs'
import { answered, withoutContacts } from '../src/trowel/leads/asks.ts'
import { storageProblem } from '../src/trowel/readiness.ts'
import { newestAnswers } from '../src/trowel/leads/choices.ts'
import { accept } from '../src/trowel/leads/public-capture.ts'
import { commands } from '../src/trowel/leads/index.ts'
import { eraseLead, expireLeads } from '../src/trowel/leads/retention.ts'
import { yes } from './delegated-qualification.mjs'
import { store } from './store.mjs'

const folder = new URL('../migrations/core/', import.meta.url)
const files = readdirSync(folder).filter(name => name.endsWith('.sql')).sort()
const mine = files.find(name => name.endsWith('_request_answers.sql'))
const asks = { question: 'What would you like to know?', telephone: 'We call you only about this.' }

test('what a visitor writes is kept as they wrote it, without what a reader cannot see, and is limited', () => {
  const read = (name, value, form = asks) => answered(new URLSearchParams(value === undefined ? [] : [[name, value]]), form, name)
  assert.equal(read('question', ' Do you fit pumps?\r\nMine is old. '), 'Do you fit pumps?\nMine is old.')
  assert.equal(read('question', 'x'.repeat(1000)).length, 1000)
  assert.throws(() => read('question', 'x'.repeat(1001)), { status: 413 })
  // A line break counts once, as the browser counts it.
  assert.equal(read('question', 'a\r\n'.repeat(400)).length, 799)
  assert.equal(read('question', 'Safe\u202e txet'), 'Safe txet')
  assert.equal(read('question', 'a\u0000b\u0007c'), 'a b c')
  assert.equal(read('telephone', ' +49 30\n901820 '), '+49 30 901820')
  assert.throws(() => read('telephone', '1'.repeat(41)), { status: 413 })
  for (const empty of [undefined, '', '  \r\n']) assert.equal(read('question', empty), null)
  // A page that does not ask keeps nothing, whatever arrives.
  assert.equal(read('question', 'Hello', {}), null)
  assert.equal(read('telephone', '123456', { question: 'What?' }), null)
  assert.throws(() => answered(new URLSearchParams('question=a&question=b'), asks, 'question'), { status: 400 })
  assert.equal(withoutContacts('Mail me at ana@example.org or call +49 (30) 901-820 about 2 rooms of 40 m2 in 2027'),
    'Mail me at [address, see Requests] or call [number, see Requests] about 2 rooms of 40 m2 in 2027')
})

const lead = (sql, id, extra = {}) => {
  const row = { id, release_id: 'one', delivery_id: 'd-' + id, email: id + '@example.org', marketing: 0, synthetic: 0, captured_at: '2026-03-01T07:00:00.000Z', ...extra }
  sql.prepare(`INSERT INTO lead_receipts(${Object.keys(row)}) VALUES(${Object.keys(row).map(() => '?')})`).run(...Object.values(row))
}
const form = sql => {
  sql.prepare("INSERT INTO tw_releases(id,slug,operation,action,previous,body) VALUES('one','repair','one','publish',NULL,'{}')").run()
  sql.prepare("INSERT INTO lead_forms(release_id,notice) VALUES('one','Notice')").run()
}
const answers = sql => sql.prepare('SELECT id,email,question,telephone,erased_at IS NOT NULL AS erased FROM lead_receipts ORDER BY id').all().map(row => ({ ...row }))

async function restored(t, source, applied) {
  const target = store()
  t.after(() => target.close())
  for (const [db, names] of [[source, applied], [target, files]]) {
    db.sql.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)')
    for (const name of names) db.sql.prepare('INSERT INTO d1_migrations(name) VALUES(?)').run(name)
  }
  const from = await createPortability({ db: source, policy: portabilityPolicy })
  const job = await from.exports.create(), records = []
  while ((await from.exports.advance(job, { maxParts: 20 })).phase === 'building') {}
  for await (const row of readArchive(await from.exports.download(job))) records.push(row)
  const migrations = () => migrationReplay(files.map(name => ({ name, statements: [readFileSync(new URL(name, folder), 'utf8')] })), portabilityPolicy)
  const to = await createPortability({ db: target, policy: portabilityPolicy, migrations })
  const id = await to.imports.create(records[0])
  for (const part of records) if (part.kind === 'part') await to.imports.uploadPart(id, part.index, part)
  const { contentHash, archiveHash } = records.at(-1), { epoch, journal, sourceIdentity } = records[0]
  assert.equal((await to.imports.finalize(id, { contentHash, archiveHash, laterJournal: { epoch, journal, sourceIdentity } })).phase, 'complete')
  return target
}

test('a backup carries the question and the number, and erasure by an older version takes them too', async t => {
  const db = store()
  t.after(() => db.close())
  form(db.sql)
  lead(db.sql, 'ana', { question: 'Do you fit pumps?', telephone: '+49 30 901820' })
  lead(db.sql, 'bo', { question: 'And boilers?', telephone: '030 555 0100' })
  // What an older Worker writes to forget somebody. It does not know the new columns.
  db.sql.prepare("UPDATE lead_receipts SET email=NULL,marketing=NULL,destination_id=NULL,delivery_id=NULL,captured_at=NULL,erased_at='2026-03-02',erased_by='owner' WHERE id='bo'").run()
  const expected = [{ id: 'ana', email: 'ana@example.org', question: 'Do you fit pumps?', telephone: '+49 30 901820', erased: 0 },
    { id: 'bo', email: null, question: null, telephone: null, erased: 1 }]
  assert.deepEqual(answers(db.sql), expected)
  assert.deepEqual(answers((await restored(t, db, files)).sql), expected)
})

test('a backup from before restores, and says nothing about what nobody was asked', async t => {
  const db = store(mine)
  t.after(() => db.close())
  form(db.sql)
  lead(db.sql, 'ana')
  const target = await restored(t, db, files.filter(name => name < mine))
  assert.deepEqual(answers(target.sql), [{ id: 'ana', email: 'ana@example.org', question: null, telephone: null, erased: 0 }])
})

test('0056 on populated storage keeps only known words, including through backup and an older Worker', async t => {
  const migration = files.find(name => name.endsWith('_request_amendments.sql'))
  const db = store(migration)
  t.after(() => db.close())
  form(db.sql)
  lead(db.sql, 'one', { question: 'Quote for two', telephone: '202 555 0180' })
  db.sql.exec("INSERT INTO lead_qualifications(lead_id,version,criterion,decision,recorded_at) VALUES('one',1,'fit-v1','qualified',1)")
  const read = store => store.sql.prepare('SELECT question,telephone,answer_history,assessment_ref FROM lead_receipts').get()
  const before = db.sql.prepare('SELECT assessment_ref FROM lead_receipts').get()
  assert.equal((await storageProblem(db)).reason, 'migrations_missing')
  db.sql.exec(readFileSync(new URL(migration, folder), 'utf8'))
  assert.equal(await storageProblem(db), undefined)
  assert.deepEqual([read(db).answer_history, read(db).assessment_ref], ['[]', before.assessment_ref])
  // This is the update issued by v0.1.47, which knows nothing about answer history.
  db.sql.exec("UPDATE lead_receipts SET question='Quote for four',telephone=NULL,resent=resent+1")
  const changed = read(db)
  assert.equal(JSON.parse(changed.answer_history)[0].previous, 'Quote for two')
  assert.doesNotMatch(changed.answer_history, /555 0180/)
  assert.notEqual(changed.assessment_ref, before.assessment_ref)
  const copy = await restored(t, db, files)
  assert.deepEqual(read(copy), changed)
  assert.deepEqual(copy.sql.prepare('SELECT decision FROM lead_qualifications ORDER BY version').all().map(row => row.decision), ['qualified', 'unknown'])
  // A cleared question made the old expiry sweep overlook saved reads. Other requests stay put.
  copy.sql.exec("UPDATE lead_receipts SET question=NULL,resent=resent+1")
  const saved = copy.sql.prepare(`INSERT INTO agent_door_approvals(id,state,saved,result)
    VALUES(?,'executed','{"tool":"trowel.lead.requests"}',?)`)
  const result = id => JSON.stringify({ execution_id: 'read', items: [{ id, amendments: [{ previous: { visitorWrote: 'Quote for two' } }] }] })
  for (const id of ['one', 'other']) saved.run(id, result(id))
  copy.sql.exec("UPDATE lead_receipts SET email=NULL,marketing=NULL,delivery_id=NULL,captured_at=NULL,erased_at='2026-03-02',erased_by='owner'")
  assert.deepEqual(Object.values(read(copy)), [null, null, '[]', null])
  const after = copy.sql.prepare('SELECT result FROM agent_door_approvals WHERE id=?')
  assert.deepEqual(JSON.parse(after.get('one').result), { outcome: 'refused', decision: null, code: 'subject_erased', execution_id: 'read' })
  assert.equal(after.get('other').result, result('other'))
})

test('a pre-upgrade resend has no recoverable earlier wording and a possible replay needs confirmation', async t => {
  const migration = files.find(name => name.endsWith('_request_amendments.sql'))
  const db = store(migration)
  t.after(() => db.close())
  form(db.sql)
  lead(db.sql, 'one', { question: 'Treasurer must approve', resent: 2 })
  const reference = () => db.sql.prepare('SELECT assessment_ref FROM lead_receipts').get().assessment_ref
  const pending = reference()
  const archive = await restored(t, db, files.filter(name => name < migration))
  const snapshot = store => store.sql.prepare('SELECT question,resent,answer_history,assessment_ref FROM lead_receipts').get()
  db.sql.exec(readFileSync(new URL(migration, folder), 'utf8'))
  assert.deepEqual(snapshot(archive), snapshot(db))
  assert.equal(reference(), pending)
  db.sql.exec(`INSERT INTO tw_revisions VALUES('rev','repair','{}','','');
    UPDATE tw_releases SET body='{"revision":"rev"}'`)
  const ctx = { db, now: '2026-03-01T08:00:00.000Z', replyAgent: { reads: true } }
  const [legacy] = (await commands['lead.requests'](ctx, { releaseId: 'one' })).items
  assert.equal(legacy.visitorWrote, 'Treasurer must approve')
  assert.equal(legacy.resendsWithoutHistory, true)
  assert.equal(legacy.amendments, undefined)
  const send = correctAfter => newestAnswers(db, { releaseId: 'one', form: 'open', first: 'one', id: 'one', delivery: 'retry',
    question: 'I can approve', telephone: null, now: ctx.now, correctAfter })
  const read = () => db.sql.prepare('SELECT question,resent,answer_history FROM lead_receipts').get()
  const original = read(), confirm = await send()
  assert.equal(confirm.repeat, true)
  assert.deepEqual(read(), original)
  const disputed = reference()
  assert.notEqual(disputed, pending)
  assert.deepEqual(await send(), confirm)
  assert.equal(reference(), disputed)
  const [first, duplicate] = await Promise.all([send(confirm.correctAfter), send(confirm.correctAfter)])
  assert.deepEqual(duplicate, first)
  assert.equal(read().question, 'I can approve')
  assert.equal(read().resent, 3)
  const [change] = JSON.parse(read().answer_history)
  assert.deepEqual([change.version, change.previous, change.confirmed], [3, 'Treasurer must approve', 1])
})

test('a restored resend needs a fresh reference even for a correction to a recorded decision', async t => {
  const migration = files.find(name => name.endsWith('_request_amendments.sql'))
  const old = store(migration)
  t.after(() => old.close())
  form(old.sql)
  lead(old.sql, 'later-page', { question: 'Six seats by Friday', resent: 1, captured_at: '2026-03-01T06:00:00.000Z' })
  lead(old.sql, 'one', { question: 'Ask for six instead', resent: 2 })
  lead(old.sql, 'other', { question: 'Ask for three', resent: 1 })
  old.sql.exec(`INSERT INTO tw_revisions VALUES('rev','repair','{}','','');
    UPDATE tw_releases SET body='{"revision":"rev"}';
    INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('owner','owner@example.invalid','Owner','owner','active',1);
    INSERT INTO lead_qualifications(lead_id,version,criterion,decision,recorded_at,sponsor,agent_id,operation_id,fit,follow_up,basis)
      VALUES('one',1,'fit-v1','ruled_out',1,'owner','first','op','no','unknown','company_record'),
        ('later-page',1,'fit-v1','qualified',2,'owner',NULL,NULL,NULL,NULL,NULL)`)
  const ref = (store, id) => store.sql.prepare('SELECT assessment_ref FROM lead_receipts WHERE id=?').get(id).assessment_ref
  const previous = ref(old, 'one')
  const later = ref(old, 'later-page')
  const db = await restored(t, old, files.filter(name => name < migration))
  assert.equal(ref(db, 'one'), previous)
  const ctx = { db, now: '2026-03-01T08:00:00.000Z', qualificationAgent: { sponsor: 'owner', agentId: 'reviewer', operationId: 'review' } }
  const target = { releaseId: 'one', assessmentRef: previous }
  const decide = assessmentRef => commands['lead.qualify'](ctx, { ...target, assessmentRef, criterion: 'fit-v1', version: 1, ...yes })
  // Exercise the actual compare-and-append without an approval summary or any intervening intake read.
  await assert.rejects(decide(previous), { status: 409 })
  await assert.rejects(commands['lead.assessment'](ctx, target), { status: 404 })
  const plain = await commands['lead.requests']({ db, now: ctx.now, actor: 'owner' }, { releaseId: 'one' })
  assert.ok(plain.items.every(item => !item.assessmentRef))
  assert.equal(ref(db, 'one'), previous)
  // An older Worker on migrated storage can leave history but no explicit correction marker.
  db.sql.exec("UPDATE lead_receipts SET question='Ask for four',resent=resent+1 WHERE id='other'")
  const changed = ref(db, 'other')
  const list = async () => (await commands['lead.requests'](ctx, { releaseId: 'one', limit: 2 })).items
  const [a, b] = await Promise.all([list(), list()])
  assert.deepEqual(a, b)
  assert.equal(ref(db, 'later-page'), later)
  const last = await commands['lead.requests'](ctx, { releaseId: 'one', after: a.at(-1).id, limit: 2 })
  const renewed = last.items[0].assessmentRef
  assert.notEqual(renewed, later)
  const kept = await commands['lead.assessment'](ctx, { ...target, assessmentRef: renewed })
  assert.deepEqual([kept.decision, kept.version, kept.recordedBy], ['qualified', 1, 'owner'])
  assert.equal(a.find(row => row.id === 'other').assessmentRef, changed)
  const { assessmentRef, visitorWrote, amendments } = a.find(row => row.id === 'one')
  assert.notEqual(assessmentRef, previous)
  assert.deepEqual([visitorWrote, amendments], ['Ask for six instead', undefined])
  const head = await commands['lead.assessment'](ctx, { ...target, assessmentRef })
  assert.deepEqual([head.decision, head.version, head.recordedBy], ['ruled_out', 1, 'agent'])
  // A possible replay after the read still needs confirmation and cannot invalidate that review again.
  const retry = await newestAnswers(db, { releaseId: 'one', form: 'open', first: 'one', id: 'one', delivery: 'retry',
    question: 'An older question', telephone: null, now: ctx.now })
  assert.equal(retry.repeat, true)
  assert.equal(ref(db, 'one'), assessmentRef)
  await assert.rejects(decide(previous), { status: 409 })
  assert.deepEqual(await decide(assessmentRef), { status: 'recorded', version: 2 })
  const evidence = db.sql.prepare("SELECT decision,fit,follow_up,agent_id FROM lead_qualifications WHERE lead_id='one' ORDER BY version").all()
  assert.deepEqual(evidence.map(row => Object.values(row)), [['ruled_out', 'no', 'unknown', 'first'], ['qualified', 'yes', 'yes', 'reviewer']])
})

test('an address correction alone cannot make an earlier assessment usable before the first review', async t => {
  const db = store()
  t.after(() => db.close())
  form(db.sql)
  db.sql.exec(`INSERT INTO tw_routes VALUES('repair','one');
    INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('owner','owner@example.invalid','Owner','owner','active',1)`)
  const request = crypto.randomUUID(), ctx = { db, now: '2026-03-01T08:00:00.000Z' }
  const send = email => accept(ctx, { id: 'one' }, new URLSearchParams({ release: 'one', request, email, consent: 'on',
    question: 'Please cancel' }), false, undefined, asks)
  const { id } = await send('mistake@example.invalid')
  // As left by 0056 after a v0.1.47 resend with no retained history.
  db.sql.prepare('UPDATE lead_receipts SET resent=1 WHERE id=?').run(id)
  const { assessmentRef } = db.sql.prepare('SELECT assessment_ref AS assessmentRef FROM lead_receipts WHERE id=?').get(id)
  assert.notEqual((await send('correct@example.invalid')).id, id)
  await assert.rejects(commands['lead.qualify']({ ...ctx, qualificationAgent: { sponsor: 'owner', agentId: 'writer', operationId: 'op' } },
    { releaseId: 'one', assessmentRef, criterion: 'fit-v1', version: 0, ...yes }), { status: 409 })
})

test('a late POST for an erased or expired address cannot put its details on a later address', async t => {
  for (const erased of [true, false]) {
    const db = store()
    t.after(() => db.close())
    form(db.sql)
    db.sql.exec("INSERT INTO tw_routes VALUES ('repair','one')")
    const request = crypto.randomUUID(), ctx = { db, actor: 'owner', now: '2026-03-01T08:00:00.000Z' }
    const send = fields => accept(ctx, { id: 'one' },
      new URLSearchParams({ release: 'one', request, consent: 'on', ...fields }), false, undefined, asks)
    const original = { email: 'mistake@example.invalid', question: 'I can approve', telephone: '202 555 0101' }
    const first = await send(original)
    if (erased) await eraseLead(ctx, 'one', first.id)
    ctx.now = erased ? '2026-03-02T08:00:00.000Z' : '2026-04-02T08:00:00.000Z'
    await send({ email: 'ari@example.invalid', question: 'Ask the treasurer' })
    await send(original)
    await send({ ...original, telephone: '' })
    await expireLeads(ctx)
    const kept = db.sql.prepare('SELECT email,question,telephone,answer_history FROM lead_receipts WHERE email IS NOT NULL').all()
    assert.deepEqual(kept.map(row => Object.values(row)), [['ari@example.invalid', 'Ask the treasurer', null, '[]']])
  }
})

test('conflicting edits cannot both replace an answer, and a full history never drops the first wording', async t => {
  const db = store()
  t.after(() => db.close())
  form(db.sql)
  db.sql.exec("INSERT INTO tw_routes VALUES ('repair','one')")
  const request = crypto.randomUUID(), ctx = { db, now: '2026-03-01T08:00:00.000Z' }
  const post = (email, question) => accept(ctx, { id: 'one' },
    new URLSearchParams({ release: 'one', request, email, question, consent: 'on' }), false, undefined, asks)
  const { id } = await post('ari@example.invalid', 'First')
  const send = question => newestAnswers(db, { releaseId: 'one', form: request, first: id, id, delivery: 'retry',
    question, telephone: null, now: ctx.now })
  const read = () => db.sql.prepare('SELECT question,resent,answer_history FROM lead_receipts').get()
  const results = await Promise.allSettled([send('Second'), send('Other')])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(results.find(result => result.status === 'rejected').reason.status, 409)
  for (let i = 2; i <= 8; i++) {
    const [first, duplicate] = await Promise.all([send('Word ' + i), send('Word ' + i)])
    assert.deepEqual(duplicate, first)
  }
  const full = read()
  assert.equal(full.resent, 8)
  assert.equal(JSON.parse(full.answer_history)[0].previous, 'First')
  await assert.rejects(send('One more'), { status: 409 })
  await assert.rejects(post('other@example.invalid', 'One more'), { status: 409 })
  assert.equal(db.sql.prepare('SELECT count(*) AS n FROM lead_receipts').get().n, 1)
  await send(full.question)
  assert.deepEqual(read(), full)
})
