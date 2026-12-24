import assert from 'node:assert/strict'
import { test } from 'node:test'
import { store } from './store.mjs'
import { publicPage } from '../src/trowel/public.ts'
import { visitor } from './visitor.mjs'
import { publish, verify } from '../src/trowel/publishing.ts'
import { propose } from '../src/trowel/revisions.ts'
import { commands as search } from '../src/trowel/observations/index.ts'
import { createPortability, readArchive } from '@runeditrun/rer/modules/portability'
import { portabilityPolicy } from '../scripts/installer/portability.mjs'
import { commands as leads } from '../src/trowel/leads/index.ts'
import { accept } from '../src/trowel/leads/public-capture.ts'
import { inbox, eraseFromInbox } from '../src/trowel/leads/inbox.ts'
import { qualify, qualification } from '../src/trowel/leads/qualification.ts'
import { suppress } from '../src/trowel/leads/reply/suppression.ts'
import { expireLeads, forgetWritten } from '../src/trowel/leads/retention.ts'
import { deliver } from '../src/trowel/leads/delivery.ts'
import { contactsCsv } from '../src/trowel/leads/download.ts'
import { expireStops } from '../src/trowel/leads/stops/share.ts'
import { learnStop, yesStands } from '../src/trowel/leads/stops/store.ts'

async function setup(t) {
  const db=store()
  t.after(()=>db.close())
  const ctx={db,origin:'https://cafe.example.com',actor:'owner',now:'2026-10-03T12:00:00.000Z'}
  const ask='Coffee samples?'
  const answer='We send two sample bags.'
  const source='https://cafe.example.com/coffee'
  const observation=await search['search.snapshot_import'](ctx,{
    query:'Coffee samples',url:source,source:'Search report',start:'2026-10-01',end:'2026-10-02',
    capturedAt:ctx.now,coverage:'One page',impressions:200,clicks:4
  })
  const {revision}=await propose(ctx,{observationId:observation.id,slug:'samples',previous:null,
    rationale:'Answer the request directly.',
    brief:{audience:'Cafés',channel:'Search',offer:answer,cta:'Send request',href:'lead',goal:'Sample request',
      fact:{assertion:answer,source,capturedAt:ctx.now}},
    copy:{title:ask,heading:ask,description:answer,answer,indexed:false}})
  const release=await publish(ctx,{revisionId:revision.id,expected:null,operation:'first'},'publish')
  const receive=request=>publicPage(ctx,request)
  t.mock.method(globalThis,'fetch',(url,init)=>receive(new Request(url,visitor(init))))
  assert.equal((await verify(ctx,{releaseId:release.id})).outcome,'verified')
  const html=await (await receive(new Request(release.url,visitor()))).text()
  const request=html.match(/name="request" value="([^"]+)"/)[1]
  const form=new URLSearchParams({release:release.id,request,email:'buyer@example.invalid',consent:'on'})
  const action=ctx.origin+'/lead/'+revision.id
  const submit=(body=form)=>receive(new Request(action,visitor({method:'POST',headers:{Origin:ctx.origin,
    'Content-Type':'application/x-www-form-urlencoded'},body,duplex:'half'})))
  const count=table=>db.sql.prepare('SELECT count(*) AS n FROM '+table).get().n
  return {ctx,db,release,submit,form,count}
}

test('request capture and measurement commit once, including after a failed write',async t=>{
  const {ctx,db,submit,count}=await setup(t)
  db.sql.exec("CREATE TRIGGER refuse_capture BEFORE INSERT ON lead_receipts BEGIN SELECT RAISE(ABORT,'capture refused'); END")
  await assert.rejects(submit(),/capture refused/)
  assert.equal(count('lead_receipts'),0)
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM tw_outcome_receipts WHERE kind='lead'").get().n,0)
  db.sql.exec('DROP TRIGGER refuse_capture')
  assert.equal((await submit()).status,200)
  // The thank-you page names the company where its name is known, and never takes the product's for it.
  for (const [companyName,said] of [[undefined,'The company'],[async()=>'Bean & Co','Bean &amp; Co'],[async()=>'Trowel','The company'],
    [async()=>{throw Error('settings unavailable')},'The company']]) {
    ctx.companyName=companyName
    const response=await submit()
    assert.equal(response.status,200)
    assert.ok((await response.text()).includes(`Thank you. ${said} received your request.`))
  }
  assert.equal(count('lead_receipts'),1)
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM tw_outcome_receipts WHERE kind='lead'").get().n,1)
})

