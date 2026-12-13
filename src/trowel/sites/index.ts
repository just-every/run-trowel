import { field, Invalid, type Command, type Context, type Input } from '../model.ts'
import { crawl } from './crawl.ts'
import { compare, findings } from './issues.ts'
import { withEgress } from './network.ts'
import { crawlable, inScope, publicUrl, requireUrl, type Scope, urlLimit } from './urls.ts'

interface Site extends Scope {
  id: string
  observed_url: string
  entry_url: string
  token: string
  registered_at: string
  registered_by: string
  verified_at: string | null
  verified_by: string | null
}

function optional(input: Input, key: string, limit: number): string | null {
  return input[key] === undefined ? null : field(input, key, limit)
}

function checkInput(input: Input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Invalid('Use an input object')
}

function proofUrl(site: Site): URL {
  return new URL('/.well-known/trowel-verification/' + site.id + '.txt', site.origin)
}

function view(site: Site) {
  return {
    siteId: site.id, origin: site.origin, scope: site.scope,
    observedUrl: site.observed_url, entryUrl: site.entry_url,
    registeredAt: site.registered_at, registeredBy: site.registered_by,
    verification: {
      method: 'published_token', url: proofUrl(site).href, token: site.token,
      verifiedAt: site.verified_at, verifiedBy: site.verified_by,
    },
  }
}

async function getSite(ctx: Context, input: Input): Promise<Site> {
  checkInput(input)
  const site = await ctx.db.prepare('SELECT * FROM trowel_sites WHERE id = ?')
    .bind(field(input, 'siteId', 80)).first<Site>()
  if (!site) throw new Invalid('Site was not found', 404)
  return site
}

