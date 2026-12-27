// Build this tree first. Run node --experimental-strip-types --test tests/draft-recovery-browser.mjs
// with TROWEL_V046_ROOT pointing to the built a8c48964a76ab720a298d99901056b58d44a199a tree
// and TROWEL_V048_DIST to dist/ from 031095e3995a922f3bc9b4e359171a7b6dadcfe2.
// CHROMIUM_PATH may select an installed Chromium. Only disposable local D1 is used.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { chromium } from '@playwright/test'
import { migrate } from '../node_modules/@runeditrun/rer/modules/container/migrations.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}

const require=createRequire(import.meta.url)
const { Miniflare, convertV4MiniflareOptions }=createRequire(require.resolve('wrangler/package.json'))('miniflare')
const { unstable_splitSqlQuery:split }=require('wrangler')

// The Worker, assets and browser all use this loopback origin. Relaunch
// workerd on the same directory without restoring or migrating on return.
async function installation(t,initial) {
  const dir=await mkdtemp(join(tmpdir(),'draft-recovery-'))
  const socket=createServer()
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const port=socket.address().port
  await new Promise(resolve=>socket.close(resolve))
  const origin='http://127.0.0.1:'+port
  const fresh=()=>randomBytes(32).toString('hex')
  const local={AUTH_LOCAL:'true',AUTH_ORIGIN:origin,OWNER_EMAIL:'maker@example.invalid',MAIL_PROVIDER:'none',
    SESSION_SECRET:fresh(),INSTALLATION_KEY:fresh(),SETUP_TOKEN:fresh()}
  let host,db,browser
  const errors=[]
  t.after(async()=>{
    try { await browser?.close() }
    finally { await host?.dispose(); await rm(dir,{recursive:true,force:true}) }
    assert.deepEqual(errors,[])
  })
  const rows=async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results
  const drafts=()=>rows('tw_editorial_drafts')
  const start=async dist=>{
    await host?.dispose()
    const build=resolve(dist,'server')
    const cfg=JSON.parse(await readFile(join(build,'wrangler.json'),'utf8'))
    const chunks=(await readdir(join(build,'assets'))).filter(n=>n.endsWith('.js')).map(n=>'assets/'+n)
    host=new Miniflare(convertV4MiniflareOptions({
      host:'127.0.0.1',port,cf:false,modulesRoot:build,
      modules:[cfg.main,...chunks].map(file=>({type:'ESModule',path:join(build,file)})),
      compatibilityDate:cfg.compatibility_date,compatibilityFlags:cfg.compatibility_flags,
      bindings:{...cfg.vars,...local},d1Databases:{DB:cfg.d1_databases[0].database_id},resourcePersistencePath:dir,
      assets:{directory:resolve(build,cfg.assets.directory),binding:'ASSETS',routerConfig:{has_user_worker:true}},
      outboundService:()=>{errors.push('Unexpected outbound request');return new Response(null,{status:403})},
    }))
    await host.ready
    db=await host.getD1Database('DB')
    if (!browser) {
      await migrate(db,spec.migrations.map(m=>({...m,statements:split(m.sql)})))
      await db.prepare("INSERT INTO rer_portability_journal(source,tombstone) VALUES ('trial','invented')").run()
    }
    const health=await fetch(origin+'/health')
    assert.equal(health.status,200)
    assert.equal((await health.json()).ok,true)
    assert.deepEqual(await rows('_rer_deploy_migrations'),spec.migrations.map(({name,sha256})=>({name,sha256,state:'applied'})))
    assert.equal(spec.migrations.at(-1).name,'0056_request_amendments.sql')
    assert.deepEqual(await rows('rer_portability_journal'),[{source:'trial',tombstone:'invented'}])
    for (const table of ['tw_observations','tw_revisions','tw_releases','tw_routes']) assert.deepEqual(await rows(table),[])
  }
  await start(initial)
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const context=await browser.newContext()
  const entry=await context.request.post(origin+'/auth/bootstrap',{headers:{origin},maxRedirects:0,
    data:{token:local.SETUP_TOKEN,displayName:'Print desk',returnTo:'/app'}})
  assert.equal(entry.status(),303)
  delete local.SETUP_TOKEN
  async function tab(width) {
    const p=await context.newPage()
    p.on('pageerror',error=>errors.push(error.message))
    await p.setViewportSize({width,height:940})
    return p
  }
  return {start,origin,drafts,tab,writer:()=>({db,origin,actor:'Print studio',now:new Date().toISOString()})}
}

