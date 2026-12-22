import { httpsUrl } from './input.ts'

export interface Reference {
  kind: 'https' | 'relative' | 'embedded' | 'unavailable'
  url: string | null
  path: string | null
}

interface Form {
  destination: Reference | null
  method: string
  fields: { name: string; type: string; required: boolean }[]
}

export interface Inventory {
  metadata: { title: string; description: string; robots: string; canonical: Reference | null; base: Reference | null }
  copy: { tag: string; text: string }[]
  assets: { kind: string; reference: Reference; alt: string }[]
  links: { label: string; destination: Reference }[]
  forms: Form[]
  scripts: { source: Reference | null; type: string }[]
  embeds: Reference[]
  responsiveSources: boolean
  truncated: boolean
}

const entities = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"], ['nbsp', ' '],
  ['copy', '©'], ['reg', '®'], ['ndash', '–'], ['mdash', '—'], ['rsquo', '’'], ['ldquo', '“'], ['rdquo', '”'],
])

function decode(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (original: string, code: string) => {
    if (!code.startsWith('#')) return entities.get(code.toLowerCase()) ?? original
    const hex = code[1]?.toLowerCase() === 'x'
    const number = parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10)
    if (number < 32 || number > 0x10ffff || (number >= 0xd800 && number <= 0xdfff)) return '�'
    return String.fromCodePoint(number)
  })
}

function clean(value: string, limit: number): string {
  return value.replace(/\s+/gu, ' ').trim().slice(0, limit)
}

function ref(raw: string, base: string): Reference {
  const value = raw.trim()
  if (/^data:/i.test(value)) return { kind: 'embedded', url: null, path: null }
  const url = value && httpsUrl(value, base)
  if (!url) return { kind: 'unavailable', url: null, path: null }
  const relative = !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value)
  return {
    kind: relative ? 'relative' : 'https',
    url: url.href,
    path: relative ? httpsUrl(value, new URL('/', base).href)?.pathname ?? null : null,
  }
}

const textBlocks = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'blockquote', 'button'])
const groupBlocks = new Set(['div', 'section', 'article', 'main', 'header', 'footer', 'address', 'td', 'br', 'hr'])
const skipped = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'svg', 'math', 'textarea', 'select'])

