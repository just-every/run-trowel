import assert from 'node:assert/strict'
import run from '../src/site/run.json' with { type: 'json' }

// Exercise the public site before opening the private installation.
export async function openRunSite(browser, site) {
  assert.ok(site && ['localhost', '127.0.0.1'].includes(new URL(site).hostname))
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  try {
    assert.equal((await page.goto(site)).status(), 200)
    const example = page.locator('figure').filter({ has: page.locator('mark') })
    assert.ok(await example.isVisible())
    assert.equal(await example.locator('a,button,input,[tabindex]').count(), 0)
    await page.locator('header a[href="/docs"]').click()
    await page.locator('article a[href="/docs/recorded-search"]').click()
    await page.reload()
    await page.locator('header a[href="/run"]').click()
    const command = page.locator('main pre code').first()
    await command.waitFor()
    assert.ok((await command.textContent()).includes(new URL(run.repository).pathname.slice(1)))
    assert.equal(await page.locator('[data-copy]').getAttribute('data-copy'), await command.textContent())
  } finally {
    await page.close()
  }
}
