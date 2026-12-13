import { attrs, entities, scanMarkup } from './markup.ts'
import { type Trail } from './network.ts'
import { publicUrl } from './urls.ts'

export const htmlLimits = { links: 16, canonicals: 8, directives: 12, structuredData: 8, sampleChars: 240 }
const sampleLimit = htmlLimits.sampleChars

export interface Canonical {
  source: 'html' | 'http'
  observed: string
  url: string | null
}

interface Directive {
  source: 'html' | 'http'
  agent: string
  values: string[]
}

export interface Link {
  observed: string
  url: string | null
  nofollow: boolean
}

function clean(text: string): string {
  return entities(text).replace(/\s+/g, ' ').trim().slice(0, sampleLimit)
}

function words(text: string): string[] {
  return text.toLowerCase().trim().split(/\s+/)
}

function directives(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[\s,]+/).filter(word => /^(?:noindex|nofollow|index|follow|none|all)$/.test(word)))]
}

function httpDirectives(text: string, add: (agent: string, values: string[]) => void) {
  let agent = '*'
  for (const item of text.split(',')) {
    const scoped = /^\s*([\w*.-]+):\s*(.*)$/s.exec(item)
    if (scoped) {
      const key = scoped[1].toLowerCase()
      if (/^(?:max-snippet|max-image-preview|max-video-preview|unavailable_after)$/.test(key)) continue
      agent = key
    }
    add(agent, directives(scoped?.[2] ?? item))
  }
}

function jsonLd(text: string): 'valid_shape' | 'invalid_json' | 'invalid_shape' {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return 'invalid_json'
  }
  const object = (entry: unknown): entry is Record<string, unknown> =>
    !!entry && typeof entry === 'object' && !Array.isArray(entry)
  const valid = (entry: unknown): boolean => {
    if (!object(entry)) return false
    const type = entry['@type']
    const graph = entry['@graph']
    const term = (item: unknown) => typeof item === 'string' && !!item.trim()
    return (type === undefined || term(type) || (Array.isArray(type) && type.every(term))) &&
      (graph === undefined || object(graph) || (Array.isArray(graph) && graph.every(object)))
  }
  return (Array.isArray(value) ? value.every(valid) : valid(value)) ? 'valid_shape' : 'invalid_shape'
}

export function inspect(url: URL, reply: NonNullable<Trail['reply']>) {
  const canonicalValues: { source: Canonical['source']; value: string }[] = []
  const robots: Directive[] = []
  const links: { value: string; nofollow: boolean }[] = []
  const structuredData: ReturnType<typeof jsonLd>[] = []
  const headings = [0, 0, 0, 0, 0, 0]
  const limited = {
    canonicals: reply.linkLimited, directives: reply.robotsLimited, links: false, structuredData: false,
  }

  function addCanonical(source: Canonical['source'], value: string) {
    if (canonicalValues.length < htmlLimits.canonicals) canonicalValues.push({ source, value })
    else limited.canonicals = true
  }

  function addDirectives(source: Directive['source'], agent: string, values: string[]) {
    if (!values.length) return
    if (robots.length < htmlLimits.directives) robots.push({ source, agent: agent.slice(0, 40), values })
    else limited.directives = true
  }

  const robotsHeader = reply.robotsLimited ? reply.robots.slice(0, Math.max(0, reply.robots.lastIndexOf(','))) : reply.robots
  httpDirectives(robotsHeader, (agent, values) => addDirectives('http', agent, values))
  for (const item of (reply.linkLimited ? '' : reply.link).matchAll(/<([^<>]*)>\s*([^<>]*)/g)) {
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^;\s,]+))/i.exec(item[2])
    if (rel && words(rel[1] ?? rel[2]).includes('canonical')) addCanonical('http', item[1])
  }

  let title: string | null = null
  let description: string | null = null
  let base: string | null = null
  let scripts = false
  let templateDepth = 0
  const parsed = reply.bodyState === 'read'
  const complete = parsed && scanMarkup(reply.body, true, tag => {
    const { name, closing, attributes } = tag
    if (name === 'template') {
      templateDepth = Math.max(0, templateDepth + (closing ? -1 : 1))
      return
    }
    if (closing || templateDepth) return
    if (/^h[1-6]$/.test(name)) headings[Number(name[1]) - 1]++
    if (name === 'title') title ??= clean(tag.text ?? '')
    if (!['script', 'meta', 'link', 'base', 'a', 'area'].includes(name)) return
    const data = attrs(attributes)
    const href = data.get('href')
    const rel = words(data.get('rel') ?? '')
    if (name === 'base' && href !== undefined) base ??= href.trim()
    if (name === 'meta') {
      const key = data.get('name')?.trim().toLowerCase()
      const value = data.get('content') ?? ''
      if (key === 'description') description ??= value.replace(/\s+/g, ' ').trim().slice(0, sampleLimit)
      if (key && /^(?:robots|googlebot(?:-news)?|bingbot|yandexbot|duckduckbot|trowelaudit)$/.test(key)) {
        addDirectives('html', key === 'robots' ? '*' : key, directives(value))
      }
    }
    if (name === 'link' && rel.includes('canonical')) addCanonical('html', href ?? '')
    if ((name === 'a' || name === 'area') && href?.trim()) {
      if (links.length < htmlLimits.links) links.push({ value: href.trim(), nofollow: rel.includes('nofollow') })
      else limited.links = true
    }
    if (name === 'script') {
      const type = data.get('type')?.trim().toLowerCase().split(';')[0]
      if (type === 'application/ld+json') {
        if (structuredData.length < htmlLimits.structuredData) structuredData.push(jsonLd(tag.text ?? ''))
        else limited.structuredData = true
      } else if (!type || type === 'module' || /(?:java|ecma)script/.test(type)) {
        scripts = true
      }
    }
  }) && templateDepth === 0

  const htmlBase = base ? publicUrl(base, url) ?? undefined : url
  const canonicals: Canonical[] = canonicalValues.map(({ source, value }) => ({
    source, observed: value.slice(0, sampleLimit), url: publicUrl(value.trim(), source === 'http' ? url : htmlBase)?.href ?? null,
  }))
  const observedLinks: Link[] = links.map(({ value, nofollow }) => ({
    observed: value.slice(0, sampleLimit), url: publicUrl(value, htmlBase)?.href ?? null, nofollow,
  }))

  return {
    canonicals, directives: robots, limited,
    html: parsed ? { title, description, headings, links: observedLinks, structuredData, scripts, complete } : null,
  }
}
