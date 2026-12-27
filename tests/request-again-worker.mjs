// What holds when a visitor sends the same open form again. Run after build. Only the mail provider is simulated.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { access, intake } from './reply-fixture.mjs'
import { assessment, checks } from './hosted-worker.mjs'
import { asked } from './one-decision-fixture.mjs'

const contact = /ana@|anna@|901820|555 0100|pumps|boilers/

test('the last question and number stand for the whole request, and an answer to an earlier send ends',async t=>{
  const site = await asked(t)
  const {write,status,args,propose,open,decide,stored,decisions,messages,call,origin,request,cookie,database,live,scheduled} = site
  const db = await database()
  const row = id => db.prepare('SELECT email,question,telephone,marketing FROM lead_receipts WHERE id=?').bind(id).first()
  const first = await write('ana@example.invalid',{question:'Do you fit pumps?',telephone:'+49 30 901820',marketing:'on'})
  const waiting = await propose(await args(first),'approval_required')
  // The very same send again changes nothing.
  await write('ana@example.invalid',{request:first.request,question:'Do you fit pumps?',telephone:'+49 30 901820',marketing:'on'})
  assert.equal((await status(first)).approval.outdated,false)

  // Other words, another number and one yes less.
  await write('ana@example.invalid',{request:first.request,question:'Do you fit boilers?',telephone:'030 555 0100'})
  assert.deepEqual(await row(first.id),{email:'ana@example.invalid',question:'Do you fit boilers?',telephone:'030 555 0100',marketing:0})
  assert.equal((await status(first)).approval.outdated,true)
  const page = await (await open(waiting)).text()
  assert.ok(page.includes('Do you fit boilers?') && page.includes('030 555 0100') && !page.includes('901820'))
  assert.notEqual((await decide(waiting)).approval?.state,'executed')
  assert.deepEqual([await decisions(first),messages.length],[[],0])

  // The address is corrected, and the yes that was taken back does not return.
  const again = await propose(await args(first),'approval_required')
  const second = await write('anna@example.invalid',{request:first.request,question:'Do you fit boilers?',marketing:'on'})
  assert.notEqual(second.id,first.id)
  assert.deepEqual([(await row(first.id)).marketing,(await row(first.id)).telephone,(await row(second.id)).telephone],[0,null,null])
  assert.equal((await status(first)).approval.outdated,true)
  assert.notEqual((await decide(again)).approval?.state,'executed')
  assert.deepEqual([await decisions(first),messages.length],[[],0])
  const right = await propose(await args(second),'approval_required')
  for (const id of [waiting,again,right]) assert.doesNotMatch(await stored(id),contact)
  assert.equal((await decide(right)).approval.state,'executed')
  assert.deepEqual(messages.map(({body})=>body.to),[['anna@example.invalid']])
  assert.deepEqual((await decisions(second)).map(({decision})=>decision),['qualified'])

  // Every address of the form takes the words along, into the download and out of here.
  const csv = async () => (await request(origin+'/app/contacts.csv',{headers:{cookie}})).text()
  assert.equal((await csv()).match(/Do you fit boilers\?/g).length,2)
  assert.doesNotMatch(await csv(),/pumps|901820|555 0100/)
  assert.doesNotMatch(JSON.stringify((await db.prepare('SELECT * FROM tw_outcome_receipts').all()).results),contact)
  const gone = {email:null,question:null,telephone:null,marketing:null}
  assert.equal(await checks(site).change('erase',{id:second.id,releaseId:second.releaseId}),303)
  assert.deepEqual(await row(second.id),gone)
  const body = new URLSearchParams({release:live.id,request:first.request,email:'anna@example.invalid',consent:'on',question:'Do you fit pumps?'})
  assert.equal((await request(origin+'/lead/'+live.revision,{method:'POST',headers:{origin},body})).status,200)
  assert.deepEqual(await row(second.id),gone)
  assert.equal((await row(first.id)).question,'Do you fit pumps?')
  await db.prepare("UPDATE lead_receipts SET captured_at='2026-01-01T00:00:00.000Z' WHERE id=?").bind(first.id).run()
  await scheduled()
  assert.deepEqual(await row(first.id),gone)
})