test('an address corrected on the same form reaches the company and counts one visitor',async t=>{
  const {ctx,db,release,submit,form}=await setup(t)
  const sent=email=>{const body=new URLSearchParams(form);body.set('email',email);return submit(body)}
  const kept=()=>db.sql.prepare('SELECT email FROM lead_receipts ORDER BY rowid').all().map(row=>row.email)
  for (const email of ['ann@exmaple.invalid','ann@example.invalid','ann@example.invalid','Ann@exmaple.invalid']) {
    assert.equal((await sent(email)).status,200)
  }
  assert.deepEqual(kept(),['ann@exmaple.invalid','ann@example.invalid'])
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM tw_outcome_receipts WHERE kind='lead'").get().n,1)
  // The same form still brings nobody back.
  for (const {id} of db.sql.prepare('SELECT id FROM lead_receipts').all()) await eraseFromInbox(ctx,{releaseId:release.id,id})
  assert.equal((await sent('ann@exmaple.invalid')).status,200)
  assert.deepEqual(kept(),[null,null])
})

test('an address corrected after the first request was erased or expired reaches the company, and brings nothing back',async t=>{
  for (const way of ['erased','expired']) {
    const {ctx,db,release,submit,form}=await setup(t)
    const sent=async (email,choices={})=>(await submit(new URLSearchParams({...Object.fromEntries(form),email,...choices}))).status
    const kept=()=>db.sql.prepare('SELECT email,marketing,erased_at IS NOT NULL AS erased FROM lead_receipts ORDER BY rowid').all().map(row=>Object.values(row))
    const gone=[null,null,1]
    assert.equal(await sent('ann@exmaple.invalid',{marketing:'on'}),200)
    const {id}=db.sql.prepare('SELECT id FROM lead_receipts').get()
    if (way==='erased') await eraseFromInbox(ctx,{releaseId:release.id,id})
    else {
      ctx.now='2026-11-10T12:00:00.000Z'
      await expireLeads(ctx)
    }
    assert.deepEqual(kept(),[gone],way)
    // The corrected address is a request of its own, with its own choice. The visitor is still counted once.
    assert.equal(await sent('ann@example.invalid'),200)
    assert.deepEqual(kept(),[gone,['ann@example.invalid',0,0]],way)
    assert.equal(db.sql.prepare("SELECT count(*) AS n FROM tw_outcome_receipts WHERE kind='lead'").get().n,1)
    assert.equal(db.sql.prepare('SELECT count(*) AS n FROM lead_reply_routes WHERE lead_id IS NOT NULL').get().n,1)
    // The address that is gone stays gone, however it is written, and nothing here names it.
    for (const email of ['ann@exmaple.invalid','Ann@exmaple.invalid']) assert.equal(await sent(email,{marketing:'on'}),200)
    assert.deepEqual(kept(),[gone,['ann@example.invalid',0,0]],way)
    assert.doesNotMatch(JSON.stringify(db.sql.prepare('SELECT * FROM lead_receipts').all()),/exmaple/i)
    // So does a correction.
    await eraseFromInbox(ctx,{releaseId:release.id,id:db.sql.prepare('SELECT id FROM lead_receipts WHERE email IS NOT NULL').get().id})
    assert.equal(await sent('ann@example.invalid'),200)
    assert.deepEqual(kept(),[gone,gone],way)
  }
})

test('a form whose request an older Worker took says once it is erased that nothing was sent, and still takes a choice back',async t=>{
  const {ctx,db,release,submit,form}=await setup(t)
  const sent=(email,choices={})=>submit(new URLSearchParams({...Object.fromEntries(form),email,...choices}))
  await sent('ann@exmaple.invalid')
  await sent('ann@example.invalid',{marketing:'on'})
  // What the older Worker leaves: no mark on either.
  db.sql.exec('UPDATE lead_receipts SET sent_as=NULL')
  await eraseFromInbox(ctx,{releaseId:release.id,id:db.sql.prepare('SELECT id FROM lead_receipts ORDER BY rowid LIMIT 1').get().id})
  await assert.rejects(sent('anne@example.invalid'),{status:409,message:/was not sent\. Open the page again/})
  const kept=()=>db.sql.prepare('SELECT email,marketing FROM lead_receipts ORDER BY rowid').all().map(row=>Object.values(row))
  assert.deepEqual(kept(),[[null,null],['ann@example.invalid',0]])
  db.sql.exec("UPDATE lead_receipts SET marketing=1 WHERE email='ann@example.invalid'")
  assert.equal((await sent('ann@example.invalid')).status,200)
  assert.deepEqual(kept(),[[null,null],['ann@example.invalid',0]])
})

