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
const duration = /(?:(?:working|business|calendar)\s+)?(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|yrs?)/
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

function quantities(value: string) {
  return Array.from(value.matchAll(figure), match => ({
    text: match[0], quantity: comparable(match.groups!.quantity!), rate: comparable(match.groups!.rate ?? ''),
  }))
}

// A price can stand on its own. If the copy specifies a billing period,
// that period must belong to this price in this field's evidence too.
export function unsupportedFigure(value: string, quote: string) {
  const supported = new Set<string>()
  for (const {quantity, rate} of quantities(quote)) {
    supported.add(quantity)
    supported.add(quantity + rate)
  }
  return quantities(value).find(({quantity, rate}) => !supported.has(quantity + rate))?.text
}
