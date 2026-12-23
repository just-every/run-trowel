import { test } from 'node:test'
import assert from 'node:assert/strict'
import { store } from './store.mjs'
import { publish, verify } from '../src/trowel/publishing.ts'
import { digest } from '../src/trowel/revisions.ts'
import { publicPage } from '../src/trowel/public.ts'
import { linkQuestions } from '../src/trowel/pages/questions.ts'
import { actionLink } from '../src/trowel/pages/render.ts'
import { visitor } from './visitor.mjs'
import { commands, summary } from '../src/trowel/outcomes/index.ts'
import { carryLabels, readLabels } from '../src/trowel/outcomes/labels.ts'
import { livePages } from '../src/trowel/agent/pages.ts'
import { rankedReports } from '../src/trowel/observations/ranked.ts'

test('A stale public response stays unverified. Reconcile, count the action, replace, restore and retire.',async t=>{
  const db=store()
  t.after(()=>db.close())
  const ctx={db,actor:'editor',origin:'https://press.example.org',now:'2026-11-21T08:00:00Z'}
  const slug='wholesale'
  for (const id of ['first','second']) {
    const html='<h1>Can I order '+(id==='first'?'wholesale?':'a wholesale sample?')+'</h1>'+actionLink(id)+'Order</a>'+linkQuestions('Questions? Write to a+b@press.example.org.',ctx.origin+'/p/'+slug)
    const fact={assertion:'Samples are free.',source:'https://press.example.org/samples',capturedAt:'2026-11-20T08:00:00Z'}
    const body={id,slug,brief:{href:'https://orders.example.org/sample',fact},copy:{heading:'Wholesale'},observation:{query:'wholesale',siteRead:{assertion:fact.assertion}}}
    await db.prepare('INSERT INTO tw_revisions(id,slug,body,html,digest) VALUES(?,?,?,?,?)')
      .bind(id,slug,JSON.stringify(body),html,await digest(html)).run()
  }
  const args={revisionId:'first',expected:null,operation:'publish-first'}
  const release=await publish(ctx,args,'publish')
  const check=()=>verify(ctx,{releaseId:release.id})
  const oldFetch=globalThis.fetch
  t.after(()=>{ globalThis.fetch=oldFetch })
  globalThis.fetch=async()=>new Response('old version',{headers:{'X-Trowel-Release':release.id}})
  assert.equal((await check()).outcome,'unverified')
  globalThis.fetch=async(url,init)=>publicPage(ctx,new Request(url,visitor(init)))
  assert.equal((await check()).outcome,'verified')
  assert.equal((await check()).reach,undefined)
  assert.equal((await summary(ctx,release)).visits,0)
  assert.equal((await fetch(release.url)).status,200)
  assert.equal((await fetch(ctx.origin+'/go/first')).headers.get('Location'),'https://orders.example.org/sample')
  assert.deepEqual(await summary(ctx,release),{visits:1,clicks:1,leads:0,goals:0})
  // With the database refusing writes, the page and the link still work and the log names the missing counts.
  const logged=t.mock.method(console,'error',()=>{})
  db.sql.exec("CREATE TRIGGER full BEFORE INSERT ON tw_outcome_receipts BEGIN SELECT RAISE(ABORT,'no more writes today'); END")
  assert.equal((await fetch(release.url)).status,200)
  assert.equal((await fetch(ctx.origin+'/go/first')).headers.get('Location'),'https://orders.example.org/sample')
  assert.deepEqual(logged.mock.calls.map(call=>/A (\w+) was served and not counted/.exec(call.arguments[0])[1]),['visit','click'])
  db.sql.exec('DROP TRIGGER full')
  logged.mock.restore()
  assert.deepEqual(await summary(ctx,release),{visits:1,clicks:1,leads:0,goals:0})
  // A machine that says or shows it gets the same page and link, and counts as nobody.
  const agent=name=>({headers:{'User-Agent':name}}), without=header=>({headers:{[header]:''}})
  const judged=botManagement=>Object.assign(new Request(release.url,visitor()),{cf:{botManagement}})
  const machines=[
    agent('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/143.0.0.0 Safari/537.36'),
    agent('Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)'),
    agent('Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)'),
    agent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/143.0.0.0 Safari/537.36'),
    agent('curl/8.5.0'),agent(''),without('Accept-Language'),{headers:{Accept:'*/*'}},
  ]
  for (const init of machines) {
    assert.equal((await fetch(release.url,init)).status,200)
    assert.equal((await fetch(ctx.origin+'/go/first',init)).status,303)
  }
  for (const verdict of [{score:99,verifiedBot:true},{score:29,verifiedBot:false}]) assert.equal((await publicPage(ctx,judged(verdict))).status,200)
  assert.deepEqual(await summary(ctx,release),{visits:1,clicks:1,leads:0,goals:0})
  // People with a phone called Cubot, and requests that Cloudflare did not judge or judged human.
  const people=[new Request(release.url,visitor(agent('Mozilla/5.0 (Linux; Android 13; CUBOT KINGKONG 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'))),
    judged({score:0,verifiedBot:false}),judged({score:30,verifiedBot:false})]
  for (const person of people) assert.equal((await publicPage(ctx,person)).status,200)
  assert.equal((await summary(ctx,release)).visits,4)
  // A development copy carries a sample verdict. It still counts a person there, and still no headless browser.
  const local={...ctx,origin:'http://127.0.0.1:8787'},sample={cf:{botManagement:{score:1,verifiedBot:false}}}
  for (const init of [{},machines[3]]) assert.equal((await publicPage(local,Object.assign(new Request(release.url,visitor(init)),sample))).status,200)
  assert.equal((await summary(ctx,release)).visits,5)
  // Counts from before the rule stay in the figure, and the figure says so.
  const report=async()=>(await commands['campaign.results'](ctx,{releaseId:release.id})).counting
  const since=new Date(Date.parse(ctx.now)-Date.parse(ctx.now)%86400000).toISOString()
  assert.deepEqual([(await report()).since,(await report()).earlier],[since,{visits:0,clicks:0,leads:0}])
  await db.prepare("INSERT INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at) VALUES(?,'visit',?,?)")
    .bind(release.id,'0'.repeat(64),Date.parse(ctx.now)-86400000).run()
  assert.deepEqual([(await report()).since,(await report()).earlier],[since,{visits:1,clicks:0,leads:0}])
  // Without dates the pages view takes the last 28 days and says so. One date alone names the other.
  const pages=await livePages(ctx,{view:'pages'})
  assert.deepEqual([pages.start,pages.end],['2026-10-25','2026-11-21'])
  assert.match(pages.note,/last 28 days up to today, 2026-11-21/)
  assert.deepEqual([pages.items[0].counts.visits,pages.items[0].counting.since,pages.items[0].counting.earlier.visits],[6,since,1])
  await assert.rejects(livePages(ctx,{view:'pages',start:'2026-11-01'}),/Send end too/)
  await assert.rejects(livePages(ctx,{view:'pages',end:'2026-11-01'}),/Send start too/)
  await assert.rejects(rankedReports(ctx,{view:'ranked'}),/Send start and end too.*No report is recorded yet/)
  const next=await publish(ctx,{revisionId:'second',expected:release.id,operation:'publish-second'},'publish')
  assert.equal((await publish(ctx,args,'publish')).id,release.id)
  assert.equal((await check()).outcome,'superseded')
  assert.equal((await fetch(ctx.origin+'/go/first')).status,404)
  await assert.rejects(publish(ctx,{...args,operation:'other'},'publish'),{status:409})
  const back=await publish(ctx,{releaseId:release.id,expected:next.id,operation:'restore'},'rollback')
  assert.equal((await verify(ctx,{releaseId:back.id})).outcome,'verified')
  // Somebody from an advertisement reaches the order form with the advertisement's labels. Nothing else goes along.
  const leaves=async(query,init)=>{
    const [,go]=/href="([^"]+)"/.exec(await (await fetch(release.url+query,init)).text())
    const {headers}=await fetch(ctx.origin+go.replaceAll('&amp;','&'),init)
    // The other site sees which host sent the visitor, not the page.
    assert.equal(headers.get('Referrer-Policy'),'strict-origin')
    return headers.get('Location')
  }
  const form='https://orders.example.org/sample',ad='?utm_source=ads.example&utm_medium=paid&utm_campaign=spring+trade'
  assert.equal(await leaves(ad+'&utm_term=shop+near+me&click=1'),form+'?utm_source=ads.example&utm_medium=paid&utm_campaign=spring%20trade')
  for (const query of ['','?utm_campaign=buyer@example.org','?utm_campaign=one&utm_campaign=two','?utm_campaign=%22%3E%3Cb%3E']) assert.equal(await leaves(query),form)
  // A letter nobody sees would make a second campaign of the same name.
  assert.deepEqual(readLabels(release.url+'?utm_source=spring&utm_medium=sp%E3%85%A4ring&utm_campaign=%EF%BE%A0'),{utm_source:'spring'})
  assert.equal(await leaves(ad,{headers:{DNT:'1'}}),form)
  // The same labels split the counts. What was counted before anybody looked belongs to no campaign and is no zero.
  await db.prepare("INSERT INTO tw_outcome_receipts(release_id,kind,receipt_hash,recorded_at) VALUES(?,'visit',?,?)").bind(back.id,'1'.repeat(64),Date.parse(ctx.now)).run()
  const {campaigns,current}=await commands['campaign.results'](ctx,{releaseId:back.id,days:1})
  assert.deepEqual(campaigns.named,[{utm_source:'ads.example',utm_medium:'paid',utm_campaign:'spring trade',utm_content:null,visits:1,clicks:1,leads:0}])
  assert.deepEqual([campaigns.others,campaigns.unlabelled,campaigns.unrecorded],[{visits:0,clicks:0,leads:0},{visits:4,clicks:4,leads:0},{visits:1,clicks:0,leads:0}])
  assert.deepEqual([current.counts.visits,current.counts.clicks],[6,5])
  // A question by mail names the page with the labels. Whoever comes back through that address still belongs to the campaign.
  const question=async(query,init)=>{
    const mail=new URL(/href="(mailto:[^"]+)"/.exec(await (await fetch(release.url+query,init)).text())[1])
    assert.equal(decodeURIComponent(mail.pathname),'a+b@press.example.org')
    return mail.searchParams.get('body').trim()
  }
  const asked=await question(ad)
  assert.equal(await leaves(asked.slice(release.url.length)),await leaves(ad))
  assert.match(asked,/utm_campaign=spring%20trade$/)
  assert.deepEqual([await question(''),await question(ad,{headers:{DNT:'1'}})],[release.url,release.url])
  // The end of an address is somebody else's. Only a whole one becomes a link.
  for (const other of ['o&#39;brien@press.example.org','søren@press.example.org','jürgen.müller@press.example.org','sales&amp;support@press.example.org','tom=bar@press.example.org','foo!bar@press.example.org','info@press.müller.example']) {
    assert.equal(linkQuestions('Write to '+other+'.',release.url),'Write to '+other+'.')
  }
  assert.match(linkQuestions('Write to &#39;info@press.example.org&#39;.',release.url),/<a href="mailto:info@press\.example\.org\?/)
  // A destination that names its own campaign keeps it, and the signed receiver gets its exact address.
  const own=new URL(form+'?utm_campaign=fixed'),signed=new URL(form),labels=readLabels(release.url+ad)
  carryLabels(own,labels)
  carryLabels(signed,labels,{destination:form,secret:'x'.repeat(32)})
  assert.deepEqual([own.href,signed.href],[form+'?utm_campaign=fixed',form])
  const gone=await publish(ctx,{expected:back.id,operation:'retire'},'unpublish')
  assert.equal((await fetch(release.url)).status,404)
  // On a private copy the page is verified and still no buyer can open it.
  const here=await publish(local,{revisionId:'first',expected:gone.id,operation:'here'},'publish')
  globalThis.fetch=async(url,init)=>publicPage(local,new Request(url,visitor(init)))
  const proof=await verify(local,{releaseId:here.id})
  assert.deepEqual([proof.outcome,proof.reach],['verified','this-computer'])
  assert.match(proof.next,/Only this computer can open the page/)
})