test('a yes to marketing that comes along with a corrected address never outweighs a stop',async t=>{
  const {ctx,db,submit,form,release}=await setup(t)
  const sent=(email,choices)=>submit(new URLSearchParams({...Object.fromEntries(form),email,...choices}))
  const said=async()=>(await contactsCsv(ctx)).split('\r\n').filter(line=>line.startsWith('ann@example')).map(line=>line.split(',').slice(5,7))
  const shown=async()=>(await inbox(ctx,release.id,1)).results.filter(row=>row.email==='ann@example.invalid').map(row=>!!row.marketing&&yesStands(row.stop,row.capturedAt,row.corrected))
  await sent('ann@exmaple.invalid',{marketing:'on'})
  ctx.now='2026-10-04T13:00:00.000Z'
  await sent('ann@example.invalid',{marketing:'on'})
  assert.deepEqual([await said(),await shown()],[[['yes','']],[true]])
  // The stop is older than the correction and newer than the form. It can also be heard of later.
  await learnStop(ctx,'ann@example.invalid',Date.parse('2026-10-04T12:00:00.000Z'),'A call')
  assert.deepEqual([await said(),await shown()],[[['no','yes']],[false]])
  assert.equal(db.sql.prepare('SELECT count(*) AS n FROM lead_receipts').get().n,2)
  // Nor does it go along when the request is passed on.
  db.sql.prepare('INSERT INTO lead_destinations VALUES (?,?,?,?,?)').run(release.id,'request-v1','https://crm.example.com/requests',30,1)
  db.sql.exec("UPDATE lead_receipts SET destination_id='request-v1'")
  const passed=[]
  t.mock.method(globalThis,'fetch',async (url,{body})=>{passed.push(JSON.parse(body));return new Response(null,{status:204})})
  await deliver(ctx,release.id,db.sql.prepare("SELECT id FROM lead_receipts WHERE email='ann@example.invalid'").get().id,'pass-on')
  assert.deepEqual(passed.map(({email,marketing})=>[email,marketing]),[['ann@example.invalid',false]])
})

test('the same form sent again without a choice takes that choice back until it was acted on',async t=>{
  const {db,release,submit,form}=await setup(t)
  db.sql.prepare('INSERT INTO lead_destinations VALUES (?,?,?,?,?)').run(release.id,'request-v1','https://crm.example.com/requests',30,1)
  const sent=async (request,email,choices)=>assert.equal((await submit(new URLSearchParams({...Object.fromEntries(form),request,email,...choices}))).status,200)
  const kept=email=>{const {marketing,destination_id}=db.sql.prepare('SELECT marketing,destination_id FROM lead_receipts WHERE email=?').get(email);return [marketing,destination_id]}
  const share=email=>db.sql.prepare("UPDATE lead_receipts SET destination_id='request-v1' WHERE email=?").run(email)
  const first=form.get('request'), ann='ann@example.invalid', bob='bob@example.invalid', both={marketing:'on',handoff:'on'}
  await sent(first,ann,both)
  share(ann)
  await sent(first,ann,both)
  assert.deepEqual(kept(ann),[1,'request-v1'])
  await sent(first,'Ann@example.invalid',{handoff:'on'})
  assert.deepEqual(kept(ann),[0,'request-v1'])
  await sent(first,ann,{})
  assert.deepEqual(kept(ann),[0,null])
  // A corrected address brings no choice back to the first one, and takes there what it leaves out.
  await sent(first,bob,both)
  share(bob)
  assert.deepEqual([kept(ann),kept(bob)],[[0,null],[1,'request-v1']])
  db.sql.prepare('UPDATE lead_receipts SET marketing=1 WHERE email=?').run(ann)
  await sent(first,bob,{handoff:'on'})
  assert.deepEqual([kept(ann),kept(bob)],[[0,null],[0,'request-v1']])
  // It reaches every address the form brought, and an older backup can no longer bring the choice back.
  const cem='cem@example.invalid', epoch=()=>db.sql.prepare('SELECT epoch FROM rer_portability_state').get().epoch
  await sent(first,cem,both)
  share(cem)
  const before=epoch()
  await sent(first,cem,both)
  await sent(first,ann,{handoff:'on'})
  assert.deepEqual([kept(cem),kept(bob),epoch()],[[0,'request-v1'],[0,'request-v1'],before+1])
  await sent(first,ann,{handoff:'on'})
  assert.equal(epoch(),before+1)
  // What the receiver may already have stays on record as shared.
  db.sql.prepare(`INSERT INTO lead_attempts(release_id,lead_id,event_key,actor,started_at,expires_at,outcome)
    SELECT release_id,id,'one','owner','2026-10-03T12:00:00.000Z',1,'delivered' FROM lead_receipts WHERE email=?`).run(bob)
  await sent(first,bob,{})
  assert.deepEqual([kept(bob),kept(cem)],[[0,'request-v1'],[0,null]])
})

