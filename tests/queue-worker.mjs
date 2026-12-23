// Run after build. Populate both queues through MCP on the migrated, local Worker.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { reviewPages } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/review-pages.mjs'
import surface from '../agent-surface.json' with {type:'json'}
import { heldPolicy } from './agent-signing.mjs'
import { worker } from './hosted-worker.mjs'

async function populate({database, adopt, call}) {
  const db = await database()
  const email = 'editor@example.invalid'
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('editor',?,'Site editor','admin','active',1)`).bind(email).run()
  await db.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES(?,'editor',1,'active','editor-subject','admin')`).bind(email).run()
  const editor = (sub, scope) => ({email, sub:'editor-subject', act:{sub,name:'Draft writer'}, scope})
  const draft = (title, agent) => call('change.save_draft', {previous:null,draft:{title,body:'Synthetic copy'}},
    'approval_required', editor(agent,'trowel:change:write'))
  const review = () => call('workspace.version', {}, undefined, editor('reader','trowel:workspace:read'))

  // A named reviewer, distinct from the editor who sponsored all these calls.
  const policy = heldPolicy()
  policy.reviewers = ['person:owner']
  policy.rules[0].approver = ['person:owner']
  await adopt(policy)
  await review()
  const reviewId = await db.prepare('SELECT id FROM agent_door_reviews').first('id')
  assert.ok(reviewId)

  // Choose the other reviewer for subsequent reads before opening the holds,
  // so the exact approval revision stays current through the decision.
  policy.reviewers = ['person:editor-subject']
  // One agent can leave at most 200 requests waiting.
  const others = ['other','another']
  for (const agent of others) policy.rules.push({id:agent,class:'sensitive',agent,do:'approval',approver:['person:editor-subject'],wait:'PT1H'})
  await adopt(policy)
  const exact = await draft('Selected draft','selected')
  const changed = await draft('Changed authority','selected')
  for (let i=0; i<400; i++) await draft('Other draft '+i,others[i%2])
  for (let i=0; i<400; i++) await review()
  const expected = {approvals:[changed,exact], reviews:[reviewId]}
  for (const queue of Object.keys(expected)) {
    assert.equal(await db.prepare(`SELECT count(*) AS n FROM agent_door_${queue}`).first('n'),400+expected[queue].length)
  }
  return expected
}

const queues = ['approvals','reviews']
const api = queue => '/agents/api/'+queue

async function discover(rpc, auth) {
  const response = await rpc('tools/list', {}, auth)
  assert.equal(response.status,200)
  const {result} = await response.json()
  assert.equal(result.cacheScope,'private')
  return result.tools.map(tool => [tool.name,tool._meta['com.runeditrun/scope']])
}

const draftReader = {scope:'trowel:page:read'}
const registry = surface.tools.map(tool => [tool.name,tool.scope])

async function beforeRefresh(read, expected, rpc) {
  assert.deepEqual(await discover(rpc,draftReader),registry.filter(([name])=>!name.startsWith('trowel.stops.') && name!=='trowel.lead.stops' && name!=='trowel.lead.record_stop' && name!=='trowel.lead.suppress' && name!=='trowel.lead.reply_history' && name!=='trowel.lead.reply' && name!=='trowel.lead.propose_reply' &&name!=='trowel.lead.reply_status' && name!=='trowel.experiment.qualification' && name!=='trowel.lead.assessment' && name!=='trowel.lead.qualify' && name!=='trowel.lead.confirm' && name!=='trowel.lead.qualification'))
  const page = await read('/agents')
  assert.equal(page.status,200)
  const html = await page.text()
  assert.match(html,/Nothing is waiting for you/)
  assert.doesNotMatch(html,/Older (approvals|reviews)/)
  const approvals = await read(api('approvals'))
  assert.equal(approvals.headers.get('link'),null)
  assert.deepEqual(await approvals.json(),{approvals:[]})
  const reviews = await reviewPages({personRequest:read})
  assert.deepEqual(reviews.map(row=>row.id),expected.reviews)
}