test('an address corrected after the first request was erased is a request like any other, and a stop holds its answer',async t=>{
  const site = await asked(t)
  const {write,status,args,propose,decide,messages,call,origin,request,cookie,database} = site
  const db = await database()
  const lines = async () => (await (await request(origin+'/app/contacts.csv',{headers:{cookie}})).text()).split('\r\n').slice(1,-1)
    .map(line=>line.split(',')).map(cells=>[cells[0],...cells.slice(5,7)])
  const first = await write('ana@exmaple.invalid',{question:'Do you fit pumps?',marketing:'on'})
  assert.equal(await checks(site).change('erase',{id:first.id,releaseId:first.releaseId}),303)
  const second = await write('ana@example.invalid',{request:first.request})
  assert.notEqual(second.id,first.id)
  assert.deepEqual(await lines(),[['ana@example.invalid','no','']])
  assert.equal((await db.prepare('SELECT count(*) AS n FROM lead_receipts WHERE question IS NOT NULL OR marketing=1').first('n')),0)
  // The owner is told of it, and one yes would answer it.
  assert.equal(await db.prepare('SELECT count(*) AS n FROM lead_notices WHERE lead_id=?').bind(second.id).first('n'),1)
  const waiting = await propose(await args(second),'approval_required')
  assert.equal((await status(second)).approval.outdated,false)
  // The person tells the company to stop while the answer waits. Neither that yes nor a new form lets it out.
  assert.equal((await call('stops.take',{stops:[{email:'ana@example.invalid',at:new Date().toISOString(),said_to:'A call'}]},undefined,{scope:'stops:write'})).taken,1)
  await write('ana@example.invalid',{marketing:'on'})
  assert.notEqual((await decide(waiting)).approval?.state,'executed')
  assert.equal((await status(second)).eligibility,'suppressed')
  assert.ok((await lines()).every(([,,stopped])=>stopped==='yes'))
  // The erased address comes back with the same form. It stays erased.
  const body = new URLSearchParams({release:first.releaseId,request:first.request,email:'ana@exmaple.invalid',consent:'on',marketing:'on'})
  assert.equal((await request(origin+'/lead/'+site.live.revision,{method:'POST',headers:{origin},body})).status,200)
  assert.ok((await lines()).every(([email])=>email==='ana@example.invalid'))
  assert.equal(messages.length,0)
})

test('a yes to marketing from before a stop never counts again, and a newer one counts until the next stop',async t=>{
  const site = await asked(t)
  const {write,status,call,origin,request,cookie} = site
  const get = async path => (await request(origin+path,{headers:{cookie}})).text()
  const take = at => call('stops.take',{stops:[{email:'ana@example.invalid',at,said_to:'A call with the owner'}],idempotency_key:randomUUID()},undefined,{scope:'stops:write'})
  /** What the download says of every request from this address, newest first. */
  const choices = async () => (await get('/app/contacts.csv')).split('\r\n').filter(line=>line.startsWith('ana@'))
    .map(line=>line.split(',').slice(5,7))
  const inbox = async () => (await get('/app/leads?release='+first.releaseId)).match(/Marketing \w+/g)
  const first = await write('ana@example.invalid',{marketing:'on'})
  assert.deepEqual([await choices(),await inbox()],[[['yes','']],['Marketing allowed']])
  assert.equal((await take(new Date().toISOString())).taken,1)
  assert.deepEqual([await choices(),await inbox()],[[['no','yes']],['Marketing off']])
  assert.equal((await status(first)).stop.wroteAgain,false)
  // The form still open from before comes back with its old yes. When that was sent nobody can tell from here.
  await write('ana@example.invalid',{request:first.request,marketing:'on',question:'Are you still there?'})
  assert.deepEqual(await choices(),[['no','yes']])
  assert.equal((await status(first)).stop.wroteAgain,null)
  // A new form after the stop is a new yes for this one tool. The stop stays, and a later one ends that yes too.
  await write('ana@example.invalid',{marketing:'on'})
  assert.deepEqual(await choices(),[['yes','yes'],['no','yes']])
  assert.equal((await take(new Date().toISOString())).taken,1)
  assert.deepEqual([await choices(),await inbox()],[[['no','yes'],['no','yes']],['Marketing off','Marketing off']])
})

test('an answer to a request that already fits also ends when the visitor asks something else',async t=>{
  const site = await asked(t)
  const {write,status,args,decide,messages,call} = site
  const {fields,save} = assessment(site)
  const item = await write('ana@example.invalid',{question:'Do you fit pumps?'})
  assert.equal(await save(await fields(item),'qualified'),303)
  const id = await call('lead.reply',await args(item),'approval_required',access)
  await write('ana@example.invalid',{request:item.request,question:'Do you fit boilers?'})
  assert.equal((await status(item)).approval.outdated,true)
  assert.notEqual((await decide(id)).approval?.state,'executed')
  assert.equal(messages.length,0)
  const {items} = await call('lead.requests',{releaseId:item.releaseId},undefined,intake)
  assert.equal(items.find(({id})=>id===item.id).visitorWrote,'Do you fit boilers?')
  // A new approval cannot use the assessment of the earlier question. Check fit again first.
  assert.equal((await status(item)).decision,'unknown')
  await call('lead.reply',await args(item),'revision_conflict',access)
  assert.equal(messages.length,0)
  assert.equal(await save(await fields(item),'qualified'),303)
  assert.equal((await decide(await call('lead.reply',{...await args(item),idempotency_key:randomUUID()},'approval_required',access))).approval.state,'executed')
  assert.equal(messages.length,1)
})