test('two addresses sent at once from the same form both reach the company',async t=>{
  const {ctx,db,release,submit,form}=await setup(t)
  // The first submission is stored after the correction has looked for it and before the correction is written.
  let waiting=true
  const batch=async steps=>{
    if (waiting) {waiting=false;form.set('email','ann@exmaple.invalid');assert.equal((await submit(form)).status,200)}
    return db.batch(steps)
  }
  const corrected=new URLSearchParams(form)
  corrected.set('email','ann@example.invalid')
  await accept({...ctx,db:{prepare:sql=>db.prepare(sql),batch}},release,corrected,true)
  assert.deepEqual(db.sql.prepare('SELECT email FROM lead_receipts ORDER BY email').all().map(row=>row.email),['ann@example.invalid','ann@exmaple.invalid'])
  assert.equal(db.sql.prepare("SELECT count(*) AS n FROM tw_outcome_receipts WHERE kind='lead'").get().n,1)
})

test('a failed inquiry count rolls back the capture and reply route together',async t=>{
  const {db,submit,count}=await setup(t)
  const leads=()=>db.sql.prepare("SELECT count(*) AS n FROM tw_outcome_receipts WHERE kind='lead'").get().n
  const totals=()=>[count('lead_receipts'),count('lead_reply_routes'),leads()]
  db.sql.exec(`CREATE TRIGGER refuse_report BEFORE INSERT ON tw_outcome_receipts
    WHEN NEW.kind='lead' BEGIN SELECT RAISE(ABORT,'report unavailable'); END`)
  await assert.rejects(submit(),/report unavailable/)
  assert.deepEqual(totals(),[0,0,0])
  db.sql.exec('DROP TRIGGER refuse_report')
  assert.equal((await submit()).status,200)
  assert.equal((await submit()).status,200)
  assert.deepEqual(totals(),[1,1,1])
})

test('an agent can tell how many addresses asked without seeing one',async t=>{
  const {ctx,db,release}=await setup(t)
  const ask=async(email,consent='on')=>{
    const request=crypto.randomUUID()
    await accept(ctx,release,new URLSearchParams({release:release.id,request,email,consent}),true)
    return db.sql.prepare('SELECT id FROM lead_receipts ORDER BY rowid DESC LIMIT 1').get().id
  }
  const read=input=>leads['lead.requests'](ctx,{releaseId:release.id,...input})
  assert.deepEqual((await read()).senders,{addresses:0,requests:0})
  const maria=await ask('maria@example.invalid'), jon=await ask('jon@example.invalid'), again=await ask('Maria@example.invalid')
  const all=await read()
  assert.deepEqual(all.senders,{addresses:2,requests:3})
  assert.deepEqual(all.items.map(item=>[item.id,item.sameSenderAs]),[[again,maria],[jon,undefined],[maria,undefined]])
  // The same on a page of its own, and without an address anywhere.
  assert.equal((await read({limit:1})).items[0].sameSenderAs,maria)
  assert.doesNotMatch(JSON.stringify(all),/@example/i)
  // A store brought back from an export can hold its rows in another order. The first is still the one that came first.
  const cameAt=db.sql.prepare('UPDATE lead_receipts SET captured_at=? WHERE id=?')
  const {captured_at:usual}=db.sql.prepare('SELECT captured_at FROM lead_receipts WHERE id=?').get(again)
  cameAt.run(new Date(Date.parse(usual)-3600000).toISOString(),again)
  assert.deepEqual((await read()).items.map(item=>[item.id,item.sameSenderAs]),[[jon,undefined],[maria,again],[again,undefined]])
  cameAt.run(usual,again)
  // Nobody can say who an erased request came from, so it leaves the senders and stays in the count.
  await eraseFromInbox(ctx,{releaseId:release.id,id:maria})
  const left=await read()
  assert.deepEqual([left.senders,left.counts.captured,left.counts.erased],[{addresses:2,requests:2},2,1])
  assert.equal(left.items.find(item=>item.id===again).sameSenderAs,undefined)
})

