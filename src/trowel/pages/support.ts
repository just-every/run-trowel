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
// A price, a time, an offer or a promise is never quoted without what follows it.
const bound = [
  negative, /[\p{Sc}%+<>=*]/u,
  /\b(?:percent|minutes?|hours?|days?|weeks?|months?|years?|fees?|dollars?|usd|eur|gbp)\b/i,
  /\b(?:free|trial\w*|complimentary|cost\w*|pric\w*|pay\w*|paid|bill\w*|renew\w*|cancel\w*|refund\w*|discount\w*|save\w*|daily|weekly|monthly|annual\w*|yearly)\b/i,
  /\b(?:always|unlimited|forever|lifetime|guarantee\w*|confirm\w*|book\w*|reserv\w*|approv\w*|immediate\w*|instant\w*|best|fastest|up\s+to|at\s+least)\b/i,
]
// "No experience is needed." invites everybody. It names no price, time or promise and takes nothing back.
const welcomes = /^no (?:\p{L}+ ){0,2}experience (?:is )?(?:needed|required|necessary)[.!]?$/iu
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
/** The first word that makes a term of the sentence the terms start with. */
const startsTerms = (terms: string) => signals.map(pattern => terms.split(boundary)[0]!.match(pattern)).filter(match => match !== null)
  .sort((a, b) => a.index! - b.index!)[0]?.[0] ?? terms

// Word for word, a whole sentence says no more here than on the company's own page, and the answer still ends
// with the complete terms. The sentence after it must not take anything back, as in "Every plan has support. Except Solo."
function standsAlone(value: string, after: string) {
  const next = after.trimStart().split(boundary)[0]!
  return !bound.some(pattern => pattern.test(value) && !(pattern === negative && welcomes.test(value))) &&
    (welcomes.test(next) || !negative.test(next) && !restricts.test(next) && !/\b(?:but|however)\b/i.test(next))
}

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
  const alone = starts.map((at, i) => assertion.slice(at, starts[i+1]).trim())
    .filter((line, i) => line.length <= 250 && words(line).length > 3 && standsAlone(line, assertion.slice(starts[i]! + line.length)))
  return { start, locate, alone }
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
    const shared = [...new Set(words(query))].filter(word => /^\p{L}/u.test(word) && !connectors.has(word) && !qualified(word) && namesTopic(assertion, [word]))
    throw new Invalid('Topic ' + excerpt(topic) + ' does not fit. Use one to four words that stand together, in this order, in both the search and one sentence of the quotation without a negation. ' +
      (shared.length ? 'Words in both: ' + shared.slice(0, 12).map(excerpt).join(', ') + '.' : 'They share no such word, so leave topic out.'))
  }
}

function informational(text: string[], topic: string, quote: string) {
  const subject = words(topic)
  const parts = [...text]
  const index = parts.findIndex((_, i) => subject.every((word, j) => parts[i+j] === word))
  if (index < 0 || !namesTopic(quote, subject)) return false
  parts.splice(index, subject.length)
  return parts.some(w => prompts.has(w)) && parts.every(w => framing.has(w) || /^[.,?!:—–|]$/.test(w))
}

// The company's name as its own web address spells it asserts nothing, wherever it stands.
// Marlow Street Pianos is marlowstreetpianos.example.org. The last part of a host is never a name.
function withoutName(parts: string[], companySite: string) {
  const names = new URL(companySite).hostname.split('.').slice(0, -1)
    .map(label => label.replaceAll('-', '')).filter(label => label.length > 2 && label !== 'www')
  const kept: string[] = []
  for (let i = 0; i < parts.length;) {
    let joined = '', length = 0
    for (let j = i; j < parts.length && joined.length < 63 && !length; j++) {
      joined += parts[j]!.replace(/[^\p{L}\p{N}]/gu, '')
      if (names.includes(joined)) length = j - i + 1
    }
    if (length && !qualified(parts.slice(i, i + length).join(' '))) { kept.push('|'); i += length } else kept.push(parts[i++]!)
  }
  return kept
}

