// Run after build. A local Worker, its migrated store, the public form, Requests and two MCP readers. No mail or receiver.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { assessment, checks, step, worker } from './hosted-worker.mjs'
import { grant, intake, manager, no, yes } from './delegated-qualification.mjs'
import { autonomousPolicy } from './agent-signing.mjs'

const hidden = html => Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([^"]+)"/g)].map(m => [m[1], m[2]]))
const email = 'ari@example.invalid'
const original = 'Please quote four seats. I can approve. <b>Office</b> ari@desk.invalid +1 202 555 0101'
const amended = 'Please quote four seats. Our treasurer must approve.'
const masked = 'Please quote four seats. I can approve. <b>Office</b> [address, see Requests] [number, see Requests]'

// Keep the same disposable D1 through each switch. For an upgrade, start with just the migrations through 0055.
const old = process.env.TROWEL_V047_DIST
async function installation(t, upgrade) {
  if (!old) return worker(t)
  const root = await mkdtemp('.request-return-')
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = upgrade ? root + '/dist' : root
  const migration = '0056_request_amendments.sql'
  if (upgrade) await cp('migrations/core', root + '/migrations/core', {
    recursive: true, filter: path => path < 'migrations/core/' + migration,
  })
  await cp((upgrade ? 'dist' : old) + '/server/assets', dir + '/server/assets', { recursive: true })
  await cp(upgrade ? old : 'dist', dir, { recursive: true })
  const site = await worker(t, undefined, undefined, { wrangler: dir + '/server/wrangler.json' })
  async function swap(build) {
    await cp(build, dir, { recursive: true })
    await site.rebind([])
    assert.equal((await site.request(site.origin + '/health')).status, 200)
  }
  return { ...site, swap, async upgrade() {
    // The host migrates only at startup. Run the real file once on the populated DB between the two builds.
    const { unstable_splitSqlQuery } = await import('wrangler')
    const sql = await readFile('migrations/core/' + migration, 'utf8')
    const sha = createHash('sha256').update(sql).digest('hex')
    await writeFile(dir + '/server/index.js', `export default { async scheduled(_, { DB }) {
      await DB.batch([...${JSON.stringify(unstable_splitSqlQuery(sql))}.map(statement => DB.prepare(statement)),
        DB.prepare("INSERT INTO _rer_deploy_migrations VALUES (?,?,'applied')").bind('${migration}','${sha}')])
    } }`)
    await site.rebind([])
    await site.scheduled()
    await swap('dist')
  } }
}

async function quotes(t, upgrade = false) {
  const site = await installation(t, upgrade)
  const { call, cookie, origin, request } = site
  const { id: observationId } = await call('search.snapshot_import', step('search.snapshot_import'))
  const { revision } = await call('change.propose', { ...step('change.propose'), observationId,
    form: { question: 'What should we know about the quote?', telephone: 'Only to discuss this quote.' } })
  const page = await call('release.publish', { revisionId: revision.id, expected: null, operation: revision.id })
  const releaseId = page.id
  assert.equal((await call('release.verify', { releaseId })).outcome, 'verified')
  const open = async () => hidden(await (await request(page.url)).text())
  const send = async (form, answers, status = 200) => {
    const body = new URLSearchParams({ ...form, email, consent: 'on', ...answers })
    const response = await request(origin + '/lead/' + revision.id, { method: 'POST', headers: { origin }, body })
    assert.equal(response.status, status)
    const html = await response.text()
    assert.doesNotMatch(html, /ari@|555 01|four seats|treasurer|assessmentRef|replyRef/)
    return html
  }
  const view = async path => (await request(origin + path, { headers: { cookie } })).text()
  const { report } = assessment(site)
  const list = (scope = intake.scope) => call('lead.requests', { releaseId }, undefined,
    { scope, act: { sub: 'reviewer', name: 'Returning reader' } })
  const measured = async () => (await call('campaign.results', { releaseId })).current.counts.leads
  const decisions = async () => (await report(releaseId)).releases[0]
  return { ...site, open, send, view, list, measured, decisions, releaseId }
}