test('customers are compared by the search that brought them, without calling a few a result',async t=>{
  const {ctx,release:first}=await setup(t)
  const page=async(query,slug,previous,expected)=>{
    const source='https://cafe.example.com/coffee',answer='We send two sample bags.'
    const observation=await search['search.snapshot_import'](ctx,{query,url:source,source:'Search report',
      start:'2026-10-01',end:'2026-10-02',capturedAt:ctx.now,coverage:'One page',impressions:200,clicks:4})
    const {revision}=await propose(ctx,{observationId:observation.id,slug,previous,rationale:'Answer the search.',
      brief:{audience:'Cafés',channel:'Search',offer:answer,cta:'Send request',href:'lead',goal:'Sample request',
        fact:{assertion:answer,source,capturedAt:ctx.now}},
      copy:{title:query+'?',heading:query+'?',description:answer,answer,indexed:false}})
    return publish(ctx,{revisionId:revision.id,expected,operation:slug+(previous??'')},'publish')
  }
  const ask=async(release,times)=>{
    while (times--) await accept(ctx,release,new URLSearchParams({release:release.id,
      request:crypto.randomUUID(),email:'buyer@example.invalid',consent:'on'}),true)
  }
  const read=input=>leads['lead.requests'](ctx,input)
  const compare=(...deals)=>read({view:'searches',deals:deals.map(([release,won,lost,open])=>({releaseId:release.id,won,lost,open}))})
  const prices=await page('Coffee prices','prices',null,null)
  await ask(first,2)
  await ask(prices,7)

  const {origin,items}=await read({releaseId:first.id})
  assert.deepEqual([origin.query,origin.revisionId,items.length],['Coffee samples',first.revision,2])
  const before=await read({view:'searches'})
  assert.equal(before.finding,'no_deals_supplied')
  assert.deepEqual(before.searches.map(row=>[row.query,row.inquiries,row.won,row.unknown]),
    [['Coffee prices',7,null,7],['Coffee samples',2,null,2]])
  // Every samples inquiry was won and prices has one, yet two buyers settle nothing.
  const early=await compare([first,2,0,0],[prices,1,4,2])
  assert.equal(early.finding,'too_few_inquiries')
  assert.deepEqual(early.searches.map(row=>[row.query,row.won,row.lost,row.open]),
    [['Coffee samples',2,0,0],['Coffee prices',1,4,2]])
  await assert.rejects(compare([first,3,0,0]),/received 2 inquiries but you supplied 3/)
  await assert.rejects(compare([first,1,0,0],[first,1,0,0]),/listed twice/)

  // A later revision answers the same search. Its customers join that search but keep their revision.
  const later=await page('coffee samples','samples',first.revision,first.id)
  await ask(later,10)
  await ask(prices,5)
  const partial=(await compare([first,2,0,0])).searches[0]
  assert.deepEqual([partial.inquiries,partial.won,partial.unknown],[12,2,10])
  assert.deepEqual(partial.pages.map(row=>[row.revisionId,row.inquiries,row.won]),
    [[later.revision,10,null],[first.revision,2,2]])
  assert.equal((await compare([first,2,0,0],[later,10,0,0],[prices,0,0,12])).finding,'no_clear_difference')
  assert.equal((await compare([first,2,0,0],[later,10,0,0])).finding,'deals_missing')
  const settled=await compare([first,2,0,0],[later,10,0,0],[prices,0,12,0])
  assert.equal(settled.finding,'clear_difference')
  assert.deepEqual(settled.searches[0].above,[{query:'Coffee prices',evidence:'search_report'}])
  assert.doesNotMatch(JSON.stringify(settled),/buyer@/)
})

