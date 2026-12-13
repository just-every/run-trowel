import { entities, scanMarkup } from './markup.ts'
import { urlLimit } from './urls.ts'

export const sitemapLocationLimit = 64

export function parseSitemap(text: string) {
  const stack: string[] = []
  const locations: string[] = []
  let kind: 'urlset' | 'sitemapindex' | null = null
  let invalid = /<!DOCTYPE\b/i.test(text)
  let limited = false
  let start: number | null = null
  const complete = scanMarkup(text, false, tag => {
    if (invalid) return
    const localName = tag.name.split(':').at(-1)
    if (tag.closing) {
      if (stack.at(-1) !== tag.name) {
        invalid = true
        return
      }
      if (stack.length === 3 && localName === 'loc' && start !== null) {
        const raw = text.slice(start, tag.start).trim()
        const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(raw)
        const value = (cdata?.[1] ?? entities(raw)).trim()
        if (value && locations.length < sitemapLocationLimit && value.length <= urlLimit) locations.push(value)
        else if (value) limited = true
        start = null
      }
      stack.pop()
      return
    }
    if (!stack.length) {
      if (kind || (localName !== 'urlset' && localName !== 'sitemapindex')) {
        invalid = true
        return
      }
      kind = localName
    }
    if (stack.length >= 32 || start !== null) {
      invalid = true
      return
    }
    if (tag.selfClosing) return
    if (stack.length === 2 && localName === 'loc' && tag.name === stack[0].replace(/[^:]+$/, 'loc') &&
        stack[1] === stack[0].replace(/[^:]+$/, kind === 'urlset' ? 'url' : 'sitemap')) {
      start = tag.end
    }
    stack.push(tag.name)
  })
  return complete && !invalid && !stack.length && kind ? { kind, locations, limited } : null
}
