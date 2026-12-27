// Build this tree first. Run node --experimental-strip-types --test tests/draft-recovery-browser.mjs
// with TROWEL_V046_ROOT pointing to the built a8c48964a76ab720a298d99901056b58d44a199a tree
// and TROWEL_V048_DIST to dist/ from 031095e3995a922f3bc9b4e359171a7b6dadcfe2.
// TROWEL_BASE_DIST is dist/ from 8676051b3ffe8b4af02386e192ded35697e97ee4.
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
  async function session() {
    const context=await browser.newContext()
    context.on('page',p=>p.on('pageerror',error=>errors.push(error.message)))
    return context
  }
  const context=await session()
  const entry=await context.request.post(origin+'/auth/bootstrap',{headers:{origin},maxRedirects:0,
    data:{token:local.SETUP_TOKEN,displayName:'Print desk',returnTo:'/app'}})
  assert.equal(entry.status(),303)
  delete local.SETUP_TOKEN
  async function tab(width,role) {
    const viewer=role?await session():context
    if (role) {
      // No mail sender or From address. Use the local owner's one-time
      // invitation in a separate browser context, entirely on loopback.
      const invitation=await context.request.post(origin+'/auth/invite',{headers:{origin},
        data:{role,email:role+'@example.invalid',displayName:'North desk'}})
      assert.equal(invitation.status(),202)
      const {delivery,inviteUrl}=await invitation.json()
      assert.equal(delivery,'failed')
      const answer=await viewer.request.post(origin+'/auth/confirm',{headers:{origin},maxRedirects:0,
        data:{token:new URL(inviteUrl).searchParams.get('token')}})
      assert.equal(answer.status(),303)
    }
    const p=await viewer.newPage()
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

async function cancelClose(p) {
  const dialog=p.waitForEvent('dialog',{timeout:5000})
  await p.close({runBeforeUnload:true})
  const prompt=await dialog
  assert.equal(prompt.type(),'beforeunload')
  await prompt.dismiss()
  assert.equal(p.isClosed(),false)
}

test('a new audience survives an offer conflict, an interrupted comparison and a second correction before its only save',async t=>{
  const {TROWEL_V046_ROOT:old,TROWEL_V048_DIST:prior,TROWEL_BASE_DIST:base}=process.env
  assert.ok(old && prior && base,'Provide the three historical builds')
  const {saveDraft}=await import(resolve(old,'src/trowel/editorial.ts'))
  const {tab,start,origin,writer,drafts}=await installation(t,base)
  const owner=await tab(1360), editor=await tab(390,'admin'), member=await tab(390,'member')
  const list=origin+'/app/drafts'
  await open(owner,list)
  await link(owner,'Draft from a brief')
  const offer={name:'Cedar blocks',reference:'Studio card',claim:'4 blocks for £18',terms:'Delivery included.',cta:'Choose blocks'}
  await fill(owner,offer)
  const original=await save(owner,'Save offer')
  await link(owner,'Create audience draft')
  await fill(owner,{audience:'Schools',heading:'Studio day'})
  const peer=await save(owner)
  await link(owner,'Create audience draft')
  await fill(owner,{audience:'Lost on Back',heading:'Unfinished heading'})

  await start('dist')
  await open(editor,original+'&revision=from-pages')
  await link(editor,'Create audience draft')
  const desktop={audience:'Carvers & friends',heading:'A "quiet" bench',sectionTitle:'Practice',
    section:'Try cedar <first>.\nBring a friend.'}
  const mobile={mobileHeading:'Bench <time>',mobileCta:'Ask about tools',mobileClaim:'A set of four',
    mobileSection:'</textarea><script>untrusted()</script>',note:'Weekend <carving> & phones'}
  await fill(editor,desktop)
  await button(editor,'Mobile')
  await fill(editor,mobile)
  await field(editor,'mobilePosition').selectOption('before')
  await start(join(old,'dist'))
  const prose=await saveDraft(writer(),{previous:id(original),
    draft:{title:'Card <update>',body:'Studio collection only.',notes:'Compare <new> conditions.'}})
  const plain=origin+prose.path
  const before=await drafts()
  assert.equal(before.length,3)
  await start(base)
  await save(owner,'Save draft',409)
  assert.equal(await owner.locator('body').innerText(),'Resolve the plain offer edit first')
  assert.equal((await owner.goBack()).status(),409)
  assert.equal(await owner.locator('form').count(),0)
  assert.deepEqual(await drafts(),before)

  await start('dist')
  const posts=[]
  editor.on('request',r=>{if (r.method()==='POST') posts.push(r.url())})
  await save(editor,'Save draft',409)
  const retained=async()=>{
    assert.equal(editor.url(),origin+'/app/draft')
    assert.equal(await field(editor,'offerId').inputValue(),id(original))
    assert.equal(await field(editor,'previous').inputValue(),'')
    assert.equal(await field(editor,'revision').inputValue(),'from-pages')
    assert.equal(await field(editor,'size').inputValue(),'mobile')
    for (const [k,v] of Object.entries({...desktop,...mobile,mobilePosition:'before'})) assert.equal(await field(editor,k).inputValue(),v)
    assert.equal(await editor.locator('a[href*="requests"],[name=recover],script:not([nonce])').count(),0)
    assert.deepEqual(await editor.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0])
  }
  await retained()
  assert.match(await editor.locator('#offer-review').innerText(),/Studio collection only\.[\s\S]*Compare <new> conditions\./)
  assert.equal(await field(editor,'review').count(),0)
  assert.equal(await editor.getByRole('button',{name:'Save draft'}).count(),0)
  const request={headers:{origin,accept:'text/html'},maxRedirects:0,
    form:await editor.locator('form.editor').evaluate(form=>Object.fromEntries(new FormData(form)))}
  assert.equal((await member.request.post(origin+'/app/draft',request)).status(),403)
  assert.equal((await editor.request.post(origin+'/app/draft',{...request,headers:{origin:'https://elsewhere.invalid'}})).status(),403)
  const anonymous=await fetch(origin+'/app/draft',{method:'POST',headers:request.headers,redirect:'manual',body:new URLSearchParams(request.form)})
  assert.equal(anonymous.status,303)
  assert.equal(anonymous.headers.get('location'),'/signin')
  await editor.locator('#keep-copy summary').click()
  await button(editor,'Select text')
  const copy=await editor.locator('#keep-copy textarea').evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd))
  for (const text of [...Object.values(desktop),...Object.values(mobile),'Before the offer','Use desktop']) assert.ok(copy.includes(text))
  await cancelClose(editor)
  await start('dist')
  await save(editor,'Check offer again',409)
  await retained()
  const [offerTab]=await Promise.all([editor.waitForEvent('popup'),link(editor,'Compare the shared offer in a new tab')])
  assert.equal(await offerTab.evaluate(()=>window.opener===null),true)
  assert.equal(await field(offerTab,'recover').inputValue(),prose.id)
  assert.equal(await field(offerTab,'recover').isChecked(),false)
  await open(owner,original)
  assert.deepEqual(await drafts(),before)
  const update={claim:'3 blocks for £15',terms:'Saturday pickup only.'}
  await fill(owner,update)
  for (const p of [owner,offerTab]) await field(p,'recover').check()
  const winner=await save(owner,'Save offer')
  const buttonText='Select a set'
  await fill(offerTab,{cta:buttonText})
  await save(offerTab,'Save offer',409)
  await offerTab.locator('#keep-copy summary').click()
  await button(offerTab,'Select text')
  assert.match(await offerTab.locator('#keep-copy textarea').inputValue(),/Undecided/)
  for (const v of Object.values(update)) await offerTab.getByLabel('Saved edit · '+v).check()
  const chosen=offerTab.getByLabel('Your edit · '+buttonText)
  await chosen.check()
  await fill(offerTab,{note:'Keep my button'})
  await cancelClose(offerTab)
  assert.ok(await chosen.isChecked())
  const selections=await offerTab.locator('#keep-copy textarea').inputValue()
  for (const v of [...Object.values(update),buttonText,'Keep my button']) assert.ok(selections.includes(v))
  assert.doesNotMatch(selections,/Undecided|Delivery included/)
  const protectedRows=await drafts()
  assert.equal(protectedRows.length,4)
  assert.equal(protectedRows.at(-1).previous,prose.id)
  await save(editor,'Check offer again',409)
  await retained()
  assert.equal(await field(editor,'review').inputValue(),id(winner))
  assert.equal(await field(editor,'review').isChecked(),false)
  assert.deepEqual(await drafts(),protectedRows)
  for (const k of ['claim','terms']) await editor.locator('#offer-review [data-put='+k+']').click()
  await button(editor,'Mobile')
  await fill(editor,{mobileClaim:'A set of three'})
  await field(editor,'review').check()
  const combined=await save(offerTab,'Save combined version')
  await save(editor,'Save draft',409)
  assert.equal(await field(editor,'review').inputValue(),id(combined))
  assert.equal(await field(editor,'review').isChecked(),false)
  assert.equal(await field(editor,'mobileClaim').inputValue(),'A set of three')
  assert.equal(await field(editor,'note').inputValue(),mobile.note)
  const resolved=await drafts()
  assert.deepEqual(resolved.slice(0,-1),protectedRows)
  assert.equal(resolved.at(-1).previous,id(winner))
  assert.notEqual(resolved.at(-1).actor,protectedRows.at(-1).actor)
  await field(editor,'review').check()
  await editor.locator('#offer-review [data-put=cta]').click()
  assert.equal(await field(editor,'review').isChecked(),false)
  async function layouts(p) {
    for (const layout of ['Desktop','Mobile']) {
      await button(p,layout)
      const frame=p.frameLocator('iframe')
      const expected=layout==='Desktop'?{...desktop,...update,cta:buttonText}:
        {heading:mobile.mobileHeading,claim:'A set of three',terms:update.terms,cta:mobile.mobileCta,section:mobile.mobileSection}
      for (const [k,v] of Object.entries(expected)) {
        if (k!=='audience') assert.equal(await frame.locator('[data-copy="'+k+'"]:visible').textContent(),v)
      }
      assert.equal(await frame.locator('.message:visible section + .offer').count(),layout==='Mobile'?1:0)
    }
  }
  await layouts(editor)
  await field(editor,'review').check()
  const audience=await save(editor)
  assert.match(await badge(editor),/layouts checked/)
  assert.equal(new URL(audience).searchParams.get('revision'),'from-pages')
  assert.deepEqual(posts,Array(5).fill(origin+'/app/draft'))
  const snapshot=await drafts()
  assert.deepEqual(snapshot.slice(0,-1),resolved)
  const row=snapshot.at(-1), body=JSON.parse(row.body)
  assert.equal(row.id,id(audience))
  assert.equal(row.previous,null)
  assert.equal(row.actor,resolved.at(-1).actor)
  assert.equal(row.notes,mobile.note)
  assert.equal(body.offerId,id(combined))
  assert.equal(body.root,id(original))
  assert.equal(body.checked,true)
  for (const dist of ['dist',base,prior,'dist']) {
    await start(dist)
    for (const url of [list,original,plain,peer,audience]) await open(owner,url)
    await layouts(owner)
    for (const url of [winner,combined]) await open(owner,url,dist===prior?500:200)
    assert.deepEqual(await drafts(),snapshot)
  }
  await open(editor,audience)
  assert.match(await badge(editor),/layouts checked/)
  await open(owner,peer)
  assert.match(await badge(owner),/Review offer/)
  await open(owner,winner)
  await link(owner,'Read intervening plain edit')
  assert.match(await owner.locator('article').innerText(),/Studio collection only/)
  await open(owner,list)
  await link(owner,'Draft from a brief')
  await fill(owner,{...offer,name:'Paper models',claim:'One folding sheet'})
  await save(owner,'Save offer')
  await link(owner,'Create audience draft')
  assert.equal(await field(owner,'mobileCta').inputValue(),'')
  assert.equal(await field(owner,'note').inputValue(),'')
  await fill(owner,{audience:'Folders'})
  await save(owner)
  assert.match(await badge(owner),/layouts unchecked/)
  assert.deepEqual((await drafts()).slice(0,-2),snapshot)
})