test('a returning reader can compare a quote amendment, a delayed POST and a deliberate correction', async t => {
  const site = await quotes(t)
  const { call, cookie, origin, request, rebind, open, send, view, list, measured, decisions, releaseId } = site
  const { path, fields, save } = assessment(site)
  const { prepare, submit, select, read } = manager(site)
  const form = await open()
  const a = { question: original, telephone: '202 555 0111', marketing: 'on' }, b = { question: amended }
  const thanks = await send(form, a)
  const item = { id: (await list()).items[0].id, releaseId }
  // The fictional company independently verified the need and wanted follow-up before the amendment.
  const first = await prepare(item, yes)
  assert.equal((await submit(first)).version, 1)
  const owner = await fields(item), previous = await prepare(item, no)
  await send(form, b)
  await rebind([])
  const repeat = await send(form, a)
  await rebind([])
  const { items: [returned], senders } = await list()
  assert.equal(returned.visitorWrote, amended, 'a delayed copy must not put the original authority back')
  assert.match(thanks, /keep earlier wording/)
  assert.equal(hidden(thanks).request, form.request)
  await send(hidden(thanks), a, 409)
  assert.equal(returned.id, item.id)
  assert.deepEqual(senders, { requests: 1, addresses: 1 })
  assert.equal(await measured(), 1)
  assert.equal(returned.resendsWithoutHistory, undefined)
  assert.equal(returned.amendments.length, 1)
  const [change] = returned.amendments
  assert.deepEqual(change.previous, { visitorWrote: masked, leftTelephone: true })
  assert.deepEqual([change.version, change.confirmed, change.repeatedAfter], [1, false, 1])
  assert.ok(Date.parse(change.at) >= Date.parse(returned.capturedAt))
  assert.ok(Date.parse(change.repeatedAt) >= Date.parse(change.at))
  assert.doesNotMatch(JSON.stringify(returned), /ari@|555 01/)
  assert.deepEqual((await list('trowel:lead:read trowel:lead:reply')).items[0].amendments, returned.amendments)
  const plain = await list('trowel:lead:read')
  assert.equal(plain.items[0].hasAmendments, true)
  assert.doesNotMatch(JSON.stringify(plain), /visitorWrote|four seats|treasurer|ari@|555 01|assessmentRef/)
  const html = await view(path(item))
  assert.match(html, /I can approve\. &lt;b&gt;Office&lt;\/b&gt; ari@desk.invalid/)
  assert.match(html, /Earlier wording came back/)
  assert.ok(html.includes(amended) && html.includes('Marketing off') && html.includes('came again after change 1'))
  assert.doesNotMatch(html, /202 555 0111|<b>Office<\/b>/)
  assert.equal((await request(origin + path(item))).status, 303)
  assert.notEqual(returned.assessmentRef, previous.assessmentRef)
  await submit(previous, 'revision_conflict')
  assert.equal(await save(owner, 'ruled_out'), 409)
  assert.equal((await submit(first)).version, 1, 'lost acknowledgements stay historical')
  const current = await read(await select(item))
  assert.deepEqual([current.decision, current.version, current.recordedBy], ['unknown', 2, 'none'])
  assert.deepEqual(await decisions(), { releaseId, total: 1, qualified: 0, ruledOut: 0, unknown: 1 })
  if (old) {
    await site.swap(old)
    const [legacy] = (await list()).items
    assert.deepEqual([legacy.id, legacy.visitorWrote, legacy.amendments], [item.id, amended, undefined])
    assert.equal((await read(await select(item))).decision, 'unknown')
    await site.swap('dist')
    assert.deepEqual((await list()).items[0], returned)
  }

  // Only the public correction form can deliberately put earlier words back. A second click changes nothing.
  assert.match(repeat, /Replace my answers/)
  const correction = hidden(repeat)
  assert.ok(correction.correctAfter)
  await send(form, a)
  assert.deepEqual((await list()).items[0], returned)
  await send(correction, { ...a, email: 'other@example.invalid' }, 409)
  await send(correction, a)
  await send(correction, a)
  await rebind([])
  const { items: [corrected] } = await list()
  assert.equal(corrected.id, item.id)
  assert.equal(corrected.visitorWrote, masked)
  assert.deepEqual(corrected.amendments.map(c => [c.previous.visitorWrote, c.confirmed]), [[masked, false], [amended, true]])
  assert.match(await view(path(item)), /explicit correction/)
  assert.match(await view(path(item)), /Marketing off/)
  assert.equal((await read(await select(item))).decision, 'unknown')
  // With fresh independent evidence the manager can now record a new decision for this exact request.
  assert.equal((await submit(await prepare(item, yes))).version, 3)
  const again = hidden(await send(form, b))
  assert.equal((await read(await select(item))).version, 3)
  await send(again, b)
  await send(correction, a, 409)
  assert.equal((await read(await select(item))).decision, 'unknown')
  assert.equal((await list()).items[0].visitorWrote, amended)
  assert.equal(await measured(), 1)

  // Opening the page afresh is a different request, even with identical words and the same address.
  const separate = await open()
  const receipt = await send(separate, b)
  const both = await list()
  assert.deepEqual(both.senders, { requests: 2, addresses: 1 })
  assert.equal(both.counts.captured, 2)
  assert.equal(await measured(), 2)
  const other = both.items.find(row => row.id !== item.id)
  assert.equal(other.visitorWrote, amended)
  assert.equal(other.amendments, undefined)
  assert.equal(other.sameSenderAs, item.id)
  assert.equal(await checks(site).change('erase', item), 303)
  await send(form, a)
  await send(correction, a, 409)
  const left = await list()
  assert.deepEqual(left.items.map(row => row.id), [other.id])
  assert.doesNotMatch(await view(path(item)), /ari@|555 01|four seats|treasurer/)
  assert.equal(await measured(), 2)

  // Even before the first decision, a waiting assessment and an open owner form cover only the words they saw.
  const second = { id: other.id, releaseId }, zero = await fields(second)
  const proposal = await prepare(second, yes)
  const policy = autonomousPolicy()
  policy.rules.push({ id: 'review', class: 'sensitive', do: 'approval', approver: ['person:owner'], wait: 'PT1H' })
  await site.adopt(policy)
  const waiting = await manager(site).hold(proposal)
  // Back may reload the page, so the receipt itself offers the same form with a version check.
  assert.match(receipt, /Change my answers/)
  assert.equal(hidden(receipt).request, separate.request)
  await send(hidden(receipt), a)
  assert.equal((await waiting.decide()).code, 'revision_conflict')
  assert.equal(await save(zero, 'qualified'), 409)
  assert.equal(await save(await fields(second), 'ruled_out'), 303)
  await site.adopt(autonomousPolicy())
  assert.equal((await list()).items[0].amendments[0].confirmed, true)
  assert.equal((await decisions()).ruledOut, 1)
  await send(separate, {})
  assert.equal((await decisions()).unknown, 2)
  const month = (await call('lead.requests', { view: 'months' })).items[0]
  assert.deepEqual([month.asked, month.open, month.ruledOut], [2, 2, 0])

  // A saved intake read may contain older words even after the question is blank. Expiry takes them too.
  await site.adopt(policy)
  const approval = await call('lead.requests', { releaseId }, 'approval_required', intake)
  const url = '/agents/api/approvals/' + approval
  const { approval: { revision: rev, summary_sha256 } } = await (await request(origin + url, { headers: { cookie } })).json()
  assert.equal((await site.post(url + '/approve', { revision: rev, summary_sha256 }, { cookie })).status, 200)
  const saved = async () => JSON.stringify(await (await site.database()).prepare('SELECT saved,result FROM agent_door_approvals WHERE id=?').bind(approval).first())
  assert.match(await saved(), /treasurer/)
  await site.adopt(autonomousPolicy())
  await (await site.database()).prepare("UPDATE lead_receipts SET captured_at='2001-01-01' WHERE id=?").bind(second.id).run()
  assert.deepEqual((await list()).items, [])
  if (old) await site.swap(old)
  await site.scheduled()
  assert.doesNotMatch(await saved(), /treasurer|four seats/)
  if (old) await site.swap('dist')
  const db = await site.database()
  assert.equal(await db.prepare("SELECT count(*) AS n FROM lead_receipts WHERE answer_history<>'[]' OR confirmed_change IS NOT NULL").first('n'), 0)
  assert.equal(await measured(), 2)
})