const id=path=>new URL(path).searchParams.get('brief')
const button=(p,name)=>p.getByRole('button',{name,exact:true}).click()
const link=(p,name)=>p.getByRole('link',{name,exact:true}).click()
const field=(p,key)=>p.locator('[name="'+key+'"]')
const fill=async(p,values)=>{for (const [k,v] of Object.entries(values)) await field(p,k).fill(v)}
const badge=p=>p.locator('.audiences a[aria-current]').innerText()
const open=async(p,url,status=200)=>assert.equal((await p.goto(url)).status(),status)
async function save(p,name='Save draft',expected=303) {
  const [reply]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/app/draft'),button(p,name)])
  assert.equal(reply.status(),expected)
  await p.waitForLoadState('domcontentloaded')
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  return p.url()
}

test('a competing correction and a layout check survive restart and a read-only .48 return',async t=>{
  const {TROWEL_V046_ROOT:old,TROWEL_V048_DIST:prior}=process.env
  assert.ok(old && prior,'Provide the two historical builds')
  const {saveDraft}=await import(resolve(old,'src/trowel/editorial.ts'))
  const {tab,start,origin,writer,drafts}=await installation(t,prior)
  const a=await tab(1410), b=await tab(390)
  await open(a,origin+'/app/drafts')
  await link(a,'Draft from a brief')
  await fill(a,{name:'Linocut prints',reference:'Studio card',claim:'12 prints for $36',terms:'Delivery included.',cta:'Choose prints'})
  const original=await save(a,'Save offer')
  await start(join(old,'dist'))
  const prose=await saveDraft(writer(),{previous:id(original),
    draft:{title:'Studio update',body:'Collection on Saturday.',notes:'Compare <studio> terms.'}})
  const plain=origin+prose.path
  const before=await drafts()
  await start(prior)
  await open(a,original,500)
  await open(b,plain)
  assert.deepEqual(await drafts(),before)

  await start('dist')
  await open(a,original)
  await open(b,plain)
  await link(b,'Compare this edit with the saved fields')
  for (const p of [a,b]) await field(p,'recover').check()
  const winner=await save(a,'Save offer')
  const protectedRows=await drafts()
  assert.equal(protectedRows.at(-1).previous,prose.id)
  await fill(b,{cta:'Select this set'})
  await save(b,'Save offer',409)
  assert.equal((await b.reload()).status(),409)
  assert.equal(await field(b,'previous').inputValue(),id(winner))
  assert.equal(await field(b,'recover').count(),0)
  assert.ok(await b.getByLabel('Saved edit · Choose prints').isVisible())
  await b.getByLabel('Your edit · Select this set').check()
  const [saved]=await Promise.all([b.waitForEvent('popup'),link(b,'Open saved fields in a new tab')])
  assert.equal(await field(saved,'cta').inputValue(),'Choose prints')
  assert.equal(id(saved.url()),id(winner))
  await saved.close()
  assert.ok(await b.getByLabel('Your edit · Select this set').isChecked())
  assert.deepEqual(await drafts(),protectedRows)
  const combined=await save(b,'Save combined version')
  assert.equal(await field(b,'cta').inputValue(),'Select this set')
  const resolved=await drafts()
  assert.deepEqual(resolved.slice(0,-1),protectedRows)
  assert.equal(resolved.at(-1).previous,id(winner))
  await open(a,winner)
  assert.equal(await field(a,'cta').inputValue(),'Choose prints')
  assert.ok(await field(a,'cta').isDisabled())

  await open(a,combined)
  async function audience(name,mobileCta) {
    await link(a,'Create audience draft')
    await fill(a,{audience:name,heading:name+' prints',section:'Visit the studio.'})
    if (mobileCta) {
      await button(a,'Mobile')
      await fill(a,{mobileCta})
      await button(a,'Desktop')
    }
    return save(a)
  }
  const shopButton='Ask about shop pickup'
  const collectors=await audience('Collectors'), shops=await audience('Shops',shopButton)
  const stale='Choose a dozen for thirty-six dollars'
  const current={claim:'8 prints for £28',terms:'Saturday pickup only. No shipping.'}
  await open(b,collectors)
  await button(b,'Mobile')
  await fill(b,{mobileCta:stale})
  await link(a,'Edit shared offer')
  await fill(a,current)
  const offer=await save(a,'Save offer')
  async function review(url) {
    await open(a,url)
    for (const key of ['claim','terms']) await a.locator('#offer-review [data-put="'+key+'"]').click()
    await field(a,'review').check()
    return save(a)
  }
  const peer=await review(shops), checked=await review(collectors)
  const reviewed=await drafts()
  await save(b,'Save draft',409)
  const merged=await save(b,'Save combined version')
  assert.equal(new URL(merged).searchParams.get('size'),'mobile')
  const layouts=async (p,mobileCta)=>{
    for (const layout of ['Desktop','Mobile']) {
      await button(p,layout)
      const preview=p.frameLocator('iframe')
      for (const [k,v] of Object.entries({...current,cta:layout==='Mobile'?mobileCta:'Select this set'})) {
        assert.equal(await preview.locator('[data-copy="'+k+'"]:visible').innerText(),v)
      }
    }
  }
  const inspect=async p=>{
    assert.match(await badge(p),/Review offer/)
    assert.match(await p.locator('#offer-review').innerText(),/Changed since that check · Mobile button text/)
    assert.equal(await field(p,'review').isChecked(),false)
    await layouts(p,stale)
  }
  await inspect(b)
  await open(a,origin+'/app/drafts')
  const listing=audience=>a.locator('.drafts aside a').filter({hasText:audience}).innerText()
  assert.match(await listing('Collectors'),/Review offer/)
  assert.match(await listing('Shops'),/layouts checked/)
  await b.close()
  await start('dist')
  const replacement=await tab(390)
  await open(replacement,merged)
  await inspect(replacement)
  await replacement.locator('#offer-review').getByRole('link',{name:'Collectors',exact:true}).click()
  assert.equal(id(replacement.url()),id(checked))
  assert.ok(await field(replacement,'mobileCta').isDisabled())
  assert.equal(await field(replacement,'mobileCta').inputValue(),'')
  await link(replacement,'Open latest version')
  assert.equal(id(replacement.url()),id(merged))
  await open(a,checked)
  assert.equal(await field(a,'mobileCta').inputValue(),'')
  await open(a,peer)
  assert.match(await badge(a),/layouts checked/)
  await layouts(a,shopButton)
  await field(replacement,'review').check()
  await button(replacement,'Restore previous mobile button text')
  assert.equal(await field(replacement,'review').isChecked(),false)
  await save(replacement)
  assert.match(await badge(replacement),/Review offer/)
  await field(replacement,'review').check()
  await save(replacement)
  assert.match(await badge(replacement),/layouts checked/)
  await replacement.locator('details:has([data-put=mobileCta]) summary').click()
  await button(replacement,'Restore previous mobile button text')
  const restored=await save(replacement)
  await inspect(replacement)

  const snapshot=await drafts()
  assert.deepEqual(snapshot.slice(0,reviewed.length),reviewed)
  await start(prior)
  for (const path of [original,plain,checked,peer,merged,restored]) await open(a,path)
  for (const path of [winner,combined,offer]) await open(a,path,500)
  assert.deepEqual(await drafts(),snapshot)
  await start('dist')
  for (const path of [original,plain,winner,combined,offer]) await open(a,path)
  assert.equal(await field(a,'claim').inputValue(),current.claim)
  await open(a,peer)
  assert.match(await badge(a),/layouts checked/)
  await layouts(a,shopButton)
  await open(a,restored)
  await inspect(a)
  assert.deepEqual(await drafts(),snapshot)
  await fill(a,{mobileCta:'Pick up eight prints'})
  await field(a,'review').check()
  const final=await save(a)
  assert.match(await badge(a),/layouts checked/)
  assert.equal(await field(a,'offerId').inputValue(),id(offer))
  assert.equal(await field(a,'mobileCta').inputValue(),'Pick up eight prints')
  await layouts(a,'Pick up eight prints')
  await open(a,offer)
  assert.equal(await a.locator('.audiences a').filter({hasText:'layouts checked'}).count(),2)
  const corrected=await drafts()
  assert.deepEqual(corrected.slice(0,-1),snapshot)
  assert.equal(corrected.at(-1).id,id(final))
  assert.equal(corrected.at(-1).previous,id(restored))
})
