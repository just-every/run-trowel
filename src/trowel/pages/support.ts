import { field, Invalid, type Brief, type Copy, type CopySupport, type Input, type Observation, type Revision } from '../model.ts'
import { instant, keys, object } from '../observations/validate.ts'

// These words can frame a topic, but cannot supply one. Search queries,
// campaign notes and the rationale are never evidence for a claim.
const information = 'see view explore discover browse read learn find meet look inside take closer details information ask about inquire'
const prompts = new Set(information.split(' '))
const framing = new Set(('a an the at for on to of ' + information).split(' '))
export const editorial = 'a an the and or in on at for by with of to into from around across through as your you our we my its it this that these those is are do does how what which where when why who ' + information
const connectors = new Set(editorial.split(' '))
const token = /[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*|[^\s]/gu
const words = (text: string) => text.toLowerCase().match(token) ?? []
const contains = (source: string[], phrase: string[]) =>
  source.some((_, i) => phrase.every((word, j) => source[i+j] === word))
const excerpt = (text: string) => '“' + (text.length > 80 ? text.slice(0, 79) + '…' : text) + '”'

export const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
// The recorded question asserts nothing, so any page may ask it back.
export function questions(query: string) {
  const topic = normalized(query).replace(/\?+$/, '').trimEnd()
  return topic ? [topic + '?', 'looking for ' + topic + '?', 'what should i know about ' + topic + '?'] : []
}

export function citedFields({ copy, brief, support }: Revision) {
  const fields = [
    ['heading', 'Heading', copy.heading, 300], ['offer', 'Offer', brief.offer, 2000],
    ['answer', 'Answer', copy.answer, 2000], ['title', 'Title', copy.title, 250],
    ['description', 'Description', copy.description, 2000], ['cta', 'Button', brief.cta, 100],
  ] as const
  return fields.map(([name, label, value, limit]) => ({ name, label, value, limit, quote: support?.citations[name] }))
}

// Conservative English signals, not a semantic classifier. Preserve the
// sentence and the entire following passage together, including exceptions
// or billing conditions in later sentences.
const negative = /n['’]t\b|\b(?:cannot|no|not|never|none|without|except\w*|exclud\w*|unless|unavailable)\b/iu
const signals = [
  negative, /[\p{N}\p{Sc}%+<>=*]/u,
  /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|half|percent|minutes?|hours?|days?|weeks?|months?|years?|fees?|dollars?|usd|eur|gbp)\b/i,
  /\b(?:only|if|when|while|until|after|before|subject|terms|conditions?|require\w*|eligible|qualif\w*|selected|certain|some|limit\w*|maximum|minimum|per|from|may|might|could|can|must|will|typically|depend\w*|availab\w*)\b/i,
  /\b(?:free|trial\w*|complimentary|cost\w*|pric\w*|pay\w*|paid|bill\w*|renew\w*|cancel\w*|refund\w*|discount\w*|save\w*|daily|weekly|monthly|annual\w*|yearly)\b/i,
  /\b(?:always|all|unlimited|forever|lifetime|guarantee\w*|confirm\w*|book\w*|reserv\w*|approv\w*|immediate\w*|instant\w*|best|fastest|first|last|every|each|up\s+to|at\s+least)\b/i,
]
const qualified = (value: string) => signals.some(pattern => pattern.test(value))
const boundary = /(?<=[.!?])\s+/g

/** The company's own button, quoted whole. Its terms stay in the answer, and an action that names one is refused. */
export const ownAction = (cta: string, quote: string) => cta === quote.replace(/[.!]$/, '') && !qualified(cta) &&
  /^(?:buy|order|get|start|try|request|sign up|register|download|join|subscribe|enrol|enroll)\b[^.!?]*$/i.test(cta)

function sentences(assertion: string) {
  const starts = [0, ...Array.from(assertion.matchAll(boundary), match => match.index + match[0].length)]
  const start = starts.find((at, i) => qualified(assertion.slice(at, starts[i+1]))) ?? assertion.length
  function locate(quote: string) {
    return starts.find(at => {
      const end = at + quote.length
      return assertion.startsWith(quote, at) &&
        (end === assertion.length || /[.!?]$/.test(quote) && /^\s/.test(assertion.slice(end)))
    })
  }
  return { start, locate }
}

// For an entirely qualified quote, allow one named subject in informational
// wording only. An occurrence in the query alone is never sufficient.
function namesTopic(quote: string, subject: string[]) {
  return quote.split(boundary).some(line => !negative.test(line) && contains(words(line), subject))
}

function checkTopic(topic: string, query: string, assertion: string) {
  const subject = words(topic)
  if (!/^\p{L}+(?: \p{L}+){0,3}$/u.test(topic) || qualified(topic) || !contains(words(query), subject) ||
      subject.every(w => connectors.has(w)) || !namesTopic(assertion, subject)) {
    throw new Invalid('Use a short, unqualified topic found in both the query and a positive source sentence')
  }
}

function informational(text: string, topic: string, quote: string) {
  const subject = words(topic)
  const parts = words(text)
  const index = parts.findIndex((_, i) => subject.every((word, j) => parts[i+j] === word))
  if (index < 0 || !namesTopic(quote, subject)) return false
  parts.splice(index, subject.length)
  return parts.some(w => prompts.has(w)) && parts.every(w => framing.has(w) || /^[.,?!:—–|]$/.test(w))
}

function checkWords(name: string, text: string, quote: string, open: string, terms: string | null) {
  const cited = words(open)
  const phrases: string[][] = []
  let phrase: string[] = []
  for (const part of words(text)) {
    if (connectors.has(part) || /^[.,!?;:—–|&]$/.test(part)) {
      phrase = []
    } else {
      if (!/^\p{L}/u.test(part)) throw new Invalid('In ' + name + ', ' + excerpt(part) + ' needs its complete source passage. Leave out numbers and symbols or use the whole passage.')
      if (!phrase.length) phrases.push(phrase)
      phrase.push(part)
    }
  }
  if (!phrases.length) throw new Invalid('In ' + name + ', name something from the cited passage.')
  const unsupported = phrases.find(group => !contains(cited, group))
  if (!unsupported) return
  const phraseText = excerpt(unsupported.join(' '))
  throw new Invalid(terms && contains(words(quote), unsupported)
    ? 'In ' + name + ', ' + phraseText + ' belongs to the terms. Use everything from ' + excerpt(terms) + ' to the end of the quotation, or leave it out.' +
      (name === 'cta' ? ' A standard label such as “Send request” or “Learn more” needs no citation (null).' : '')
    : 'In ' + name + ', ' + phraseText + ' is not a phrase in the cited passage. Use its exact words with editorial words between them' +
      (name === 'heading' || name === 'title' ? ', or ask the recorded question itself.' : '.'))
}

export function readSupport(input: Input, read: Observation | null, query: string, brief: Brief, copy: Copy): CopySupport {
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
  const { start, locate } = sentences(assertion)
  const terms = assertion.slice(start) || null
  const asked = questions(query)
  function check(name: keyof CopySupport['citations'], value: string) {
    const quote = field(supplied, name, 2000)
    const index = locate(quote)
    if (index === undefined) throw new Invalid('For ' + name + ', cite complete consecutive sentences from the exact site read.')
    if (name === 'cta' && ownAction(value, quote)) return quote
    const end = index + quote.length
    if (terms && value.endsWith(terms) && end === assertion.length && index <= start) {
      const rest = value.slice(0, -terms.length)
      if (!rest) return quote
      if (!/[.!?]\s+$/.test(rest)) throw new Invalid('In ' + name + ', keep the original terms in separate sentences.')
      value = rest
    } else if (terms && name === 'answer') {
      throw new Invalid('End the answer with the complete terms, from ' + excerpt(terms) + ' to the end of the quotation, and cite them.')
    }
    if ((name === 'heading' || name === 'title') && asked.includes(normalized(value))) return quote
    if (!topic || !informational(value, topic, quote)) {
      checkWords(name, value, quote, assertion.slice(index, Math.max(index, Math.min(start,end))), terms)
    }
    return quote
  }
  // Report every field at once so one correction can settle them all.
  const problems: string[] = []
  function cite(name: keyof CopySupport['citations'], value: string) {
    try { return check(name, value) }
    catch (error) {
      if (!(error instanceof Invalid)) throw error
      problems.push(error.message)
      return ''
    }
  }
  const citations = Object.freeze({
    heading: cite('heading', copy.heading),
    offer: cite('offer', brief.offer),
    answer: cite('answer', copy.answer),
    title: cite('title', copy.title),
    description: cite('description', copy.description),
    cta: supplied.cta === null ? null : cite('cta', brief.cta),
  })
  if (problems.length) throw new Invalid(problems.join(' '))
  return Object.freeze({ siteReadId: read.id, companySite: read.siteRead.companySite, question: read.query,
    ...(topic && { topic }), terms, citations })
}
