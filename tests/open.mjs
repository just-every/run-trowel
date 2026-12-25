// Hosted isolated proof. Never expose the private development entry in logs.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { companyPage, openRunSite } from './run-site.mjs'
import { chromium } from '@playwright/test'
import { browser as person } from './visitor.mjs'

const rer=(...args)=>execFileSync('pnpm',['exec','rer',...args],{encoding:'utf8',stdio:'pipe',timeout:360000})
let browser
try {
  const output=rer('dev')
  const address=output.match(/^RER_OPEN (\S+)/m)?.[1]
  if(!address || !['localhost','127.0.0.1'].includes(new URL(address).hostname)) throw Error('Local owner entry missing')
  const origin=new URL(address).origin
  browser=await chromium.launch()
  await openRunSite(browser, output.match(/^RER_SITE (\S+)/m)?.[1])
  const page=await browser.newPage()
  await page.goto(address)
  await page.waitForURL(url=>url.pathname==='/app')
  for (const path of ['/app','/','/signin','/agents/keys']) {
    await page.goto(origin+path)
    await companyPage(page)
  }
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:940})
    await page.goto(origin+'/app?new')
    const slug='wholesale-'+width
    const fields={query:'coffee tasting for cafés',url:'https://coffee.example.org/wholesale',source:'Google Search Console',
      start:'2026-10-01',end:'2026-10-31',impressions:'2412',clicks:'51',coverage:'Top queries, mobile',
      slug,assertion:'We roast two seasonal espresso blends each week.',factSource:'https://coffee.example.org/roastery',
      rationale:'Answer the sampling question before describing the range.',
      audience:'Independent cafés',channel:'Organic search',
      goal:'Wholesale sample requests'}
    for(const [name,value] of Object.entries(fields)) {
      if (['source','slug','audience'].includes(name)) await page.locator('[data-next]:visible').click()
      await page.locator('[name="'+name+'"]').fill(value)
    }
    await page.locator('form[action="/app/draft"] button[type=submit]').click()
    await page.locator('a[href*="tab=changes"]').click()
    await page.frameLocator('iframe').locator('h1').waitFor()
    await page.goBack()
    const detail=page.url()
    await page.locator('form[action="/app/publish"] button').click()
    await page.waitForSelector('form[action="/app/verify"]')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    // A headless browser names itself and sends no language, and Trowel counts no request from one as a person.
    const visitor=await browser.newPage({viewport:{width,height:940},userAgent:person['User-Agent'],locale:'en-GB'})
    const response=await visitor.goto(origin+'/p/'+slug)
    assert.equal(response.status(),200)
    assert.ok(response.headers()['x-trowel-release'])
    await companyPage(visitor)
    await visitor.locator('input[name=email]').fill('sample@example.invalid')
    await visitor.locator('input[name=consent]').check()
    await visitor.locator('form button').click()
    await visitor.waitForURL(url=>url.pathname.startsWith('/lead/'))
    await page.goto(detail)
    assert.equal(await page.locator('[data-outcome]').getAttribute('data-outcome'),'verified')
    assert.equal(await page.locator('[data-leads]').getAttribute('data-leads'),'1')
    await page.getByRole('link',{name:'Requests',exact:true}).click()
    assert.ok(await page.getByText('sample@example.invalid',{exact:true}).isVisible())
    // The menu lists every release, so a request to an earlier version of the page is never hidden.
    assert.equal(new URL(page.url()).pathname,'/app/requests')
    await page.getByRole('link',{name:'Open',exact:true}).click()
    await page.getByRole('button',{name:'Erase contact',exact:true}).waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    const receipt=page.url()
    assert.equal((await visitor.goto(receipt)).status(),200)
    assert.equal(await visitor.getByText('sample@example.invalid',{exact:true}).count(),0)
    await page.getByRole('button',{name:'Erase contact',exact:true}).click()
    await page.getByText('The address, the telephone number and the question of this request are erased.').waitFor()
    await page.getByRole('link',{name:'Back to revision'}).click()
    assert.equal(await page.locator('[data-leads]').getAttribute('data-leads'),'1')
    await page.locator('form[action="/app/unpublish"] button').click()
    await page.waitForSelector('form[action="/app/publish"]')
    assert.equal((await visitor.goto(origin+'/p/'+slug)).status(),404)
    await visitor.close()
    console.log('Native owner, search, verified publication, private request erasure and retirement passed at',width)
  }
  rer('dev','--stop')
  const plan=rer('deploy','--dry-run','--json').trim().split('\n')
    .map(line=>JSON.parse(line)).find(event=>event.event==='result')
  assert.ok(plan)
  assert.equal(plan.dryRun,true)
  assert.equal(plan.deployed,false)
  assert.equal(plan.providerChecked,false)
  console.log('Offline application deploy plan passed with providerChecked=false')
} catch(error) {
  const message=String(error.message).split('\n')[0].replace(/https?:\S+/g,'[address]')
  console.error(error.name,message.slice(0,160))
  process.exitCode=1
} finally {
  await browser?.close()
  try {rer('dev','--stop')} catch {console.error('Could not stop development copy');process.exitCode=1}
}
