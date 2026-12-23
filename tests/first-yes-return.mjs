// TROWEL_V037_DIST is the untouched build from fc73f40485f9ea8e78f8b237997cedee96cfc0d5.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy } from './agent-signing.mjs'
import { contactPolicy, fixture } from './reply-fixture.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

test('v0.1.37 runs on a store with 0045 and 0046, and the lasting yes and what it held come back with the update',async t=>{
  const old = process.env.TROWEL_V037_DIST
  assert.ok(old)
  const dir = await mkdtemp('.first-yes-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(old+'/server/assets',dir+'/server/assets',{recursive:true})
  await cp('dist',dir,{recursive:true})
  const site = await fixture(t,dir+'/server/wrangler.json',undefined,autonomousPolicy())
  const hold = args => site.send(args,'approval_required')
  const {adopt,cookie,database,messages,origin,post,qualified,rebind,request,send,suppress} = site
  const swap = async build => {
    await cp(build,dir,{recursive:true})
    await rebind([])
    assert.equal((await request(origin+'/health')).status,200)
    const ledger = await (await database()).prepare('SELECT name,sha256,state FROM _rer_deploy_migrations ORDER BY rowid').all()
    assert.deepEqual(ledger.results,spec.migrations.map(({name,sha256})=>({name,sha256,state:'applied'})))
  }
  const decide = async (id,yes) => {
    const path = '/agents/api/approvals/'+id
    const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
    return (await post(path+'/approve',{revision,summary_sha256,...(yes && {yes})},{cookie})).json()
  }
  const yeses = async () => JSON.stringify((await (await database()).prepare('SELECT * FROM agent_door_standing_approvals').all()).results)
  const sent = () => messages.map(mail=>mail.body.to[0].split('@')[0])

  const waiting = await qualified('waiting@example.invalid'), first = await qualified('first@example.invalid')
  const unanswered = await hold(waiting.args)
  assert.equal((await decide(await hold(first.args),'standing')).approval.state,'executed')
  const kept = await yeses()
  assert.match(kept,/trowel\.inquiry-reply/)

  await swap(old)
  // The earlier version asks nobody first, and cannot open the first ask that was waiting.
  assert.equal((await decide(unanswered)).approval.code,'approval_evidence_changed')
  assert.equal((await send((await qualified('earlier@example.invalid')).args)).disposition,'accepted')
  const stopped = await qualified('stopped@example.invalid')
  await suppress(stopped.item)
  await send(stopped.args,'revision_conflict')
  const asks = contactPolicy()
  asks.rules = asks.rules.map(rule=>rule.class==='external' ? {...rule,do:'approval',approver:['person:owner'],wait:'P30D'} : rule)
  await adopt(asks)
  const later = await qualified('held@example.invalid'), held = await hold(later.args)
  assert.equal(await yeses(),kept)

  await swap('dist')
  // The earlier version asked without the whole answer apart from its labels, so that yes sends nothing. Asked again, it goes out.
  assert.equal((await decide(held)).approval.code,'approval_evidence_changed')
  assert.deepEqual(sent(),['first','earlier'])
  assert.equal((await decide(await hold({...later.args,idempotency_key:randomUUID()}))).approval.state,'executed')
  await adopt(autonomousPolicy())
  assert.equal((await send((await qualified('later@example.invalid')).args)).disposition,'accepted')
  assert.equal(await yeses(),kept)
  assert.deepEqual(sent(),['first','earlier','held','later'])
  // Nobody looked at the address of the three the earlier version took. That is not the same as no label.
  const labels = await (await database()).prepare("SELECT labels, COUNT(*) AS leads FROM tw_outcome_receipts WHERE kind='lead' GROUP BY labels").all()
  assert.deepEqual(labels.results,[{labels:null,leads:3},{labels:'{}',leads:3}])
})
