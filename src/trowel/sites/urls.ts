import { Invalid } from '../model.ts'

export const urlLimit = 1000

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const tld = /^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/
const privateSuffix = /^(?:alt|arpa|corp|example|home|internal|intranet|invalid|lan|local|localdomain|localhost|onion|test)$/

export function publicUrl(value: string, base?: URL): URL | null {
  if (!value || value.length > urlLimit || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return null
  const authority = /^(?:https:)?\/\/([^/?#]+)/i.exec(value)?.[1]
  const absolute = /^https:\/\//i.test(value)
  if ((!base && !absolute) || (/^[a-z][a-z\d+.-]*:/i.test(value) && !absolute)) return null
  if ((absolute || value.startsWith('//')) && (!authority || /[@%]/.test(authority))) return null

  let url: URL
  try {
    url = new URL(value, base)
  } catch {
    return null
  }

  const labels = url.hostname.split('.')
  const suffix = labels[labels.length - 1]
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      url.hostname.length > 253 || labels.length < 2 || !labels.every(part => label.test(part)) ||
      !tld.test(suffix) || privateSuffix.test(suffix)) return null

  // Reject ambiguous separators, path parameters and escapes that can become separators after decoding.
  if (/\/\/|;|%(?:25|2f|5c)/i.test(url.pathname)) return null
  if (url.pathname.includes('%')) {
    let decoded: string
    try {
      decoded = decodeURIComponent(url.pathname).normalize('NFKC')
    } catch {
      return null
    }
    if (/[\\;?#\u0000-\u001f\u007f]/.test(decoded) || /\/\.{1,2}[. ]*(?:\/|$)/.test(decoded) ||
        decoded.split('/').length !== url.pathname.split('/').length) return null
  }
  url.hash = ''
  return url.href.length <= urlLimit ? url : null
}

export function requireUrl(value: string): URL {
  const url = publicUrl(value)
  if (!url) throw new Invalid('Use a public HTTPS URL on the default port')
  return url
}

export interface Scope {
  origin: string
  scope: string
}

export function inScope(site: Scope, url: URL): boolean {
  return url.origin === site.origin &&
    (site.scope === '/' || url.pathname === site.scope || url.pathname.startsWith(site.scope + '/'))
}

export function crawlable(site: Scope, url: URL): boolean {
  return inScope(site, url) && !url.pathname.startsWith('/.well-known/trowel-verification/')
}