// Extract inert records from HTML. No source tag or attribute is emitted as markup.
export function inspect(html: string, base: string): Inventory {
  const inventory: Inventory = {
    metadata: { title: '', description: '', robots: '', canonical: null, base: null },
    copy: [], assets: [], links: [], forms: [], scripts: [], embeds: [],
    responsiveSources: false, truncated: false,
  }
  let head = false
  let tag = 'p'
  let run = ''
  let form: Form | undefined
  let link: { label: string; destination: Reference } | undefined
  let copySize = 0
  function add<T>(target: T[], value: T): void {
    if (target.length < 120) target.push(value)
    else inventory.truncated = true
  }
  function append(value: string): void {
    if (head && tag !== 'title') return
    const text = decode(value)
    if (run.length + text.length > 3000) inventory.truncated = true
    run = (run + text).slice(0, 3000)
    if (link) link.label = (link.label + text).slice(0, 300)
  }
  function flush(): void {
    const text = clean(run, 3000)
    run = ''
    if (tag === 'title') inventory.metadata.title ||= text
    else if (text && copySize + text.length <= 24_000) {
      copySize += text.length
      add(inventory.copy, { tag, text })
    } else if (text) inventory.truncated = true
  }
  function finishLink(): void {
    if (link) add(inventory.links, { ...link, label: clean(link.label, 300) })
    link = undefined
  }
  function cssAssets(css: string): void {
    for (const match of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^()'"\s]+))\s*\)/gi)) {
      add(inventory.assets, { kind: 'css', reference: ref(match[1] ?? match[2] ?? match[3], base), alt: '' })
    }
  }

  // Scan quoted attributes together with their tags. Raw element bodies are skipped below.
  // Unclosed markup ends the scan, so a broken or hostile capture is never read again from each of its characters.
  const tokens = /<!--[\s\S]*?(?:-->|$)|<![^>]*(?:>|$)|<(\/?)([a-z][a-z0-9:-]*)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'<>])*)>|[^<]+|</gi
  for (let match = tokens.exec(html); match; match = tokens.exec(html)) {
    const name = match[2]?.toLowerCase()
    if (!name) {
      if (!match[0].startsWith('<!')) append(match[0])
      continue
    }
    const closing = match[1] === '/'
    if (name === 'head' || name === 'body') {
      flush()
      tag = 'p'
      head = name === 'head' && !closing
    }
    if (name === 'title' || textBlocks.has(name) || groupBlocks.has(name)) {
      flush()
      tag = !closing && (name === 'title' || textBlocks.has(name)) ? name : 'p'
    }
    if (name === 'a') finishLink()
    if (name === 'form') form = undefined
    if (closing) continue

    const attrs = new Map<string, string>()
    for (const item of match[3].matchAll(/([^\s=/<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g)) {
      const key = item[1].toLowerCase()
      if (!attrs.has(key)) attrs.set(key, decode(item[2] ?? item[3] ?? item[4] ?? ''))
    }
    const src = attrs.get('src') ?? attrs.get('data-src')
    const href = attrs.get('href')
    if (attrs.has('srcset') || attrs.has('data-srcset')) inventory.responsiveSources = true
    if (attrs.has('style')) cssAssets(attrs.get('style') ?? '')
    if (name === 'link' && href) {
      const rel = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/)
      if (rel.includes('canonical')) inventory.metadata.canonical = ref(href, base)
      if (rel.includes('stylesheet') || rel.includes('icon') || rel.includes('preload')) {
        add(inventory.assets, { kind: rel.join(' ').slice(0, 80), reference: ref(href, base), alt: '' })
      }
    }
    if (name === 'meta') {
      const meta = attrs.get('name')?.toLowerCase()
      if (meta === 'description' || meta === 'robots') inventory.metadata[meta] = clean(attrs.get('content') ?? '', 1000)
    }
    if (name === 'base' && href && !inventory.metadata.base) inventory.metadata.base = ref(href, base)
    if (name === 'a' && href) link = { label: '', destination: ref(href, base) }
    if (name === 'img' || name === 'video' || name === 'audio' || name === 'source') {
      if (src) add(inventory.assets, { kind: name, reference: ref(src, base), alt: clean(attrs.get('alt') ?? '', 500) })
    }
    if (name === 'script') {
      add(inventory.scripts, { source: src ? ref(src, base) : null, type: clean(attrs.get('type') ?? '', 100) })
    }
    if (name === 'iframe' || name === 'object') {
      const target = attrs.get('src') ?? attrs.get('data')
      if (target) add(inventory.embeds, ref(target, base))
    }
    if (name === 'form') {
      const action = attrs.get('action')
      form = { destination: action ? ref(action, base) : null, method: clean(attrs.get('method') ?? 'get', 24).toLowerCase(), fields: [] }
      add(inventory.forms, form)
    }
    if (form && (name === 'input' || name === 'select' || name === 'textarea' || name === 'button')) {
      add(form.fields, {
        name: clean(attrs.get('name') ?? '', 120),
        type: clean(attrs.get('type') ?? (name === 'input' ? 'text' : name), 40).toLowerCase(),
        required: attrs.has('required'),
      })
    }
    if (skipped.has(name)) {
      const end = new RegExp('</' + name + '\\s*>', 'gi')
      end.lastIndex = tokens.lastIndex
      const close = end.exec(html)
      if (name === 'style') cssAssets(html.slice(tokens.lastIndex, close?.index ?? html.length))
      tokens.lastIndex = close ? end.lastIndex : html.length
    }
  }
  flush()
  finishLink()
  return inventory
}
