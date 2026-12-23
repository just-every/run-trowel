import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createPortability, readArchive } from '@runeditrun/rer/modules/portability'
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history'
import { portabilityPolicy } from '../scripts/installer/portability.mjs'
import { answered, withoutContacts } from '../src/trowel/leads/asks.ts'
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
