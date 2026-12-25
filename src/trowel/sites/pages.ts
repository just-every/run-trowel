import { field, Invalid, type Command, type Context, type Input } from '../model.ts'
import { write } from '../write.ts'
import { crawl, type PageReceipt } from './crawl.ts'
import { commands as adapter } from './index.ts'
import { compare, findings } from './issues.ts'
import { attrs, scanMarkup } from './markup.ts'
import { type Network, networkLimits, type Trail, unreachableStatus, withEgress } from './network.ts'
import { crawlable, inScope, publicUrl, type Scope, urlLimit } from './urls.ts'

// One page of the company's own website at a time. Whose website it is, its own server says before every check.

interface Site extends Scope {
  id: string
  entry_url: string
  token: string
  registered_at: string
  verified_at: string | null
}
type Issue = ReturnType<typeof findings>[number]
interface Saved {
  auditId: string
  actor: string
  capturedAt: string
  startUrl: string
  robots?: { crawlDelayMs: number | null }
  pages?: PageReceipt[]
  issues: Issue[]
  recheck: { auditId: string; issues: ReturnType<typeof compare> } | null
}

export const siteLimit = 20
export const pageMegabytes = networkLimits.bodyBytes.page / 1024 / 1024
export const proofName = 'trowel-verification'
export const localCopy = 'This is a trial copy. A web address opened from here could lead into the network around it, so Trowel opens none. ' +
  'Check pages once Trowel runs at its public address.'
export const notMeasured = 'One page, read as its server sends it. Its scripts were not run and its links not opened. Speed and the place in search results were not measured.'

// rer proves a finished build under this reserved name, cut off from every network.
const provingOrigin = 'https://rer-hosted-check.invalid'

/** Without this flag Cloudflare takes a request to a name of the installation's own zone to its server directly, past the
 * access rules the internet meets. rer sets it on every deploy, and wrangler.jsonc and deploy.json name it. */
const publicRoute = () => typeof Cloudflare !== 'undefined' && Cloudflare.compatibilityFlags?.global_fetch_strictly_public === true
const privateRoute = 'Trowel opens no page here. This installation runs without the Cloudflare setting global_fetch_strictly_public, ' +
  'so a web address of its own domain could lead past the protection that visitors meet. Put Trowel online again with rer deploy, then check the page.'

/** Only a hosted installation opens pages. A copy on somebody's computer stands in a private network itself. A text says why else not. */
export function pageChecks({ AUTH_ORIGIN = '', AUTH_LOCAL, RER_DEMO }: { AUTH_ORIGIN?: string; AUTH_LOCAL?: string; RER_DEMO?: string }): boolean | string {
  if (AUTH_LOCAL === 'true' || RER_DEMO === '1' || (AUTH_ORIGIN !== provingOrigin && !publicUrl(AUTH_ORIGIN))) return false
  return publicRoute() || privateRoute
}

/** Why no page can be opened from here, or null. */
export const closed = ({ pageChecks }: Pick<Context, 'pageChecks'>) => pageChecks === true ? null : pageChecks || localCopy

function requireChecks(ctx: Context) {
  const why = closed(ctx)
  if (why) throw new Invalid(why, 403)
}

function website(ctx: Context, input: Input): URL {
  const url = publicUrl(field(input, 'url', urlLimit))
  if (!url) throw new Invalid('Enter an address that starts with https:// and that anybody on the internet can open.')
  if (url.origin === ctx.origin) throw new Invalid('This address belongs to Trowel. It opens each page it publishes by itself. Enter a page of your own website.')
  return url
}

const checksPath = '/app/checks'
const proofFile = (site: Site) => new URL('/.well-known/trowel-verification/' + site.id + '.txt', site.origin)
export const proofTag = (site: Pick<Site, 'token'>) => `<meta name="${proofName}" content="${site.token}">`