function phrasesOf(parts: string[]) {
  const phrases: string[][] = []
  let phrase: string[] = []
  for (const part of parts) {
    if (connectors.has(part) || /^[.,!?;:—–|&]$/.test(part)) {
      phrase = []
    } else {
      if (!phrase.length) phrases.push(phrase)
      phrase.push(part)
    }
  }
  return phrases
}
const symbol = (part: string) => !/^\p{L}/u.test(part)

function checkWords(name: string, value: string[], unnamed: string[], quote: string, open: string, terms: string | null, asked: string) {
  const cited = words(open)
  // Words the passage has, the company's name among them, need nothing set aside.
  const written = phrasesOf(value)
  if (written.length && written.every(group => !group.some(symbol) && contains(cited, group))) return
  const phrases = phrasesOf(unnamed)
  const bare = phrases.flat().find(symbol)
  if (bare) throw new Invalid('In ' + name + ', ' + excerpt(bare) + ' needs its complete source passage. Leave out numbers and symbols or use the whole passage.')
  if (!phrases.length) throw new Invalid('In ' + name + ', name something from the cited passage.')
  const unsupported = phrases.find(group => !contains(cited, group))
  if (!unsupported) return
  const phraseText = excerpt(unsupported.join(' '))
  throw new Invalid(terms && contains(words(quote), unsupported)
    ? 'In ' + name + ', ' + phraseText + ' belongs to the terms, which start with the sentence that says ' + excerpt(startsTerms(terms)) +
      '. Use everything from ' + excerpt(terms) + ' to the end of the quotation, or leave it out.' +
      (name === 'cta' ? ' A standard label such as “Send request” or “Learn more” needs no citation (null).'
        : '')
    : 'In ' + name + ', ' + phraseText + ' is not a phrase in the cited passage. Use its exact words with editorial words between them' +
      (name === 'heading' || name === 'title' ? ', or ask the recorded search with a question mark: ' + excerpt(asked) + '.' : '.'))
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
  const { start, locate, alone } = sentences(assertion)
  const terms = assertion.slice(start) || null
  // The site read's own question is as recorded as the search is, and asserts as little.
  const asked = [...questions(query), ...questions(read.query)]
  const named = (value: string) => withoutName(words(value), read.siteRead!.companySite)
  // "How long does a repair take? | Fernside" is still the question.
  const asks = (value: string) => asked.includes(normalized(value)) || value.split(/\s[|–—-]\s/).length === 2 &&
    value.split(/\s[|–—-]\s/).some((part, i, parts) => asked.includes(normalized(part)) && named(parts[1 - i]!).join('') === '|')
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
      throw new Invalid('End the answer with the complete terms, from ' + excerpt(terms) + ' to the end of the quotation, and cite them. They start there because that sentence says ' + excerpt(startsTerms(terms)) + '.')
    }
    if ((name === 'heading' || name === 'title') && asks(value)) return quote
    const at = name === 'answer' || name === 'cta' ? undefined : locate(value)
    if (at !== undefined && quote.includes(value) && standsAlone(value, assertion.slice(at + value.length))) return quote
    if (!topic || !informational(words(value), topic, quote) && !informational(named(value), topic, quote)) {
      checkWords(name, words(value), named(value), quote, assertion.slice(index, Math.max(index, Math.min(start,end))), terms, query.trim().replace(/\?+$/, '') + '?')
    }
    return quote
  }
  // Report every field at once so one correction can settle them all.
  const problems: string[] = []
  let wording = false
  function cite(name: keyof CopySupport['citations'], value: string) {
    try { return check(name, value) }
    catch (error) {
      if (!(error instanceof Invalid)) throw error
      problems.push(error.message)
      wording ||= name !== 'answer' && name !== 'cta'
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
  if (wording) problems.push(alone.length
    ? 'Heading, offer, title and description take a whole sentence word for word, cited in that field: ' + alone.slice(0, 3).map(line => '“' + line + '”').join(' or ')
    : 'No single sentence of this quotation fits those fields alone, because each names a price, time, offer, promise or exception, is followed by a condition, or is too short or too long.')
  if (problems.length) throw new Invalid(problems.join(' '))
  return Object.freeze({ siteReadId: read.id, companySite: read.siteRead.companySite, question: read.query,
    ...(topic && { topic }), terms, citations })
}
