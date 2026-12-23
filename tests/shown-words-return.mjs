// TROWEL_V038_DIST is the untouched build from 5e1c795c735ef67c8feab3240208336831ccf274.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { autonomousPolicy, heldPolicy } from './agent-signing.mjs'
import { checks, step } from './hosted-worker.mjs'
import { access, fixture } from './reply-fixture.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

test('a v0.1.38 store updates and goes back without a migration, and a yes runs only what its request showed',async t=>{
  const old = process.env.TROWEL_V038_DIST
  assert.ok(old)
  const dir = await mkdtemp('.shown-words-return-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  // The host enumerates modules once. Register both sets of hashed chunks at boot.
  await cp('dist/server/assets',dir+'/server/assets',{recursive:true})
  await cp(old,dir,{recursive:true})
  const site = await fixture(t,dir+'/server/wrangler.json')
  const {adopt,call,database,messages,origin,post,qualified,rebind,request,send} = site
  let {cookie} = site
  const swap = async build => {
    await cp(build,dir,{recursive:true})
    await rebind([])
    assert.equal((await request(origin+'/health')).status,200)
    const ledger = await (await database()).prepare('SELECT name,sha256,state FROM _rer_deploy_migrations ORDER BY rowid').all()
    assert.deepEqual(ledger.results,spec.migrations.map(({name,sha256})=>({name,sha256,state:'applied'})))
  }
  const decide = async id => {
    const path = '/agents/api/approvals/'+id
    const {approval:{revision,summary_sha256}} = await (await request(origin+path,{headers:{cookie}})).json()
    const {approval} = await (await post(path+'/approve',{revision,summary_sha256},{cookie})).json()
    return approval.state==='executed' ? 'executed' : approval.code
  }
  const count = async table => (await (await database()).prepare('SELECT count(*) AS n FROM '+table).first()).n

  // Everything a yes covers is prepared while nothing has to wait.
  const buyers = []
  for (const name of ['one','two','three']) buyers.push(await qualified(name+'@example.invalid'))
  const {id:observationId} = await call('search.snapshot_import',step('search.snapshot_import'))
  const page = async slug => (await call('change.propose',{...step('change.propose'),observationId,slug})).revision.id
  const pages = [await page('first-page'),await page('second-page')]
  const plan = async slug => (await call('page.import_plan',{campaign:slug,kind:'source',source:{provider:'unbounce',
    pages:[{url:'https://go.site.test/'+slug,targetPath:'/p/'+slug,variant:'A'}]}})).planId
  const plans = {first:await plan('first'),second:await plan('second')}
  await adopt(heldPolicy())
  // New keys each time: a request that ended is asked again as new work.
  const ask = async (round,buyer) => ({
    record: await call('search.snapshot_import',{...step('search.snapshot_import'),query:'searches in round '+round},'approval_required'),
    reply: await send({...buyer.args,idempotency_key:randomUUID()},'approval_required'),
    publish: await call('release.publish',{revisionId:pages[round],expected:null,operation:'round-'+round},'approval_required'),
    apply: await call('page.import_apply',{campaign:Object.keys(plans)[round],planId:Object.values(plans)[round]},'approval_required'),
  })
  const answers = async asked => {
    const found = {}
    for (const [kind,id] of Object.entries(asked)) found[kind] = await decide(id)
    return found
  }
  const changed = {record:'approval_evidence_changed',reply:'approval_evidence_changed',publish:'executed',apply:'executed'}
  const records = await count('tw_observations')

  const before = await ask(0,buyers[0])
  await swap('dist')
  // From v0.1.40 on the owner opens Trowel from the Business before they decide.
  cookie = await site.open()
  assert.deepEqual(await answers(before),changed)
  assert.deepEqual([messages.length,await count('tw_observations')],[0,records])
  // Asked again, the request shows the words, and the yes runs them.
  const again = await send({...buyers[0].args,idempotency_key:randomUUID()},'approval_required')
  const {approval} = await (await request(origin+'/agents/api/approvals/'+again,{headers:{cookie}})).json()
  assert.equal(approval.summary.text,buyers[0].args.text)
  assert.equal(await decide(again),'executed')
  assert.equal(messages.length,1)

  const later = await ask(1,buyers[1])
  await swap(old)
  assert.deepEqual(await answers(later),changed)
  assert.equal(messages.length,1)
  await adopt(autonomousPolicy())
  const {releaseId,id} = buyers[0].item
  assert.equal(await checks(site).change('erase',{releaseId,id}),303)
  assert.equal((await call('lead.reply_status',buyers[0].selection,undefined,access)).eligibility,'erased')

  // The newer version clears what the older one left of the person.
  await swap('dist')
  const words = async () => (await (await database()).prepare(`SELECT count(*) AS n FROM agent_door_approvals
    WHERE json_extract(saved,'$.summary.target.id')=?`).bind(buyers[0].selection.replyRef).first()).n
  assert.ok(await words())
  await site.scheduled()
  assert.equal(await words(),0)
  await adopt(heldPolicy())
  assert.equal(await decide(await send({...buyers[2].args,idempotency_key:randomUUID()},'approval_required')),'executed')
  assert.equal(messages.length,2)
})