const inHead = new Set(['html', 'head', 'title', 'meta', 'link', 'style', 'script', 'base', 'noscript', 'template'])

/** The tag counts in the head alone. A page may leave out where its head ends, so any other element ends it too. */
export function tagged(body: string, token: string): boolean {
  let found = false, head = true, aside = 0
  scanMarkup(body, true, ({ name, closing, attributes }) => {
    if (closing ? name === 'head' : !aside && !inHead.has(name)) head = false
    if (name === 'template' || name === 'noscript') aside += closing ? -1 : 1
    if (!head || aside > 0 || closing || name !== 'meta') return
    const data = attrs(attributes)
    if (data.get('name')?.trim().toLowerCase() === proofName && data.get('content')?.trim() === token) found = true
  })
  return found
}

type Proof = { proven: true } | { proven: false; why: string }

async function readProof(network: Network, site: Site): Promise<Proof> {
  const exactly = (wanted: URL) => (url: URL) => url.href === wanted.href ? null : 'outside_scope' as const
  const file = proofFile(site)
  const kept = await network.walk(file, 'proof', exactly(file), 0)
  if (kept.reply?.status === 200 && kept.reply.bodyState === 'read' && kept.reply.body.trim() === site.token) return { proven: true }
  const entry = new URL(site.entry_url)
  const home = await network.walk(entry, 'page', exactly(entry), 0)
  if (home.reply?.status === 200 && home.reply.bodyState === 'read' && tagged(home.reply.body, site.token)) return { proven: true }
  return { proven: false, why: unproven(entry, kept, home) }
}

const unreached = `answered with status ${unreachableStatus}. Cloudflare gives this status when it cannot reach a website, and Trowel cannot tell why. ` +
  'The server may be off, or the name may lead nowhere or into a private network. ' +
  'Open the website yourself. If it does not open, check its server and its DNS settings. If it does, try the check again later.'

const noAnswer = 'Its name could not be looked up, or its server did not answer. Open the website yourself, then try again.'

const tooLong = 'took too long. Open the website yourself, then try again.'

const lookYourself = 'Open it yourself to see what visitors get, then try again.'

function unproven(entry: URL, kept: Trail, home: Trail): string {
  const absent = kept.reply?.status === 404 || kept.reply?.status === 410
  // Only a server that says so tells that the file is missing. One that is off for a while may still have it.
  // An answer over the limit was read far enough: it is longer than any proof.
  const other = kept.reply?.bodyState === 'read' || kept.reply?.bodyState === 'body_limit'
  const file = absent ? 'The file is not there' : other ? 'The file holds something else' : 'The file could not be read'
  const moved = home.hops[0]?.location && publicUrl(home.hops[0].location, entry)
  if (moved && moved.origin !== entry.origin) return `${entry.origin} sends visitors on to ${moved.origin}. Add that address instead.`
  if (moved) return `${file}, and ${entry.href} sends visitors on to ${moved.href}, so its head was not read.`
  if (home.outcome === 'private_address') return `The name ${entry.host} leads into a private network, so nothing was opened.`
  if (home.outcome === 'unreachable') return `The request to ${entry.host} was ${unreached}`
  if (home.outcome === 'timeout' || home.outcome === 'time_limit') return `Reading ${entry.host} ${tooLong}`
  if (home.outcome === 'origin_rate_limit') return `The server of ${entry.host} asked for a pause. Try again later.`
  if (home.outcome === 'network_error') return `${entry.host} gave no answer. ${noAnswer}`
  if (!home.reply) return `${entry.host} could not be read.`
  if (home.reply.status !== 200) return `${file}, and ${entry.href} was answered with status ${home.reply.status}. ${lookYourself}`
  if (home.reply.bodyState !== 'read') return `${file}, and ${entry.href} could not be read as a web page.`
  return absent ? `Neither the file nor the tag was found at ${entry.origin}.` : `${file}, and the tag is not in the head of ${entry.href}.`
}

