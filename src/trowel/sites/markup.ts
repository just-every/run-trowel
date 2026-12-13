const entityNames = new Map([['amp', '&'], ['quot', '"'], ['apos', "'"], ['lt', '<'], ['gt', '>'], ['nbsp', ' ']])

export function entities(text: string): string {
  return text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{1,8});/gi, (original: string, value: string) => {
    if (!value.startsWith('#')) return entityNames.get(value) ?? original
    const hex = value[1]?.toLowerCase() === 'x'
    const code = Number.parseInt(value.slice(hex ? 2 : 1), hex ? 16 : 10)
    return code && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : '\ufffd'
  })
}

interface Tag {
  name: string
  closing: boolean
  selfClosing: boolean
  start: number
  end: number
  attributes: string
  text?: string
}

const rawTags = new Set(['script', 'style', 'title', 'textarea', 'iframe', 'xmp', 'noembed', 'noframes', 'noscript'])

export function scanMarkup(text: string, html: boolean, visit: (tag: Tag) => void): boolean {
  const startTag = /<!--|<!\[CDATA\[|<!|<\?|<\/?[a-z][a-z\d:_-]*(?=[\s/>])/gi
  for (let hit = startTag.exec(text); hit; hit = startTag.exec(text)) {
    const start = hit.index
    const head = hit[0]
    const after = startTag.lastIndex
    const special = head === '<!--' ? '-->' : head === '<![CDATA[' ? ']]>' : head === '<?' ? '?>' : null
    if (special) {
      const end = text.indexOf(special, after)
      if (end < 0) return false
      startTag.lastIndex = end + special.length
      continue
    }
    let quote = ''
    let end = after
    for (; end < text.length; end++) {
      const char = text[end]
      if (quote) {
        if (char === quote) quote = ''
      } else if (char === '>') {
        break
      } else if (char === '"' || char === "'") {
        quote = char
      }
    }
    if (end === text.length) return false
    startTag.lastIndex = end + 1
    if (head === '<!') continue
    const closing = head[1] === '/'
    const spelling = head.slice(closing ? 2 : 1)
    const name = html ? spelling.toLowerCase() : spelling
    const selfClosing = text[end - 1] === '/'
    const tag: Tag = { name, closing, selfClosing, start, end: end + 1, attributes: text.slice(after, end) }
    if (html && !closing && name === 'plaintext') return true
    if (html && !closing && rawTags.has(name)) {
      const close = new RegExp('</' + name + '(?=[\\s/>])', 'gi')
      close.lastIndex = end + 1
      const ending = close.exec(text)
      tag.text = text.slice(end + 1, ending?.index)
      if (!ending) {
        visit(tag)
        return false
      }
      startTag.lastIndex = ending.index
    }
    visit(tag)
  }
  return true
}

export function attrs(text: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const match of text.matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const key = match[1].toLowerCase()
    if (!found.has(key)) found.set(key, entities(match[2] ?? match[3] ?? match[4] ?? ''))
  }
  return found
}