async function checkLists({request,origin}, read, expected) {
  const paths = {}
  for (const queue of queues) {
    let path = api(queue)
    for (const offset of [201,1]) {
      const page = await read(path)
      assert.equal(page.status,200)
      assert.deepEqual(await page.json(),{[queue]:[]})
      const link = page.headers.get('link')
      assert.equal(link,'<'+api(queue)+'?after='+(expected[queue].length+offset)+'>; rel="next"')
      path = link.slice(1,link.indexOf('>'))
      const unsigned = await request(origin+path)
      assert.equal(unsigned.status,401)
      assert.deepEqual(await unsigned.json(),{code:'unauthenticated'})
    }
    const last = await read(path)
    assert.equal(last.status,200)
    assert.equal(last.headers.get('link'),null)
    const body = await last.json()
    assert.deepEqual(Object.keys(body),[queue])
    assert.deepEqual(body[queue].map(item=>item.id),expected[queue])
    assert.doesNotMatch(JSON.stringify(body),/Other draft/)
    paths[queue] = path
    for (const invalid of ['0','02','2&after=3','9007199254740992']) {
      const bad = await read(api(queue)+'?after='+invalid)
      assert.equal(bad.status,400)
      assert.deepEqual(await bad.json(),{code:'invalid_arguments'})
    }
  }
  const reviews = await reviewPages({personRequest:read})
  assert.deepEqual(reviews.map(row=>row.id),expected.reviews)
  return paths
}

async function checkDashboard(read, expected) {
  const revision = 'selected-page'
  const cursors = {revision}
  async function dashboard(path) {
    const response = await read(path)
    assert.equal(response.status,200)
    const html = await response.text()
    assert.doesNotMatch(html,/Other draft|Nothing is waiting for you/)
    assert.ok(html.includes('href="/app?revision='+revision+'"'))
    for (const queue of queues) {
      const ids = [...html.matchAll(queue==='approvals' ? /data-approval-id="([^"]+)"/g : /data-review-id="([^"]+)"/g)]
      const oldest = cursors[queue+'After'] === String(expected[queue].length+1)
      assert.deepEqual(ids.map(m=>m[1]),oldest ? expected[queue] : [])
    }
    return html
  }
  async function follow(html, queue, position) {
    const label = (position ? 'Older ' : 'Newest ')+queue
    const href = html.match(new RegExp('href="(/agents[^"]*)">'+label+'</a>'))?.[1]
    assert.ok(href,label)
    const url = new URL(href.replaceAll('&amp;','&'),'https://worker.invalid')
    if (position) cursors[queue+'After'] = String(position)
    else delete cursors[queue+'After']
    assert.deepEqual(Object.fromEntries(url.searchParams),cursors)
    assert.equal(url.hash,'#'+queue+'-title')
    return dashboard(url.pathname+url.search)
  }
  let page = await dashboard('/agents?revision='+revision)
  for (const offset of [201,1]) {
    for (const queue of queues) page = await follow(page,queue,expected[queue].length+offset)
  }
  assert.doesNotMatch(page,/>Older (approvals|reviews)</)
  assert.ok(page.includes('href="/agents/approvals/'+expected.approvals[1]+'"'))
  assert.ok(page.includes('action="/agents/api/reviews/'+expected.reviews[0]+'/reviewed"'))
  page = await follow(page,'approvals')
  await follow(page,'reviews')
}

