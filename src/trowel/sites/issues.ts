import { type PageReceipt } from './crawl.ts'
import { type Scope } from './urls.ts'

type Code = 'redirect_loop' | 'missing_url' | 'conflicting_canonical' | 'invalid_canonical' |
  'noindex' | 'broken_internal_link' | 'invalid_structured_data'

interface Issue {
  id: string
  code: Code
  url: string
  target?: string
  scope: Scope
  method: 'http_get' | 'html_source' | 'http_headers' | 'http_and_html'
  evidence: unknown
}

function healthy(page?: PageReceipt): boolean {
  return !!page && page.status !== null && page.status >= 200 && page.status < 300
}

export function findings(pages: PageReceipt[], scope: Scope): Issue[] {
  const found = new Map<string, Issue>()
  const samples = new Map(pages.map(page => [page.requestedUrl, page]))
  function add(code: Code, url: string, method: Issue['method'], evidence: unknown, target?: string) {
    const id = [code, url, target].filter(Boolean).join(' ')
    if (!found.has(id)) found.set(id, { id, code, url, ...(target !== undefined && { target }), scope, method, evidence })
  }
  for (const page of pages) {
    if (page.outcome === 'redirect_loop') {
      add('redirect_loop', page.requestedUrl, 'http_get', { hops: page.hops, repeatedUrl: page.skipped })
    }
    if (page.outcome === 'missing') {
      add('missing_url', page.requestedUrl, 'http_get', { status: page.status, finalUrl: page.url })
    }
    const parsed = page.evidence
    if (!parsed) continue
    const { canonicals, directives, html } = parsed
    const canonicalMethod = canonicals.every(item => item.source === 'http') ? 'http_headers'
      : canonicals.every(item => item.source === 'html') ? 'html_source' : 'http_and_html'
    if (new Set(canonicals.flatMap(item => item.url ? [item.url] : [])).size > 1) {
      add('conflicting_canonical', page.url, canonicalMethod, canonicals)
    }
    if (canonicals.some(item => !item.url)) add('invalid_canonical', page.url, canonicalMethod, canonicals)

    const excluded = directives.filter(item => item.values.includes('noindex') || item.values.includes('none'))
    if (excluded.length) {
      const method = excluded.every(item => item.source === 'http') ? 'http_headers'
        : excluded.every(item => item.source === 'html') ? 'html_source' : 'http_and_html'
      add('noindex', page.url, method, excluded)
    }
    const structured = html?.structuredData
    if (structured?.some(state => state !== 'valid_shape')) {
      add('invalid_structured_data', page.url, 'html_source', structured)
    }
    for (const link of html?.links ?? []) {
      const destination = link.url ? samples.get(link.url) : undefined
      if (destination?.outcome === 'missing') {
        add('broken_internal_link', page.url, 'http_and_html',
          { observedHref: link.observed, status: destination.status, finalUrl: destination.url }, destination.requestedUrl)
      }
    }
  }
  return [...found.values()]
}

export function compare(prior: Issue[], present: Issue[], pages: PageReceipt[]) {
  const current = new Set(present.map(issue => issue.id))
  const samples = new Map(pages.map(page => [page.requestedUrl, page]))
  function resolved(issue: Issue): boolean {
    const page = samples.get(issue.url)
    if (!page || !healthy(page)) return false
    if (issue.code === 'redirect_loop' || issue.code === 'missing_url') return true
    const evidence = page.evidence
    if (page.url !== issue.url || !evidence) return false
    if (!evidence.html?.complete) return false
    if (issue.code === 'noindex') return !evidence.limited.directives
    if (issue.code === 'conflicting_canonical' || issue.code === 'invalid_canonical') return !evidence.limited.canonicals
    if (issue.code === 'invalid_structured_data') return !evidence.limited.structuredData
    if (!issue.target) return false
    if (evidence.html.links.some(link => link.url === issue.target)) return healthy(samples.get(issue.target))
    return !evidence.limited.links
  }
  return prior.map(issue => ({
    issueId: issue.id, outcome: current.has(issue.id) ? 'open' : resolved(issue) ? 'resolved' : 'unconfirmed',
  }))
}