async function siteById(ctx: Context, input: Input): Promise<Site> {
  const site = await ctx.db.prepare('SELECT * FROM trowel_sites WHERE id=?').bind(field(input, 'siteId', 80)).first<Site>()
  if (!site) throw new Invalid('This website is no longer listed.', 404)
  return site
}

/** The proven address that covers a page. Without one, whatever address waits for its proof. */
async function covering(ctx: Pick<Context, 'db'>, url: URL): Promise<Site | undefined> {
  const sites = await ctx.db.prepare('SELECT * FROM trowel_sites WHERE origin=? ORDER BY verified_at IS NULL,length(scope) DESC').bind(url.origin).all<Site>()
  return sites.results.find(site => inScope(site, url))
}

export async function addSite(ctx: Context, input: Input) {
  requireChecks(ctx)
  const url = website(ctx, input)
  if (url.search) throw new Invalid('Enter the address without the part after the question mark.')
  if (!crawlable({ origin: url.origin, scope: '/' }, url)) throw new Invalid('Enter the home page of your website.')
  const { n } = (await ctx.db.prepare('SELECT count(*) AS n FROM trowel_sites').first<{ n: number }>())!
  if (n >= siteLimit) throw new Invalid(`${siteLimit} addresses are listed already. Remove one first.`, 409)
  await adapter['site.register']!(ctx, { url: url.href })
}

export async function proveSite(ctx: Context, input: Input): Promise<Proof> {
  requireChecks(ctx)
  const site = await siteById(ctx, input)
  return withEgress(ctx, site.origin, async network => {
    const proof = await readProof(network, site)
    if (proof.proven) await ctx.db.prepare('UPDATE trowel_sites SET verified_at=?,verified_by=? WHERE id=?').bind(ctx.now, ctx.actor, site.id).run()
    return proof
  })
}

/** Takes the checks of its pages along. */
export async function removeSite(ctx: Context, input: Input) {
  const { id } = await siteById(ctx, input)
  await ctx.db.batch([ctx.db.prepare('DELETE FROM trowel_site_audits WHERE site_id=?').bind(id), ctx.db.prepare('DELETE FROM trowel_sites WHERE id=?').bind(id)])
}

// A check that could not read the page neither finds nor settles anything, so the next one is compared with the last that did.
const readPrior = `SELECT receipt_json FROM trowel_site_audits WHERE site_id=? AND json_extract(receipt_json,'$.startUrl')=?
  AND json_extract(receipt_json,'$.pages[0].outcome') IN ('html','missing','redirect_loop')
  ORDER BY json_extract(receipt_json,'$.capturedAt') DESC,rowid DESC LIMIT 1`

/** The proven website a page belongs to. Asked before anybody is asked for a yes, and again before the page is opened. */
export async function ownSite(ctx: Pick<Context, 'db'>, url: URL): Promise<Site> {
  const site = await covering(ctx, url)
  if (!site) throw new Invalid(`${url.origin} is not listed as the company’s own website yet. The owner adds it once under Site checks, ${checksPath}, and the screen then shows the proof to publish.`, 403)
  if (!site.verified_at || !crawlable(site, url)) {
    throw new Invalid(`Nobody has shown yet that ${url.origin} is the company’s own website. The owner does that once under Site checks, ${checksPath}.`, 403)
  }
  return site
}

/** An owner can approve several pages of one website together. Each waits for the one before it, as long as one read may take. */
const turn = networkLimits.runMs + 2000