async function checkDecisions(site, read, expected, paths) {
  const {post,cookie,database,rebind} = site
  const [changed,exact] = expected.approvals
  const [reviewId] = expected.reviews
  const detail = id => api('approvals')+'/'+id
  const decide = (id,body) => post(detail(id)+'/approve',body,{cookie})
  const mark = id => post(api('reviews')+'/'+id+'/reviewed',{},{cookie})
  const choice = async id => {
    const {approval:{revision,summary_sha256}} = await (await read(detail(id))).json()
    return {revision,summary_sha256}
  }
  const evidence = await choice(exact), stale = await choice(changed)
  const form = await (await read('/agents/approvals/'+exact)).text()
  assert.ok(form.includes('action="'+detail(exact)+'/approve"') && form.includes(evidence.summary_sha256))
  for (const [change,code] of [[{revision:0},'revision_conflict'],[{summary_sha256:'wrong'},'approval_summary_mismatch']]) {
    const mismatch = await decide(exact,{...evidence,...change})
    assert.equal(mismatch.status,409)
    assert.equal((await mismatch.json()).code,code)
  }

  const db = await database()
  const owner = await db.prepare("SELECT id FROM oa_operators WHERE role='owner'").first('id')
  const hidden = async queue => db.prepare('SELECT id FROM agent_door_'+queue+' ORDER BY rowid DESC LIMIT 1').first('id')
  assert.equal((await read(detail(await hidden('approvals')))).status,403)
  assert.equal((await mark(await hidden('reviews'))).status,403)
  async function checkExact() {
    const {approval} = await (await decide(exact,evidence)).json()
    assert.equal(approval.state,'executed')
    assert.deepEqual(approval.approvals.map(mark=>mark.person),[owner])
  }
  await checkExact()
  await db.prepare("UPDATE oa_operators SET status='inactive' WHERE id='editor'").run()
  const {approval:lost} = await (await decide(changed,stale)).json()
  assert.deepEqual([lost.state,lost.code],['refused','sponsor_unavailable'])
  await site.stop()
  for (const queue of queues) assert.deepEqual(await (await read(paths[queue])).json(),{[queue]:[]})
  assert.equal((await decide(exact,evidence)).status,403)
  assert.equal((await mark(reviewId)).status,403)
  await rebind([])
  for (const queue of queues) assert.deepEqual(await (await read(paths[queue])).json(),{[queue]:[]})
  await (await database()).prepare('UPDATE bs_settings SET stopped=0').run()
  await rebind([])

  const resumed = await database()
  assert.equal(await resumed.prepare("SELECT count(*) AS n FROM agent_door_approvals WHERE state='refused' AND json_extract(result,'$.code')='sponsor_unavailable'").first('n'),401)
  await checkExact()
  const {review} = await (await mark(reviewId)).json()
  assert.deepEqual([review.state,review.marked_by,review.version],['reviewed',owner,1])
  const {approval} = await (await decide(changed,stale)).json()
  assert.deepEqual([approval.state,approval.code],['refused','sponsor_unavailable'])
}

test('both queues cross two empty windows on populated storage', async t => {
  // Supply the saved starting dist to repeat the upgrade and rollback in place.
  const before = process.env.TROWEL_BEFORE_DIST
  const dir = before ? await mkdtemp('.queue-') : 'dist'
  if (before) {
    t.after(()=>rm(dir,{recursive:true,force:true}))
    await cp(before,dir,{recursive:true})
  }
  const site = await worker(t, undefined, undefined, {fixturePreparation:true,wrangler:dir+'/server/wrangler.json'})
  const {origin,cookie,request,rebind,database} = site
  const read = path => request(origin+path,{headers:{cookie}})
  const expected = await populate(site)
  if (before) {
    await beforeRefresh(read,expected,site.rpc)
    t.diagnostic('Before refresh: no Older links or approval continuation. Reviews reachable by API.')
    await cp('dist',dir,{recursive:true})
  }
  await rebind([])
  assert.deepEqual(await discover(site.rpc),registry)
  assert.deepEqual(await discover(site.rpc,draftReader),registry.filter(([,scope])=>scope===draftReader.scope))
  await site.call('change.save_draft',{previous:null,draft:{title:'Denied',body:'Synthetic copy'}},403,draftReader)
  const paths = await checkLists(site,read,expected)
  await checkDashboard(read,expected)
  t.diagnostic('After refresh: approvals 0/0/2, reviews 0/0/1. Both Older and Newest links preserve the other cursor.')
  await checkDecisions(site,read,expected,paths)
  const retained = async () => {
    const db = await database()
    const rows = await db.prepare('SELECT title FROM tw_editorial_drafts').all()
    assert.deepEqual(rows.results,[{title:'Selected draft'}])
    const {approvals} = await (await read(paths.approvals)).json()
    assert.deepEqual(approvals.map(row=>row.state),['refused','executed'])
    const {reviews} = await (await read(paths.reviews)).json()
    assert.deepEqual(reviews.map(row=>row.state),['reviewed'])
  }
  await rebind([])
  await retained()
  t.diagnostic('Stop survived restart. One exact decision, one unavailable sponsor, one marked review.')
  if (before) {
    await cp(before,dir,{recursive:true})
    await rebind([])
    await beforeRefresh(read,expected,site.rpc)
    assert.equal((await (await read(api('approvals')+'/'+expected.approvals[1])).json()).approval.state,'executed')
    await cp('dist',dir,{recursive:true})
    await rebind([])
    await retained()
    t.diagnostic('Rollback and re-upgrade retained one draft, both approval outcomes and the review.')
  }
})