if (old) for (const readFirst of [false, true]) test(`v0.1.47 cancellations survive 0056 with ${readFirst ? 'reads' : 'decisions'} first`, async t => {
  const site = await quotes(t, true)
  const { call, releaseId, open, send, list, view, decisions, measured, rebind } = site
  const { fields, path, save } = assessment(site)
  const { hold, prepare, read, select, submit } = manager(site)
  const cancel = 'Cancel my quote. Please do not follow up.'
  const ask = async question => {
    const form = await open()
    await send(form, { question })
    const { id } = (await list()).items[0]
    return { id, releaseId, form }
  }
  const pending = await ask('Quote for two'), delayed = await ask('Quote for six')
  const kept = await ask('Quote for five'), unchanged = await ask('Quote for nine')
  const revised = await ask('Quote for forty')
  await submit(await prepare(revised, no))
  const recorded = await prepare(kept, yes)
  await submit(recorded)
  const before = await select(kept)
  const proposal = await prepare(pending, yes), direct = await prepare(delayed, yes)
  const valid = await prepare(unchanged, yes), owner = await fields(delayed)
  const policy = autonomousPolicy()
  policy.rules.push({ id: 'review', class: 'sensitive', do: 'approval', approver: ['person:owner'], wait: 'PT1H' })
  await site.adopt(policy)
  const waiting = await hold(proposal), control = await hold(valid)
  await site.adopt(autonomousPolicy())
  for (const { form } of [pending, delayed]) await send(form, { question: cancel })
  await send(revised.form, { question: 'Actually, quote for eight.' })
  const carried = (await list()).items.filter(row => row.visitorWrote === cancel)
  assert.deepEqual(carried.map(row => row.assessmentRef).sort(), [proposal.assessmentRef, direct.assessmentRef].sort())
  const initial = { releaseId, total: 5, qualified: 1, ruledOut: 1, unknown: 3 }
  assert.deepEqual(await decisions(), initial)
  const ledger = async () => (await site.database()).prepare('SELECT name FROM _rer_deploy_migrations ORDER BY rowid DESC LIMIT 1').first('name')
  assert.equal(await ledger(), '0055_dealt_elsewhere.sql')
  await site.upgrade()
  assert.equal(await ledger(), '0056_request_amendments.sql')
  const ownerFirst = readFirst && await view(path(revised))
  const review = () => Promise.all([list(), list(), view(path(pending))])
  const first = readFirst && await review()
  await rebind([])

  // Neither a yes on a saved call nor a first direct write can apply to the replacement words.
  const { result } = await (await site.rpc('tools/call', { name: 'trowel.lead.qualify', arguments: direct }, grant)).json()
  const decision = await waiting.decide()
  assert.deepEqual({
    direct: result._meta['com.runeditrun/error']?.code, approval: [decision.state, decision.code],
    owner: await save(owner, 'qualified'), counts: await decisions(),
  }, {
    direct: 'revision_conflict', approval: ['refused', 'revision_conflict'], owner: 409, counts: initial,
  })
  const [a, b, html] = first || await review()
  assert.deepEqual(a, b)
  assert.deepEqual(await list(), a)
  const current = item => a.items.find(row => row.id === item.id)
  if (readFirst) assert.ok(ownerFirst.includes(current(revised).assessmentRef))
  assert.ok(html.includes(current(pending).assessmentRef))
  for (const [item, past] of [[pending, proposal], [delayed, direct]]) {
    const { assessmentRef, visitorWrote, amendments, resendsWithoutHistory } = current(item)
    assert.deepEqual([visitorWrote, amendments, resendsWithoutHistory], [cancel, undefined, true])
    assert.notEqual(assessmentRef, past.assessmentRef)
    await read({ releaseId, assessmentRef: past.assessmentRef }, 'record_unavailable')
    const now = await read({ releaseId, assessmentRef })
    assert.deepEqual([now.version, now.decision, now.recordedBy], [0, 'unknown', 'none'])
    await submit(past, 'revision_conflict')
  }
  assert.deepEqual(await select(kept), before)
  assert.equal((await submit(recorded)).version, 1)
  assert.equal((await control.decide()).state, 'executed')
  // The manager verified the cancellation independently. An owner editing the same version still conflicts.
  const alsoOpen = await fields(pending)
  assert.equal((await submit(await prepare(pending, no))).version, 1)
  assert.equal(await save(alsoOpen, 'qualified'), 409)
  assert.equal(await save(await fields(delayed), 'ruled_out'), 303)

  // The company separately verified fit and wanted follow-up for the smaller quote.
  assert.equal(current(revised).visitorWrote, 'Actually, quote for eight.')
  const fresh = await prepare(revised, yes)
  assert.equal(fresh.version, 1)
  await site.adopt(policy)
  const reviewed = await hold(fresh)
  await rebind([])
  assert.equal((await reviewed.decide()).state, 'executed')
  await site.adopt(autonomousPolicy())
  assert.equal((await read(await select(revised))).version, 2)
  const expected = { releaseId, total: 5, qualified: 3, ruledOut: 2, unknown: 0 }
  assert.deepEqual(await decisions(), expected)
  assert.equal(await measured(), 5)

  const retained = await list()
  const pause = async paused => assert.equal((await site.post('/agents/api/pause', { paused }, { cookie: site.cookie })).status, 200)
  await pause(true)
  await site.swap(old)
  assert.deepEqual(await site.discovery(grant), [])
  await call('lead.requests', { releaseId }, 'agents_paused', intake)
  assert.ok((await view(path(pending))).includes(cancel))
  await site.swap('dist')
  assert.deepEqual(await site.discovery(grant), [])
  await pause(false)
  assert.deepEqual(await list(), retained)
  assert.deepEqual(await decisions(), expected)
  const month = (await call('lead.requests', { view: 'months' })).items[0]
  assert.deepEqual([month.asked, month.open, month.ruledOut], [5, 3, 2])

  // Erasure and expiry retire the new references and evidence, without losing either capture.
  assert.equal(await checks(site).change('erase', { releaseId, id: pending.id }), 303)
  const db = await site.database()
  await db.prepare("UPDATE lead_receipts SET captured_at='2001-01-01' WHERE id=?").bind(revised.id).run()
  const remaining = { releaseId, total: 5, qualified: 2, ruledOut: 1, unknown: 2 }
  assert.deepEqual(await decisions(), remaining)
  await site.scheduled()
  assert.equal(await db.prepare(`SELECT count(*) AS n FROM lead_receipts r WHERE erased_at IS NOT NULL
    AND assessment_ref IS NULL AND confirmed_change IS NULL AND question IS NULL
    AND NOT EXISTS (SELECT 1 FROM lead_qualifications WHERE lead_id=r.id)`).first('n'), 2)
  assert.deepEqual(await decisions(), remaining)
  assert.equal(await measured(), 5)
})
