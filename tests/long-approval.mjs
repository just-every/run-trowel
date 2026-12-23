// A person has 30 days to answer a held request, or the wait the company's policy names. The owner's Business can show
// a held answer to an inquiry, and a lasting yes lets later ones go to whom Trowel may still write.
// Built Worker, real agent door and D1. Only the clock and the mail provider are simulated.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { checks } from './hosted-worker.mjs'
import { movableBuild } from './moved-clock.mjs'
import { access, fixture } from './reply-fixture.mjs'

const minute = 60_000, day = 86_400_000

test('a held request waits for its person, runs once and ends with withdrawn authority', async t => {
  const site = await fixture(t, await movableBuild(t, process.env.TROWEL_APPROVAL_BUILD))
  const { request, origin, cookie, post, rpc, adopt, database, scheduled, qualified, messages } = site
  let ahead = 0
  const now = Date.now.bind(Date)
  t.mock.method(Date, 'now', () => now() + ahead)

  // The newest signed policy. Renewing it keeps its sequence and revision.
  let document, revoked, version = 2 // The fixture adopted the first two.
  const push = async () => adopt(document, { seq: version, revision: version, ...(revoked && { revoked }) })
  const change = async (next, withdrawn = revoked) => {
    document = next
    revoked = withdrawn
    version++
    await push()
  }
  const held = (wait = 'P30D', ...rules) => {
    const policy = autonomousPolicy()
    policy.rules.push({ id: 'hold', class: 'sensitive', do: 'approval', approver: ['person:owner'], wait }, ...rules)
    return policy
  }
  async function travel(to) {
    ahead = to
    assert.equal((await request(origin + '/__clock?ahead=' + to)).status, 204)
    // The owner signs in again after a week; the Business keeps renewing its envelope and the schedule keeps running.
    await (await database()).prepare('UPDATE oa_sessions SET expires_at=?').bind(Date.now() + day).run()
    await push()
    await scheduled()
  }

  // Each call carries a new five-minute bearer with its own consent, as a Business without day-long keys issues them.
  const bearer = extra => ({ jti: randomUUID(), consent: randomUUID(), exp: Math.floor(Date.now() / 1000) + 300, ...extra })
  async function call(held, auth = bearer(held.auth.act && { act: held.auth.act })) {
    const response = await rpc('tools/call', { name: 'trowel.' + held.tool, arguments: held.args }, { ...auth, ...held.scope })
    const { result, error } = await response.json()
    const meta = result?._meta ?? {}
    const problem = result?.isError ? JSON.parse(result.content[0].text) : error?.data
    const approval = meta['com.runeditrun/approval'] ?? meta['com.runeditrun/error']?.approval
    const receipt = meta['com.runeditrun/receipt']
    return { approval, receipt, code: problem?.code ?? (receipt ? 'receipt' : approval ? 'pending' : String(response.status)) }
  }
  async function ask(tool, args, extra, scope) {
    const asked = { tool, args: { ...args, idempotency_key: randomUUID() }, scope, auth: bearer(extra) }
    const { approval } = await call(asked, asked.auth)
    assert.ok(approval?.id, tool + ' was not held')
    return { ...asked, id: approval.id, days: Math.round((Date.parse(approval.expires_at) - Date.now()) / day * 100) / 100 }
  }
  const draft = (title, extra) => ask('change.save_draft', { previous: null, draft: { title, body: 'Synthetic' } }, extra)
  async function decide({ id }, action = 'approve') {
    const path = '/agents/api/approvals/' + id
    const { approval } = await (await request(origin + path, { headers: { cookie } })).json()
    const { revision, summary_sha256 } = approval
    const answer = await (await post(path + '/' + action, { revision, summary_sha256 }, { cookie })).json()
    const { state, code } = answer.approval ?? answer
    return [state, code].filter(Boolean).join(' ')
  }
  // What the store holds before anyone clicks: a withdrawal closes the request itself.
  const closed = async ({ id }) => {
    const row = await (await database()).prepare('SELECT state,result,saved FROM agent_door_approvals WHERE id=?').bind(id).first()
    return [row.state, JSON.parse(row.result ?? '{}').code ?? JSON.parse(row.saved).withdrawn].filter(Boolean).join(' ')
  }
  const written = async title => (await (await database())
    .prepare('SELECT count(*) AS n FROM tw_editorial_drafts WHERE title=?').bind(title).first('n'))
  // The answer, then what the same call with the same key and a later bearer returns, and how often it ran.
  const once = async (request, title) => {
    const waiting = await call(request)
    const answered = await decide(request)
    const again = await decide(request)
    const first = await call(request), second = await call(request)
    return { same: waiting.approval?.id === request.id, answered, again, collected: first.code,
      oneReceipt: !!first.receipt && first.receipt.id === second.receipt?.id, ran: await written(title) }
  }

  // Work to answer is prepared while nothing is held.
  const late = await qualified('late@example.invalid'), blocked = await qualified('blocked@example.invalid')
  const observed = {}
  observed.advertised = (await (await request(origin + '/.well-known/oauth-protected-resource/mcp')).json()).bearer_max_lifetime_seconds ?? null
  await change(held())
  const six = await draft('six'), next = await draft('next'), month = await draft('month'), expired = await draft('expired')
  const no = await draft('no'), key = await draft('key'), consent = await draft('consent')
  const agent = await draft('agent', { act: { sub: 'other', name: 'Other' } })
  const reply = await ask('lead.reply', late.args, undefined, access)
  const forbidden = await ask('lead.reply', blocked.args, undefined, access)
  observed.days = [six.days, reply.days]

  await travel(6 * minute)
  observed.sixMinutes = await once(six, 'six')
  observed.no = [await decide(no, 'reject'), await decide(no)]
  observed.revokedKey = await site.retire(key.auth).then(async () => [await closed(key), await decide(key)], () => 'revocation refused')
  await change(held(), { agents: ['other'], consents: [consent.auth.consent] })
  observed.revokedConsent = [await closed(consent), await decide(consent)]
  observed.revokedAgent = [await closed(agent), await decide(agent)]

  await travel(25 * 60 * minute)
  observed.twentyFiveHours = await once(next, 'next')
  await change(held('P30D', { id: 'no-contact', class: 'external', do: 'blocked' }))
  observed.forbidden = [await decide(forbidden), messages.length]
  await change(held())

  await travel(29 * day)
  observed.twentyNineDays = await once(month, 'month')
  // A late yes, pressed twice at once and once more.
  await Promise.all([decide(reply), decide(reply)])
  observed.lateMail = [await decide(reply), (await call(reply)).code, messages.length]

  await travel(31 * day)
  observed.thirtyOneDays = [await decide(expired), (await call(expired)).code, await written('expired')]
  const paused = await draft('paused')
  const pause = value => post('/agents/api/pause', { paused: value }, { cookie })
  await pause(true)
  const atPause = await closed(paused)
  await pause(false)
  observed.pause = [atPause, await decide(paused)]
  await change(held('P1D'))
  observed.companyWait = (await draft('short')).days
  const stopped = await draft('stopped')
  await site.stop()
  observed.stop = [await closed(stopped), await decide(stopped)]
  observed.neverRan = []
  for (const title of ['no', 'key', 'consent', 'agent', 'paused', 'stopped']) observed.neverRan.push(await written(title))

  const ran = { same: true, answered: 'executed', again: 'executed', collected: 'receipt', oneReceipt: true, ran: 1 }
  const lost = 'refused approval_authority_lost'
  assert.deepEqual(observed, {
    advertised: 86400,
    days: [30, 30],
    sixMinutes: ran,
    no: ['rejected', 'rejected'],
    revokedKey: [lost, lost],
    revokedConsent: [lost, lost],
    revokedAgent: [lost, lost],
    twentyFiveHours: ran,
    forbidden: ['refused policy_blocked', 0],
    twentyNineDays: ran,
    lateMail: ['executed', 'receipt', 1],
    thirtyOneDays: ['approval_expired', 'approval_expired', 0],
    pause: [lost, lost],
    companyWait: 1,
    stop: ['refused sponsor_unavailable', 'forbidden'],
    neverRan: [0, 0, 0, 0, 0, 0],
  })
})

