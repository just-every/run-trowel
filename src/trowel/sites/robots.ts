import { agent } from './network.ts'
import { urlLimit } from './urls.ts'

interface Rule {
  allow: boolean
  pattern: string
}

interface Group {
  agents: string[]
  rules: Rule[]
  delay: number
}

export interface Robots {
  allows: (url: URL) => boolean
  delay: number
  sitemaps: string[]
  sitemapsLimited: boolean
}

function octets(path: string): string {
  return path.replace(/[^\x21-\x7e]+/gu, encodeURI).replace(/%[0-9a-f]{2}/gi, escape => {
    const character = String.fromCharCode(Number.parseInt(escape.slice(1), 16))
    return /[a-z\d._~-]/i.test(character) ? character : escape.toUpperCase()
  })
}

function matcher(rule: Rule) {
  const end = rule.pattern.endsWith('$')
  const pattern = octets(end ? rule.pattern.slice(0, -1) : rule.pattern)
  const [first, ...pieces] = pattern.split('*')
  const last = end ? pieces.pop() : undefined
  return {
    ...rule,
    weight: pattern.replace(/\*/g, '').replace(/%[0-9A-F]{2}/g, 'x').length,
    matches(path: string): boolean {
      if (!path.startsWith(first)) return false
      if (end && last === undefined) return path === first
      if (last !== undefined && !path.endsWith(last)) return false
      const endAt = path.length - (last?.length ?? 0)
      let cursor = first.length
      for (const piece of pieces) {
        if (!piece) continue
        const index = path.indexOf(piece, cursor)
        if (index < 0) return false
        cursor = index + piece.length
      }
      return cursor <= endAt
    },
  }
}

export function parseRobots(text: string): Robots | null {
  const groups: Group[] = []
  const sitemaps: string[] = []
  let sitemapsLimited = false
  let group: Group = { agents: [], rules: [], delay: 0 }
  let seenRule = false
  let rules = 0
  for (const line of text.split(/\r\n|\n|\r/)) {
    const match = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(line)
    if (!match) continue
    const name = match[1].toLowerCase()
    const value = match[2].trim()
    if (name === 'sitemap' && value) {
      if (sitemaps.length < 24 && value.length <= urlLimit) sitemaps.push(value)
      else sitemapsLimited = true
    }
    if (name === 'user-agent' && value) {
      if (seenRule) {
        groups.push(group)
        group = { agents: [], rules: [], delay: 0 }
        seenRule = false
      }
      if (value === '*' || value.toLowerCase() === agent.toLowerCase()) group.agents.push(value.toLowerCase())
      continue
    }
    if (name === 'allow' || name === 'disallow' || name === 'crawl-delay') seenRule = true
    if (!group.agents.length || !value) continue
    if ((name === 'allow' || name === 'disallow') && value.startsWith('/')) {
      if (++rules > 2048 || value.length > urlLimit) return null
      group.rules.push({ allow: name === 'allow', pattern: value })
    }
    if (name === 'crawl-delay' && /^\d+(?:\.\d+)?$/.test(value)) {
      group.delay = Math.max(group.delay, Math.min(86_400_000, Math.ceil(Number(value) * 1000)))
    }
  }
  groups.push(group)
  const specific = groups.filter(item => item.agents.includes(agent.toLowerCase()))
  const active = specific.length ? specific : groups.filter(item => item.agents.includes('*'))
  const matchers = active.flatMap(item => item.rules.map(matcher))
    .sort((a, b) => b.weight - a.weight || Number(b.allow) - Number(a.allow))
  const delay = active.reduce((max, item) => Math.max(max, item.delay), 0)
  return {
    delay, sitemaps, sitemapsLimited,
    allows: url => {
      const path = octets(url.href.slice(url.origin.length))
      return matchers.find(rule => rule.matches(path))?.allow ?? true
    },
  }
}
