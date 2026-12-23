import { e, hidden } from '../fields.ts'
import { Invalid, type Context } from '../model.ts'
import { date } from '../shell.ts'
import { addSite, commands, localCopy, notMeasured, proveSite, recorded, removeSite, type Told, websites } from './pages.ts'

type Website = Awaited<ReturnType<typeof websites>>[number]
export interface Notice { text: string; status: number }

/** What the owner asked for on the screen. A refusal is told there too. */
export async function changeSites(ctx: Context, data: Record<string, string>): Promise<Notice | null> {
  try {
    if (data.check !== undefined) await commands['site.check_page']!(ctx, { url: data.check })
    else if (data.add !== undefined) await addSite(ctx, { url: data.add })
    else if (data.remove !== undefined) await removeSite(ctx, { siteId: data.remove })
    else if (data.prove !== undefined) {
      const proof = await proveSite(ctx, { siteId: data.prove })
      if (!proof.proven) return { text: 'Not proven yet. ' + proof.why, status: 200 }
    } else throw new Invalid('Choose what to do.')
    return null
  } catch (error) {
    if (!(error instanceof Invalid)) throw error
    return error.status === 429 ? { text: 'This website is being read already, or its server asked for a pause. Try again in a minute.', status: 429 }
      : { text: error.message, status: error.status }
  }
}

const address = (name: string, label: string, button: string, hint = '') => `<form method="post" action="/app/checks" class="stack">
 <label>${label}<input name="${name}" type="url" required maxlength="1000" pattern="[Hh][Tt][Tt][Pp][Ss]://.+" placeholder="https://"></label>${hint}<div><button>${button}</button></div></form>`
const button = (name: string, value: string, label: string, secondary = true) =>
  `<form method="post" action="/app/checks">${hidden(name, value)}<button${secondary ? ' class="secondary"' : ''}>${label}</button></form>`

function proven(site: Website) {
  return `<div class="spread item"><div><b>${e(site.website)}</b><p>Yours, last shown ${date(site.provenAt!)}. Covers ${site.covers}.</p></div>
  <details><summary>Remove</summary><p>Its checks go too. This cannot be undone.</p>${button('remove', site.siteId, 'Remove this website')}</details></div>`
}
function waiting(site: Website, active: boolean) {
  return `<section class="item stack"><h3>${e(site.website)} <span class="pill amber">Not proven yet</span></h3>
  <p>Do one of these two at your website, so that Trowel reads only what is yours:</p>
  <p><b>Put a tag in the head of ${e(site.proof.page)}</b><br><code class="copy">${e(site.proof.tag)}</code></p>
  <p><b>Or publish a text file</b> at ${e(site.proof.file)}<br>with this one line in it:<br><code class="copy">${e(site.proof.text)}</code></p>
  <p>Leave it there. Trowel looks for it before every check.</p>
  <div class="actions">${active ? button('prove', site.siteId, 'Look for the proof', false) : ''}${button('remove', site.siteId, 'Remove')}</div></section>`
}

const quoted = (value: string | null, partly: boolean) => value ? '“' + e(value) + '”' : partly ? 'Not seen' : 'None'
function facts(check: Told) {
  if (check.mainHeadings === null) return ''
  const partly = !!check.partly
  return `<dl class="rows"><dt>Title</dt><dd>${quoted(check.title, partly)}</dd><dt>Description</dt><dd>${quoted(check.description, partly)}</dd>
  <dt>Main headings</dt><dd>${check.mainHeadings || (partly ? 'Not seen' : 'None')}</dd></dl>`
}
const where = (issue: { url: string; target?: string }, check: Told) =>
  (issue.url === check.url ? '' : ' ' + e(issue.url)) + (issue.target ? ' ' + e(issue.target) : '')
function check(item: Told) {
  return `<section class="item stack"><h3>${e(item.url)}</h3><small>${date(item.checkedAt)}</small>
  ${item.outcome === 'html' ? '' : `<p>${e(item.meaning)}</p>`}${item.finalUrl ? `<p>Visitors are sent on to ${e(item.finalUrl)}</p>` : ''}${facts(item)}
  ${item.issues === null ? '' : item.issues.map(issue => `<p><span class="pill amber">Problem</span> ${e(issue.meaning)}${where(issue, item)}</p>`).join('') || '<p>No problem found in what was read.</p>'}
  ${item.earlier.map(issue => `<p><span class="pill">${issue.state === 'resolved' ? 'Resolved' : issue.state === 'open' ? 'Still there' : 'Not confirmed'}</span> ${e(issue.meaning)}${where(issue, item)} Found ${date(issue.foundAt)}.</p>`).join('')}
  ${[item.partly, item.scripts].filter(Boolean).map(text => `<small>${e(text)}</small>`).join('')}</section>`
}

export async function siteChecks(ctx: Context, notice: Notice | null = null) {
  const active = !!ctx.pageChecks, sites = await websites(ctx), checks = await recorded(ctx, 30)
  const own = sites.filter(site => site.provenAt), open = sites.filter(site => !site.provenAt)
  return `${notice ? `<p role="alert" class="pill amber">${e(notice.text)}</p>` : ''}
  ${active ? '' : `<p>${e(localCopy)}</p>`}
  ${active && own.length ? `<h2>Check a page</h2>${address('check', 'Page of your website', 'Check page')}` : ''}
  ${active || sites.length ? `<h2>Your website</h2>${own.map(proven).join('')}${open.map(site => waiting(site, active)).join('')}` : ''}
  ${active ? own.length || open.length ? `<details><summary>Add another address</summary>${address('add', 'Home page of the other address', 'Add')}</details>`
    : `<p>Trowel can read a page of the website you already have, one at a time, and tell what search engines would trip over. First show that the website is yours.</p>
    ${address('add', 'Home page of your website', 'Continue', '<small>The home page covers every page of that address. A longer address covers what is below it.</small>')}` : ''}
  ${active || checks.length ? `<h2>Checked pages</h2>${checks.map(check).join('') || '<p>No page checked yet.</p>'}${checks.length ? `<small>${e(notMeasured)}</small>` : ''}` : ''}`
}