const checkPage: Command = async (ctx, input) => {
  requireChecks(ctx)
  const url = website(ctx, input)
  const site = await ownSite(ctx, url)
  return withEgress(ctx, site.origin, async network => {
    const proof = await readProof(network, site)
    if (!proof.proven) throw new Invalid(`The page was not opened, because its website does not show the company’s proof now. ${proof.why}`, 403)
    const scope = { origin: site.origin, scope: site.scope }
    const sampled = await crawl(network, scope, [url], false, undefined, false)
    const issues = findings(sampled.pages, scope)
    const row = await ctx.db.prepare(readPrior).bind(site.id, url.href).first<{ receipt_json: string }>()
    const prior = row && JSON.parse(row.receipt_json) as Saved
    const receipt = {
      auditId: crypto.randomUUID(), siteId: site.id, actor: ctx.actor, capturedAt: ctx.now, scope, startUrl: url.href, ...sampled, issues,
      // An issue is kept under the address that answered, which a redirect can make another one than was asked for.
      recheck: prior ? { auditId: prior.auditId, issues: compare(prior.issues, issues,
        [...sampled.pages, ...sampled.pages.map(page => ({ ...page, requestedUrl: page.url }))]) } : null,
    }
    await write(ctx, ctx.db.prepare('INSERT INTO trowel_site_audits(id,site_id,parameters,receipt_json) VALUES(?,?,?,?)')
      .bind(receipt.auditId, site.id, JSON.stringify([url.href, prior?.auditId ?? null]), JSON.stringify(receipt)),
    [ctx.db.prepare('UPDATE trowel_sites SET verified_at=?,verified_by=? WHERE id=?').bind(ctx.now, ctx.actor, site.id)])
    return told(receipt, prior)
  }, turn)
}

const problems: Record<Issue['code'], string> = {
  noindex: 'The page asks search engines not to list it.',
  missing_url: 'The page is missing.',
  redirect_loop: 'The address leads back to itself and never opens.',
  conflicting_canonical: 'The page names more than one main address for search engines.',
  invalid_canonical: 'The main address the page names for search engines cannot be used.',
  invalid_structured_data: 'The structured data for search engines has a mistake.',
  broken_internal_link: 'A link on the page leads to a missing page.',
}

/** A pause this long between two requests leaves one check too little time. */
const longPause = 5000

/** What came of opening the page, in words. */
function outcome(page: PageReceipt | undefined, pause = 0): string {
  const to = page?.skipped ? ' ' + page.skipped : ''
  if (page?.outcome === 'time_limit' && pause >= longPause) {
    return `Not read. The robots.txt of the website asks for a pause of ${Math.round(pause / 1000)} seconds between two requests. That left no time for the page.`
  }
  switch (page?.outcome) {
    case 'html': return 'Read.'
    case 'missing': return `The server says there is no such page (status ${page.status}).`
    case 'redirect_loop': return 'The address leads back to itself.'
    case 'robots_blocked': return page.hops.length ? `Not read. The page sends visitors on to an address that the robots.txt of the website asks programs not to open:${to}`
      : 'Not read. The robots.txt of the website asks programs not to open this page.'
    case 'robots_unavailable': return 'Not read. The robots.txt of the website could not be read, so the page was left alone.'
    case 'protected': return `Not read. The server refused with status ${page.status}. It may ask for a sign-in or turn programs away.`
    case 'outside_scope': return `Not read. The page sends visitors on to an address outside the website you proved:${to}`
    case 'invalid_redirect': return 'Not read. The page sends visitors on to an address that cannot be opened from the internet.'
    case 'redirect_limit': return 'Not read. The page sends visitors on too many times.'
    case 'origin_rate_limit': return 'Not read. The server asked for a pause. Try again later.'
    case 'http_error': return `Not read. The page was answered with status ${page.status}. ${lookYourself}`
    case 'body_limit': case 'total_body_limit': return `Not read. The page is larger than ${pageMegabytes} MB.`
    case 'unparsed': return page.status === 200 ? 'Not read. This is not a web page.' : `Not read. The page was answered with status ${page.status}. ${lookYourself}`
    case 'private_address': return 'Not read. The name of the website leads into a private network, so it was not opened. Check its DNS settings.'
    case 'unreachable': return `Not read. The request to the website was ${unreached}`
    case 'timeout': case 'time_limit': return `Not read. Reading the website ${tooLong}`
    case 'network_error': return page.status === null ? `Not read. The website gave no answer. ${noAnswer}`
      : 'Not read. The answer broke off before the page was complete. Try again later.'
    default: return 'Not read.'
  }
}

