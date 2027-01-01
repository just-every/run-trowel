// Match whole quantities. “£12 in 20 minutes” supports “20-minute repair,
// £12”, but neither “£20 in 12 minutes” nor “20 hours”.
const digits = /(?:\p{N}+(?:[.,:/]\p{N}+)*|\.\p{N}+)/u
const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const written = new RegExp(String.raw`\b(?:(?:${tens.join('|')})(?:[ -](?:${small.slice(1,10).join('|')}))?|${small.join('|')})\b`, 'g')
function numeral(text: string) {
  const [first, last] = text.split(/[ -]/)
  const ten = tens.indexOf(first!)
  return String(ten < 0 ? small.indexOf(first!) : (ten + 2) * 10 + (last ? small.indexOf(last) : 0))
}

const currency = /(?:US|CA|AU|NZ|HK|SG)\$|\p{Sc}|GBP|USD|EUR|AUD|CAD|NZD|INR|JPY|CHF/u
const duration = /(?:(?:working|business|calendar)[\s-]+)?(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|yrs?)/
const units = /a\.?m|p\.?m|percent|per cent|pence|p|pounds?|dollars?|euros?|cents?/
const times = /\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun|week)days?|weekends?|noon|midnight|tomorrow|overnight|same[ -]day|next[ -]day|forever)\b/
const other = /\b(?:unlimited|complimentary|no charge|no cost|free of charge)\b|(?<![-\w])free\b/
const prefix = String.raw`(?:(?<![\p{N}\p{L}])[-−])?(?:(?:${currency.source})\s*)?`
const number = String.raw`(?:${digits.source}|${written.source}|\b(?:half|dozen|hundred|thousand|million|billion)\b)(?:\s+(?:hundred|thousand|million|billion)\b)?`
const suffix = String.raw`(?:[\s-]*(?:%|(?:${currency.source}|${duration.source}|${units.source})(?!\p{L})))?`
const rate = String.raw`(?:\s*(?:/|(?:per|each|a)\s+)(?:\p{L}+\s+per\s+)?${duration.source}\b|\s+(?:daily|weekly|monthly|yearly|annually)\b)`
const figure = new RegExp(`(?<quantity>${prefix}${number}${suffix}|${times.source}|${other.source})(?<rate>${rate})?`, 'giu')

function comparable(value: string) {
  return value.toLowerCase().trim().replace(written, numeral)
    .replace(/^gbp/, '£').replace(/^(\d+(?:\.\d+)?)\s*(?:pounds?|gbp)$/, '£$1')
    .replace(/^(?:each |a |per |\/)/, 'per ')
    .replace(/^(?:no charge|no cost|free of charge|complimentary)$/, 'free')
    .replace(/(\p{Sc}\s*\d+)\.00$/u, '$1').replace(/(\p{Sc}\s*\d+\.\d)0$/u, '$1')
    .replace(/minutes?\b|mins?\b/g, 'min').replace(/hours?\b|hrs?\b/g, 'hr')
    .replace(/(second|day|week|month|year)s\b/g, '$1').replace(/([ap])\.m\b/g, '$1m')
    .replace(/(?<=\w)-(?=[a-z])/g, '').replace(/\s+/g, '')
}

const time = new RegExp(duration.source + '$|' + times.source + '|[ap]\\.?m$', 'i')
const price = new RegExp(currency.source + '|' + other.source + '|(?:pence|p|pounds?|dollars?|euros?|cents?)$', 'iu')
const kind = (value: string) => price.test(value) ? 'price' : time.test(value) ? 'time' : 'number'

// Keep a service and its figure together in either order. Only split a list
// at a join between figures, so “For local delivery, allow three days” stays whole.
const separator = /[,;|–—\n]|\s+(?:and|or|but|while|with|&|\/)\s+/i
const commonWord = /^(?:a|an|the|and|or|on|of|for|to|at|in|by|with|from|is|are|it|we|our|you|your|takes?|costs?)$/

function passages(sentence: string) {
  const parts: string[] = []
  let start = 0, end = 0
  for (const match of sentence.matchAll(figure)) {
    const split = end && separator.exec(sentence.slice(end, match.index))
    if (split) {
      parts.push(sentence.slice(start, end + split.index).trim())
      start = end + split.index + split[0].length
    }
    end = match.index + match[0].length
  }
  if (end) parts.push(sentence.slice(start).trim())
  return parts
}

function quantities(value: string) {
  return value.split(/(?<=[.!?;])\s+/).flatMap(passages).flatMap(passage => {
    const tokens = passage.replace(figure, ' ').toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []
    const words = new Set(tokens.filter(word => !commonWord.test(word)))
    return Array.from(passage.matchAll(figure), match => {
      const { quantity, rate } = match.groups!
      return { text: match[0], passage, words, kind: kind(quantity), quantity: comparable(quantity), rate: comparable(rate ?? '') }
    })
  })
}

export function compareFigures(assertion: string) {
  const source = quantities(assertion)
  return (value: string, citation?: string | null) => {
    const cited = citation && citation !== assertion ? quantities(citation) : source
    return quantities(value).map(claim => {
      // A price may stand alone. Any stated billing period must match too.
      const fits = (item: typeof claim) => item.quantity === claim.quantity && (!claim.rate || item.rate === claim.rate)
      const matches = cited.filter(fits)
      // The full source can expose a mix-up even when the citation only
      // mentions one service. It cannot supply a figure missing from it.
      const words = [...claim.words]
      const shared = words.filter(word => matches.some(item => item.words.has(word)))
      const distinct = words.filter(word => !shared.includes(word))
      // Refuse only when a competing price, time or count shares all the
      // same words plus a distinguishing word. Mixed or absent clues are
      // for review, including a paraphrase that names neither service.
      const others = source.filter(item => !fits(item) && item.kind === claim.kind)
      const competing = others.filter(item => shared.every(word => item.words.has(word)))
      const mentions = (item: typeof claim) => distinct.some(word => item.words.has(word))
      const rival = matches.length && competing.find(mentions)
      const unclear = matches.length && (competing.length || others.some(mentions) || (!shared.length && source.some(mentions)))
      return { claim: claim.passage, figure: claim.text, passages: [...new Set(matches.map(item => item.passage))],
        ...(unclear && { checkService: true }), ...(rival && { conflict: rival.passage }) }
    })
  }
}