test('the owner’s Today shows a held answer, and a lasting yes sends later ones once, never after a stop', async t => {
  // One rule for everything names no external work, so the first answer waits for the owner.
  const site = await fixture(t, undefined, undefined, autonomousPolicy())
  const { businessRead, capture, cookie, discovery, edge, messages, origin, plan, post, qualified, request, rpc, send, suppress } = site
  const kind = 'trowel.inquiry-reply'
  const shown = { 'Rer-Native-Approval-Owner-Authority': 'v1', 'Rer-Native-Approval-Policy-Change': 'v1', 'Rer-Business-Today': 'v1' }
  const asks = async () => (await discovery(access)).find(tool => tool.name === 'trowel.lead.reply')._meta['com.runeditrun/standing'].map(({ surface, yes }) => [surface, yes])
  const hold = async args => {
    const { result } = await (await rpc('tools/call', { name: 'trowel.lead.reply', arguments: args }, access)).json()
    const held = result._meta['com.runeditrun/error']?.business_request
    assert.equal(held?.tool, 'native_approval.reference', JSON.stringify(result))
    return held.arguments
  }
  const today = (asked, claims) => businessRead('native-approval-read', 'rer-native-approval-read+jwt',
    { manager: asked.actor, approval: asked.id, decision: asked.decision, ...claims }, shown)
  const lasting = async () => (await businessRead('standing-approvals-read', 'rer-standing-approvals-read+jwt', {}, shown)).body.standing
  const decide = async (id, yes) => {
    const path = '/agents/api/approvals/' + id
    const { approval: { revision, summary_sha256 } } = await (await request(origin + path, { headers: { cookie } })).json()
    return post(path + '/approve', { revision, summary_sha256, yes }, { cookie })
  }
  const fresh = args => ({ ...args, idempotency_key: randomUUID() })
  const during = async (action, args, code) => {
    edge.verify = async () => { await action(); return Response.json(edge.domain) }
    await send(args, code)
    edge.verify = undefined
  }

  const first = await qualified('first@example.invalid'), second = await qualified('second@example.invalid')
  assert.deepEqual(await asks(), [[kind, 'needed']])
  const asked = await hold(first.args)
  assert.doesNotMatch(JSON.stringify(asked), /@|Trials/)
  const open = await today(asked)
  assert.deepEqual([open.status, open.body.state, open.body.standing], [200, 'pending', true])
  assert.equal(open.body.ask.text, first.args.text)
  assert.match(open.body.ask.allows, /answer people who sent a request/)
  assert.doesNotMatch(JSON.stringify(open.body), /@/)
  assert.equal((await today(asked, { owner: 'another' })).status, 404)
  assert.deepEqual(await lasting(), [])

  // Pressed twice, the lasting yes sends the answer it was given for once.
  await Promise.all([decide(asked.id, 'standing'), decide(asked.id, 'standing')])
  assert.deepEqual(messages.map(mail => mail.body.to), [['first@example.invalid']])
  assert.equal((await today(asked)).body.state, 'executed')
  const [row, ...more] = await lasting()
  assert.deepEqual([row.surface, row.words, row.in_force, row.granted_by_approval, more], [kind, open.body.ask.allows, true, asked.id, []])
  assert.deepEqual(await asks(), [[kind, 'standing']])

  // The next one goes unasked and once, whatever is repeated.
  assert.equal((await send(second.args)).disposition, 'accepted')
  assert.equal((await send(second.args)).disposition, 'accepted')
  await send(fresh(second.args), 'revision_conflict')
  assert.deepEqual(messages.map(mail => mail.body.to), [['first@example.invalid'], ['second@example.invalid']])

  // It stands for nobody who opted out before or while the answer was prepared, and for no inquiry that is unassessed or erased.
  const stopped = await qualified('stopped@example.invalid')
  await suppress(stopped.item)
  await send(stopped.args, 'revision_conflict')
  await send(fresh((await plan(await capture('stopped@example.invalid', false))).args), 'revision_conflict')
  const stopping = await qualified('stopping@example.invalid')
  await during(() => suppress(stopping.item), stopping.args, 'revision_conflict')
  await send((await plan(await capture('unknown@example.invalid', false))).args, 'revision_conflict')
  const erased = await qualified('erased@example.invalid')
  assert.equal(await checks(site).change('erase', { id: erased.item.id, releaseId: erased.item.releaseId }), 303)
  await send(erased.args, 'revision_conflict')

  // Pause holds it. Taken back while the next answer is prepared, that one stays here and waits for the owner again.
  const last = await qualified('last@example.invalid')
  assert.equal((await post('/agents/api/pause', { paused: true }, { cookie })).status, 200)
  await send(last.args, 'agents_paused')
  assert.equal((await post('/agents/api/pause', { paused: false }, { cookie })).status, 200)
  const takeBack = async () => assert.equal((await post('/agents/api/standing/' + row.id + '/take-back', {}, { cookie })).status, 200)
  await during(takeBack, last.args, 'standing_approval_withdrawn')
  assert.deepEqual([await lasting(), await asks()], [[], [[kind, 'needed']]])
  assert.equal((await today(await hold(last.args))).body.state, 'pending')
  assert.equal(messages.length, 2)
})