const register: Command = async (ctx, input) => {
  checkInput(input)
  const observed = field(input, 'url', urlLimit)
  const url = requireUrl(observed)
  const scopePath = optional(input, 'scope', urlLimit)
  if (scopePath && (!scopePath.startsWith('/') || scopePath.startsWith('//') || /[?#]/.test(scopePath))) {
    throw new Invalid('Scope must be an origin-relative path')
  }
  const root = scopePath ? requireUrl(url.origin + scopePath) : new URL(url.pathname, url.origin)
  const scope = root.pathname.replace(/\/$/, '') || '/'
  const siteScope = { origin: url.origin, scope }
  const containsEntry = inScope(siteScope, url)
  const entry = containsEntry ? url : root
  if ((!containsEntry && url.pathname !== '/') || !crawlable(siteScope, entry)) {
    throw new Invalid('Use a homepage or an entry URL in the declared scope')
  }

  await ctx.db.prepare(
    'INSERT INTO trowel_sites (id, origin, scope, observed_url, entry_url, token, registered_at, registered_by) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (origin, scope) DO NOTHING',
  ).bind(crypto.randomUUID(), url.origin, scope, observed, entry.href, crypto.randomUUID(), ctx.now, ctx.actor).run()
  const site = await ctx.db.prepare('SELECT * FROM trowel_sites WHERE origin = ? AND scope = ?')
    .bind(url.origin, scope).first<Site>()
  if (!site) throw new Error('Site registration could not be read back')
  return view(site)
}

const verify: Command = async (ctx, input) => {
  const site = await getSite(ctx, input)
  const url = proofUrl(site)
  return withEgress(ctx, site.origin, async network => {
    const trail = await network.walk(url, 'proof', candidate => candidate.href === url.href ? null : 'outside_scope', 0)
    const reply = trail.reply
    if (reply?.status !== 200 || reply.bodyState !== 'read' || reply.body.trim() !== site.token) {
      const outcome = !reply ? trail.outcome : reply.status !== 200 ? 'unexpected_status'
        : reply.bodyState === 'read' ? 'token_mismatch' : reply.bodyState
      return {
        ...view(site), verified: false,
        check: { status: reply?.status ?? trail.hops.at(-1)?.status ?? null, outcome },
      }
    }
    const updated = await ctx.db.prepare(
      'UPDATE trowel_sites SET verified_at = ?, verified_by = ? WHERE id = ? RETURNING *',
    ).bind(ctx.now, ctx.actor, site.id).first<Site>()
    if (!updated) throw new Error('Site verification could not be read back')
    return { ...view(updated), verified: true, check: { status: 200, outcome: 'matched' } }
  })
}

export async function verified(ctx: Context, url: string): Promise<boolean> {
  const target = publicUrl(url)
  if (!target) return false
  const result = await ctx.db.prepare(
    "SELECT 1 AS ok FROM trowel_sites WHERE origin = ? AND verified_at IS NOT NULL " +
    "AND (scope = '/' OR scope = ? OR instr(?, scope || '/') = 1) LIMIT 1",
  ).bind(target.origin, target.pathname, target.pathname).first<{ ok: number }>()
  return result?.ok === 1
}

type SavedAudit = {
  startUrl: string
  issues: ReturnType<typeof findings>
}

const runAudit: Command = async (ctx, input) => {
  const site = await getSite(ctx, input)
  if (!site.verified_at) throw new Invalid('Verify this site before crawling', 403)
  const requested = optional(input, 'url', urlLimit)
  const target = requested ? requireUrl(requested) : null
  if (target && !crawlable(site, target)) throw new Invalid('URL is outside the crawl scope')
  const priorId = optional(input, 'recheck', 80)
  const requestId = optional(input, 'requestId', 120)
  const parameters = JSON.stringify([target?.href ?? null, priorId])

  async function replay() {
    if (!requestId) return null
    const audit = await ctx.db.prepare('SELECT parameters, receipt_json FROM trowel_site_audits WHERE site_id = ? AND request_id = ?')
      .bind(site.id, requestId).first<{ parameters: string; receipt_json: string }>()
    if (audit && audit.parameters !== parameters) throw new Invalid('Request ID already belongs to a different audit', 409)
    return audit ? JSON.parse(audit.receipt_json) as unknown : null
  }

  const existing = await replay()
  if (existing) return existing
  let prior: SavedAudit | null = null
  if (priorId) {
    const row = await ctx.db.prepare('SELECT receipt_json FROM trowel_site_audits WHERE site_id = ? AND id = ?')
      .bind(site.id, priorId).first<{ receipt_json: string }>()
    if (!row) throw new Invalid('Audit was not found for this site', 404)
    prior = JSON.parse(row.receipt_json) as SavedAudit
  }

  const startUrl = target?.href ?? prior?.startUrl ?? site.entry_url
  const oldIssues = prior?.issues.filter(issue => !target || issue.url === target.href) ?? []
  const seeds = new Set(!target && oldIssues.length ? oldIssues.map(issue => issue.url) : [startUrl])
  const recheckLinks = prior ? new Map<string, Set<string>>() : undefined
  for (const issue of oldIssues) {
    if (!issue.target || !recheckLinks) continue
    const destinations = recheckLinks.get(issue.url) ?? new Set<string>()
    destinations.add(issue.target)
    recheckLinks.set(issue.url, destinations)
  }
  const scope = { origin: site.origin, scope: site.scope }
  return withEgress(ctx, site.origin, async network => {
    const existing = await replay()
    if (existing) return existing
    const sampled = await crawl(network, scope, [...seeds].map(url => new URL(url)), !target && !prior, recheckLinks)
    const issues = findings(sampled.pages, scope)
    const receipt = {
      auditId: crypto.randomUUID(), siteId: site.id, actor: ctx.actor, capturedAt: ctx.now, scope, startUrl,
      ...sampled, issues,
      recheck: priorId ? { auditId: priorId, issues: compare(oldIssues, issues, sampled.pages) } : null,
    }
    await ctx.db.prepare(
      'INSERT INTO trowel_site_audits (id, site_id, request_id, parameters, receipt_json) VALUES (?, ?, ?, ?, ?)',
    ).bind(receipt.auditId, site.id, requestId, parameters, JSON.stringify(receipt)).run()
    return receipt
  })
}

export const commands: Record<string, Command> = Object.setPrototypeOf({
  'site.register': register,
  'site.verify': verify,
  'site.crawl': runAudit,
}, null)