test('retirement rejects a paused submit and rollback preserves the authorized receiver',async t=>{
  const {ctx,db,release,submit,form,count}=await setup(t)
  db.sql.prepare('INSERT INTO lead_destinations VALUES (?,?,?,?,?)').run(release.id,'crm','https://crm.example.com/requests',7,1)
  db.sql.prepare("UPDATE lead_forms SET destination_id='crm' WHERE release_id=?").run(release.id)
  const reached=Promise.withResolvers(), unblock=Promise.withResolvers()
  const delayed=submit(new ReadableStream({async pull(controller){
    reached.resolve()
    await unblock.promise
    controller.enqueue(new TextEncoder().encode(form.toString()))
    controller.close()
  } }, {highWaterMark:0}))
  // Wait until the actual handler starts consuming the body after route lookup.
  await reached.promise
  const retired=await publish(ctx,{expected:release.id,operation:'retire'},'unpublish')
  unblock.resolve()
  await assert.rejects(delayed,{status:409})
  assert.equal(count('lead_receipts'),0)
  const restored=await publish(ctx,{expected:retired.id,releaseId:release.id,operation:'restore'},'rollback')
  const route=db.sql.prepare(`SELECT f.destination_id,d.endpoint,d.enabled,d.retention_days FROM lead_forms f
    JOIN lead_destinations d ON d.release_id=f.release_id AND d.id=f.destination_id WHERE f.release_id=?`).get(restored.id)
  assert.deepEqual({...route},{destination_id:'crm',endpoint:'https://crm.example.com/requests',enabled:1,retention_days:7})
  await assert.rejects(submit(),{status:409})
  assert.equal(count('lead_receipts'),0)
})

async function archive(service) {
  const id=await service.exports.create()
  try {
    while ((await service.exports.advance(id,{maxParts:20})).phase==='building') {}
    const records=[]
    for await(const record of readArchive(await service.exports.download(id))) records.push(record)
    return records
  } finally {
    await service.exports.abort(id)
  }
}

async function restore(service, records, journal) {
  const id=await service.imports.create(records[0])
  try {
    for(const record of records) {
      if (record.kind==='part') await service.imports.uploadPart(id,record.index,record)
    }
    const {contentHash, archiveHash}=records.at(-1)
    return await service.imports.finalize(id,{contentHash,archiveHash,laterJournal:journal})
  } catch (error) {
    await service.imports.abort(id)
    throw error
  }
}