/** One recorded check. Whatever was not read is null, never an empty list. */
function told(saved: Saved, prior: Saved | null) {
  const page = saved.pages?.[0], html = page?.evidence?.html
  const seen = !!html || saved.issues.length > 0
  const issue = (item: Issue) => ({ code: item.code, meaning: problems[item.code] ?? item.code.replaceAll('_', ' '), url: item.url, ...(item.target && { target: item.target }) })
  return {
    checkId: saved.auditId, url: saved.startUrl, checkedAt: saved.capturedAt, checkedBy: saved.actor,
    outcome: page?.outcome ?? 'unknown', meaning: outcome(page, saved.robots?.crawlDelayMs ?? 0), status: page?.status ?? null,
    ...(page && page.url !== saved.startUrl && { finalUrl: page.url }),
    title: html?.title ?? null, description: html?.description ?? null, mainHeadings: html ? html.headings[0]! : null,
    ...(html && !html.complete && { partly: 'The markup of the page breaks off, so what comes after was not seen.' }),
    ...(html?.scripts && { scripts: 'The page runs scripts. What they add or change was not seen.' }),
    issues: seen ? saved.issues.map(issue) : null,
    earlier: (saved.recheck?.issues ?? []).flatMap(({ issueId, outcome }) => {
      const found = prior?.issues.find(item => item.id === issueId)
      return found ? [{ ...issue(found), foundAt: prior!.capturedAt, state: outcome }] : []
    }),
  }
}
export type Told = ReturnType<typeof told>

export async function recorded(ctx: Pick<Context, 'db'>, limit: number, url?: string): Promise<Told[]> {
  const { results } = await ctx.db.prepare(`SELECT a.receipt_json AS saved,p.receipt_json AS prior FROM trowel_site_audits a
    LEFT JOIN trowel_site_audits p ON p.id=json_extract(a.receipt_json,'$.recheck.auditId') AND p.site_id=a.site_id
    WHERE ?1 IS NULL OR json_extract(a.receipt_json,'$.startUrl')=?1
    ORDER BY json_extract(a.receipt_json,'$.capturedAt') DESC,a.rowid DESC LIMIT ?2`).bind(url ?? null, limit).all<{ saved: string; prior: string | null }>()
  return results.map(row => told(JSON.parse(row.saved) as Saved, row.prior ? JSON.parse(row.prior) as Saved : null))
}

export async function websites(ctx: Pick<Context, 'db'>) {
  const { results } = await ctx.db.prepare('SELECT * FROM trowel_sites ORDER BY registered_at,rowid').all<Site>()
  return results.map(site => ({
    siteId: site.id, website: site.origin + (site.scope === '/' ? '/' : site.scope), covers: site.scope === '/' ? 'every page of this address' : 'this address and what is below it',
    provenAt: site.verified_at, proof: { file: proofFile(site).href, text: site.token, page: site.entry_url, tag: proofTag(site) },
  }))
}

const listSites: Command = async (ctx, input) => {
  const url = input.url === undefined ? undefined : publicUrl(field(input, 'url', urlLimit))
  if (url === null) throw new Invalid('Use the https address of the page that was checked.')
  const why = closed(ctx), sites = await websites(ctx)
  return {
    canCheck: !why, ...(why && { why }),
    ...(!why && !sites.length && { next: `No website is listed yet. Ask the owner to add it under Site checks, ${checksPath}. This list then shows the proof to publish.` }),
    websites: sites, checks: await recorded(ctx, Number(input.limit ?? 20), url?.href), note: notMeasured,
  }
}

export const commands: Record<string, Command> = { 'site.check_page': checkPage, 'site.list': listSites }
