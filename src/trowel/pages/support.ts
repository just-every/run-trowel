import { field, Invalid, type Brief, type CopySupport, type Input, type Observation, type Revision } from '../model.ts'
import { instant, keys, object } from '../observations/validate.ts'
import { compareFigures } from './figures.ts'

export const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()

type PageCopy = Pick<Revision, 'brief' | 'copy' | 'support'>

export function citedFields({ copy, brief, support }: PageCopy) {
  const fields = [
    ['heading', 'Heading', copy.heading, 300], ['offer', 'Offer', brief.offer, 2000],
    ['answer', 'Answer', copy.answer, 2000], ['title', 'Title', copy.title, 250],
    ['description', 'Description', copy.description, 2000], ['cta', 'Button', brief.cta, 100],
  ] as const
  return fields.map(([name, label, value, limit]) => ({ name, label, value, limit, quote: support?.citations[name] }))
}

// Keep the existing distinction between a reading label and the company's
// own unqualified action, and the restrictions on an unsourced ownHeading.
const negative = /n['’]t\b|\b(?:cannot|no|not|never|none|without|except\w*|exclud\w*|unless|unavailable)\b/iu
const bound = [
  negative, /[\p{Sc}%+<>=*]/u,
  /\b(?:percent|minutes?|hours?|days?|weeks?|months?|years?|fees?|dollars?|usd|eur|gbp)\b/i,
  /\b(?:free|trial\w*|complimentary|cost\w*|pric\w*|pay\w*|paid|bill\w*|renew\w*|cancel\w*|refund\w*|discount\w*|save\w*|daily|weekly|monthly|annual\w*|yearly)\b/i,
  /\b(?:always|unlimited|forever|lifetime|guarantee\w*|confirm\w*|book\w*|reserv\w*|approv\w*|immediate\w*|instant\w*|best|fastest|up\s+to|at\s+least)\b/i,
]
const restricts = /\b(?:only|if|when|until|subject|terms|conditions?|require\w*|eligible|qualif\w*|selected|certain|some|limit\w*|maximum|minimum|may|might|depend\w*|availab\w*)\b/i
const signals = [
  ...bound, restricts, /\p{N}/u,
  /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|half)\b/i,
  /\b(?:while|after|before|per|from|could|can|must|will|typically|all|first|last|every|each)\b/i,
]
export const claims = [...bound, /\p{N}+/u]
/** The first word that states a number, price, time, offer or promise. */
export const claimIn = (value: string, patterns = claims) => patterns.map(pattern => value.match(pattern)).filter(match => match !== null)
  .sort((a, b) => a.index! - b.index!)[0]?.[0]
const qualified = (value: string) => signals.some(pattern => pattern.test(value))
const boundary = /(?<=[.!?])\s+/g
/** A link may quote the company's own action whole. */
export const ownAction = (cta: string, quote: string) => cta === quote.replace(/[.!]$/, '') && !qualified(cta) &&
  /^(?:buy|order|get|start|try|request|sign up|register|download|join|subscribe|enrol|enroll)\b[^.!?]*$/i.test(cta)

// A topic is optional shared metadata on older proposals. It never
// determines what the author can say in a field.
function checkTopic(topic: string, query: string, assertion: string) {
  const words = (text: string) => normalized(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  const subject = words(topic)
  const shared = (text: string) => {
    const source = words(text)
    return source.some((_, i) => subject.every((word, j) => source[i+j] === word))
  }
  if (!subject.length || !shared(query) || !assertion.split(boundary).some(shared)) {
    const source = new Set(words(assertion))
    const common = [...new Set(words(query))].filter(word => source.has(word) && !/^(?:a|an|the|in|on|for|and|of|to|with)$/.test(word))
    throw new Invalid('Topic “' + topic + '” does not fit. Use a subject shared by the query and quotation or omit topic.' +
      (common.length ? ' Words in both: ' + common.slice(0, 12).map(word => '“' + word + '”').join(', ') + '.' : ''))
  }
}

export function readSupport(input: Input, read: Observation | null, query: string, brief: Brief): CopySupport {
  keys(input, ['siteReadId', 'citations', 'topic'])
  const { assertion, source, capturedAt } = brief.fact
  if (!read?.siteRead || read.id !== input.siteReadId || read.url !== source ||
      read.siteRead.assertion !== assertion || instant(read.capturedAt) !== instant(capturedAt)) {
    throw new Invalid('Use a recorded site read and its exact page, complete quotation and capture time')
  }
  const supplied = object(input.citations, 'support citations')
  keys(supplied, ['heading','offer','answer','title','description','cta'])
  const topic = input.topic === undefined ? undefined : field(input, 'topic', 80)
  if (topic) checkTopic(topic, query, assertion)
  const starts = [0, ...Array.from(assertion.matchAll(boundary), match => match.index + match[0].length)]
  const problems: string[] = []
  function cite(name: keyof CopySupport['citations']) {
    const quote = field(supplied, name, 2000)
    const exact = starts.some(at => {
      const end = at + quote.length
      return assertion.startsWith(quote, at) &&
        (end === assertion.length || /[.!?]$/.test(quote) && /^\s/.test(assertion.slice(end)))
    })
    if (!exact) problems.push('For ' + name + ', cite complete consecutive sentences from the exact site read.')
    return quote
  }
  const citations = Object.freeze({
    heading: cite('heading'), offer: cite('offer'), answer: cite('answer'), title: cite('title'),
    description: cite('description'), cta: supplied.cta === null ? null : cite('cta'),
  })
  if (problems.length) throw new Invalid(problems.join(' '))
  // Keep the existing source annotation for saved revisions and archive readers.
  const start = starts.find((at, i) => qualified(assertion.slice(at, starts[i+1])))
  const terms = start === undefined ? null : assertion.slice(start)
  return Object.freeze({ siteReadId: read.id, companySite: read.siteRead.companySite, question: read.query,
    ...(topic && { topic }), terms, citations })
}

export function compareFields(page: PageCopy) {
  const compare = compareFigures(page.brief.fact.assertion)
  return citedFields(page).map(({ name, label, value, quote }) =>
    ({ name, label, value, ...(quote !== undefined && { quote }), figures: compare(value, quote) }))
}

export function checkFigures(page: PageCopy) {
  const problems: string[] = []
  for (const { name, quote, figures } of compareFields(page)) {
    const unsupported = figures.find(item => !item.passages.length)
    if (unsupported) problems.push('In ' + name + ', “' + unsupported.figure + '” is missing from ' +
      (quote ? 'this field’s citation.' : 'the source quotation.'))
    const mismatch = figures.find(item => item.conflict)
    if (mismatch) problems.push('In ' + name + ', “' + mismatch.figure + '” appears to describe another service. ' +
      'Compare “' + mismatch.claim + '” with “' + mismatch.conflict + '” and “' + mismatch.passages[0] + '”')
  }
  if (problems.length) throw new Invalid(problems.join(' '))
}
