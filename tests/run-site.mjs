import assert from 'node:assert/strict'
import run from '../src/site/run.json' with { type: 'json' }

// An installation is the company's own and names no maker beyond Trowel.
export const companyPage = async page =>
  assert.doesNotMatch(await page.content(), /justevery\.com|Part of JustEvery/, page.url())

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
    for (const path of ['/', '/docs', '/docs/recorded-search', '/docs/hosting', '/run', '/contract', '/404']) {
      await page.goto(new URL(path, site).href)
      const link = page.getByRole('link', { name: 'JustEvery', exact: true })
      assert.equal(await link.getAttribute('href'), 'https://justevery.com/', path)
      assert.equal(await link.locator('..').innerText(), 'Part of JustEvery')
    }
  } finally {
    await page.close()
  }
}