test('owner erasure and retention survive archive restore with the latest journal',async t=>{
  const {ctx,db,release,submit,form}=await setup(t)
  const service=await createPortability({db,policy:portabilityPolicy})
  assert.equal((await submit()).status,200)
  const next=await publicPage(ctx,new Request(release.url,visitor()))
  form.set('request',(await next.text()).match(/name="request" value="([^"]+)"/)[1])
  form.set('email','later@example.invalid')
  assert.equal((await submit()).status,200)
  const incoming=await inbox(ctx,release.id,1)
  db.sql.exec(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES ('owner','owner@example.invalid','Owner','owner','active',1)`)
  for (const row of incoming.results) {
    await qualify(ctx,new URLSearchParams({releaseId:release.id,id:row.id,version:'0',criterion:'fit-v1',decision:'qualified'}))
  }
  assert.equal((await qualification(ctx,{releaseId:release.id})).releases[0].qualified,2)
  const original=await archive(service)
  await eraseFromInbox(ctx,{releaseId:release.id,id:incoming.results.find(row=>row.email==='buyer@example.invalid').id})
  await expireLeads({...ctx,now:'2026-11-04T00:00:00Z',actor:'retention'})
  // An approved lead.stops keeps the addresses it answered until the request's deadline.
  const answered=(id,expires_at)=>db.sql.prepare("INSERT INTO agent_door_approvals(id,state,saved,result) VALUES(?,'executed',?,?)")
    .run(id,JSON.stringify({tool:'trowel.lead.stops',expires_at}),JSON.stringify({outcome:'done',result:{items:[{email:'stopped@example.invalid'}]}}))
  answered('over','2026-11-04T00:00:00.000Z')
  answered('open','2999-01-01T00:00:00.000Z')
  await expireStops(db)
  assert.deepEqual(db.sql.prepare("SELECT id FROM agent_door_approvals WHERE json_type(result,'$.result') IS NOT NULL").all().map(row=>row.id),['open'])
  const after=await archive(service)
  const {epoch,journal,sourceIdentity}=after[0]
  assert.doesNotMatch(JSON.stringify(after),/buyer@example\.invalid|later@example\.invalid/)
  const target=store()
  t.after(()=>target.close())
  const targetService=await createPortability({db:target,policy:portabilityPolicy})
  await assert.rejects(restore(targetService,original,{epoch,journal,sourceIdentity}),/erasure_epoch/)
  assert.equal(target.sql.prepare('SELECT count(*) AS n FROM lead_receipts').get().n,0)
  assert.equal((await restore(targetService,after,{epoch,journal,sourceIdentity})).phase,'complete')
  assert.equal(target.sql.prepare('SELECT count(*) AS n FROM lead_qualifications').get().n,0)
  assert.equal((await qualification({...ctx,db:target},{releaseId:release.id})).releases[0].unknown,2)
  assert.deepEqual(target.sql.prepare('SELECT erased_by,email FROM lead_receipts ORDER BY erased_by').all().map(row=>[row.erased_by,row.email]),
    [['owner',null],['retention',null]])
  assert.equal(target.sql.prepare("SELECT count(*) AS n FROM tw_outcome_receipts WHERE kind='lead'").get().n,2)
  assert.equal((await submit()).status,200)
  assert.equal(db.sql.prepare('SELECT count(email) AS n FROM lead_receipts').get().n,0)
})

test('an inquiry that expires takes along what was written to the person, and leaves the rest waiting',async t=>{
  const {ctx,db,submit,form}=await setup(t)
  const sent=async (address,request)=>{const body=new URLSearchParams(form);body.set('email',address);body.set('request',request);assert.equal((await submit(body)).status,200)}
  await sent('old@example.invalid',form.get('request'))
  const references=()=>db.sql.prepare('SELECT reference FROM lead_reply_routes ORDER BY rowid').all().map(row=>row.reference)
  const [old]=references()
  const answer='We can call you on Tuesday.'
  const hold=(id,state,tool,target,text)=>db.sql.prepare('INSERT INTO agent_door_approvals(id,state,saved) VALUES(?,?,?)')
    .run(id,state,JSON.stringify({tool,decision_id:'decision-'+id,args:{text},summary:{target:{id:target},text},expires_at:'2999-01-01T00:00:00.000Z'}))
  hold('waiting','pending','trowel.lead.reply',old,answer)
  hold('closed','rejected','trowel.lead.reply',old,answer)
  hold('running','executing','trowel.lead.reply',old,answer)
  // A stop names the address. It must still be heard after the inquiry has gone.
  hold('stop','pending','trowel.lead.record_stop','stops','old@example.invalid')
  hold('other','pending','trowel.lead.reply','reply-of-somebody-else',answer)
  db.sql.prepare("INSERT INTO agent_door_reviews(id,state,saved) VALUES('review','open',?)").run(JSON.stringify({summary:{target:{id:old},text:answer}}))
  const read=()=>Object.fromEntries(db.sql.prepare(`SELECT id,state,saved FROM agent_door_approvals
    UNION ALL SELECT id,state,saved FROM agent_door_reviews`).all().map(({id,state,saved})=>[id,[state,JSON.parse(saved)]]))
  const before=read()
  await forgetWritten(db)
  assert.deepEqual(read(),before)
  await expireLeads({...ctx,now:'2026-11-04T00:00:00Z',actor:'retention'})
  const after=read()
  for (const id of ['stop','other']) assert.deepEqual(after[id],before[id],id)
  // The one that is running can commit nothing more and does not go back to waiting.
  const [state,saved]=before.running
  assert.deepEqual(after.running,[state,{...saved,withdrawn:'subject_erased'}])
  for (const [id,state] of [['waiting','refused'],['closed','rejected'],['review','open']]) {
    assert.equal(after[id][0],state)
    assert.deepEqual(after[id][1].summary,{withheld:['erased']})
    assert.ok(!JSON.stringify(after[id]).includes('Tuesday'))
  }
  // The one that was running is cleared by the next pass, once it has ended.
  db.sql.exec("UPDATE agent_door_approvals SET state='executed' WHERE id='running'")
  await forgetWritten(db)
  assert.deepEqual(read().running[1].summary,{withheld:['erased']})
  assert.deepEqual(references(),[old])
})

test('the saved answer of a round between tools goes after an hour and other saved answers stay',async t=>{
  const {db}=await setup(t)
  const now=Date.now(),hour=3_600_000
  const save=(key,age,result,state='done')=>db.sql.prepare(`INSERT INTO agent_door_calls(agent,key,digest,decision_id,created_at,state,outcome,expires_at)
    VALUES('agent',?,'digest',?,?,?,?,?)`).run(key,'decision-'+key,now-age,state,result===null?null:JSON.stringify({outcome:'done',result}),now+hour)
  const round={taken:0,already:1,newer_yes:[],unreadable:[],stops:[{email:'left@example.invalid',at:'2026-03-01T10:00:00.000Z',said_to:'Buoy'}],mark:'1',more:false}
  save('old',hour+1000,round)
  save('new',hour-60_000,round)
  save('counts only',2*hour,{taken:1,already:0,newer_yes:[],unreadable:[]})
  save('another tool',2*hour,{id:'page'})
  save('waits',2*hour,null,'pending')
  await expireStops(db)
  assert.deepEqual(db.sql.prepare('SELECT key FROM agent_door_calls ORDER BY key').all().map(row=>row.key),['another tool','counts only','new','waits'])
})

test('qualification follows the shorter capture policy across reconfiguration and role loss',async t=>{
  const {ctx,db,release,submit,count}=await setup(t)
  db.sql.exec(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES ('owner','owner@example.invalid','Owner','owner','active',1)`)
  db.sql.prepare('INSERT INTO lead_destinations VALUES (?,?,?,?,?)').run(release.id,'short','https://crm.example.invalid',1,1)
  db.sql.prepare("UPDATE lead_forms SET destination_id='short' WHERE release_id=?").run(release.id)
  assert.equal((await submit()).status,200)
  const {id}=db.sql.prepare('SELECT id FROM lead_receipts').get()
  const args={releaseId:release.id}
  const form=new URLSearchParams({...args,id,criterion:'fit-v1',version:'0',decision:'qualified'})
  await qualify(ctx,form)
  form.set('version','1')
  form.set('decision','ruled_out')
  db.sql.exec(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES ('second','second@example.invalid','Other owner','owner','active',1);
    UPDATE oa_operators SET role='admin' WHERE id='owner';
    UPDATE lead_forms SET destination_id=NULL;
    UPDATE lead_destinations SET enabled=0;`)
  await assert.rejects(qualify(ctx,form),{status:409})
  assert.equal((await qualification(ctx,args)).releases[0].qualified,1)
  db.sql.exec("UPDATE oa_operators SET role='owner' WHERE id='owner'")
  const expired={...ctx,now:'2026-10-04T12:00:00.000Z'}
  await assert.rejects(qualify(expired,form),{status:409})
  assert.equal((await qualification(expired,args)).releases[0].unknown,1)
  assert.equal(count('lead_qualifications'),1)
  await expireLeads(expired)
  assert.equal(count('lead_qualifications'),0)
})

test('a current recovery journal fences pre-suppression copies and restores the same blocked address',async t=>{
  const {ctx,db,release,submit}=await setup(t)
  const service=await createPortability({db,policy:portabilityPolicy})
  assert.equal((await submit()).status,200)
  db.sql.exec(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES ('owner','owner@example.invalid','Owner','owner','active',1)`)
  const {id,replyRef}= (await inbox(ctx,release.id,1)).results[0]
  const original=await archive(service)
  // The person tells the company while an older list from another tool is being recorded. Their own word stays.
  const agentWrite=async(effect,rest)=>{
    await suppress(ctx,new URLSearchParams({releaseId:release.id,id,replyRef}))
    return db.batch([effect,...rest])
  }
  await leads['lead.record_stop']({...ctx,agentWrite},{source:'mailing-list',
    stops:[{email:'buyer@example.invalid',stoppedAt:'2026-03-01T10:00:00Z'},{email:'left@example.invalid'}]})
  const {items}=await leads['lead.stops'](ctx,{since:'2026-01-01T00:00:00Z'})
  assert.deepEqual(items.map(stop=>[stop.source,stop.stoppedAt===stop.recordedAt]).sort(),[['mailing-list',false],['trowel',true]])
  const latest=await archive(service)
  const {epoch,journal,sourceIdentity}=latest[0]
  const target=store()
  t.after(()=>target.close())
  const receiver=await createPortability({db:target,policy:portabilityPolicy})
  await assert.rejects(restore(receiver,original,{epoch,journal,sourceIdentity}),/erasure_epoch/)
  assert.equal((await restore(receiver,latest,{epoch,journal,sourceIdentity})).phase,'complete')
  const [retained]=(await inbox({...ctx,db:target},release.id,1)).results
  assert.equal(retained.replyRef,replyRef)
  assert.equal(retained.suppressed,true)
})
