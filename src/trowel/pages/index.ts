import { Invalid, concealed, field } from '../model.ts'
import type { Brief, Copy, CopySupport, Input, Observation, Revision } from '../model.ts'
import { askLimits, askNames, type RequestForm } from '../leads/asks.ts'
import { checkOwnHeading, headingLimit } from '../look/heading.ts'
import type { Look, Picture } from '../look/store.ts'
import { normalized, ownAction, questions, readSupport } from './support.ts'

export { renderPage } from './render.ts'

function record(value: unknown, name: string): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Invalid('Check ' + name)
  }
  return value as Input
}

function plain(input: Input, key: string, limit?: number): string {
  const value = field(input, key, limit)
  if (/<\s*[!/?a-z]/i.test(value)) throw new Invalid('Use plain text for ' + key)
  if (concealed(value)) throw new Invalid('Remove the invisible characters from ' + key)
  return value
}

function https(value: string, name: string): string {
  if (!/^https:\/\/[^/?#]/i.test(value) || /[\s\\<>"\u007f]/.test(value)) {
    throw new Invalid('Use an HTTPS URL for ' + name)
  }
  const url = URL.parse(value)
  if (!url || url.username || url.password) throw new Invalid('Check ' + name)
  return value
}

function captureTime(input: Input): string {
  const value = field(input, 'capturedAt', 40)
  const iso = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:[0-5]\d)$/
  if (!iso.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Invalid('Use an ISO capture time with a timezone')
  }
  const day = value.slice(0, 10)
  if (new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) !== day) {
    throw new Invalid('Check the capture date')
  }
  return value
}

const externalActions = ['learn more', 'view offer', 'visit site', 'get details', 'continue']
const leadActions = ['send request', 'request information', 'contact us', 'get in touch']
const labels = (actions: string[]) => actions.map(action => '“' + action[0]!.toUpperCase() + action.slice(1) + '”').join(', ')

function readBrief(input: Input): Brief {
  const evidence = record(input.fact, 'fact')
  const fact = Object.freeze({
    assertion: plain(evidence, 'assertion', 2000),
    source: https(field(evidence, 'source', 2048), 'fact source'),
    capturedAt: captureTime(evidence),
  })
  const href = field(input, 'href', 2048)
  if (href !== 'lead') https(href, 'CTA destination')
  return Object.freeze({
    audience: plain(input, 'audience'),
    channel: plain(input, 'channel'),
    offer: plain(input, 'offer', 2000),
    fact,
    goal: plain(input, 'goal'),
    cta: plain(input, 'cta', 100),
    href,
  })
}

function checkAction({ href, cta, fact }: Brief, support?: CopySupport) {
  const quoted = !support && cta === fact.assertion.replace(/[.!]$/, '')
  const action = cta.toLowerCase()
  if (support?.citations.cta) {
    const intent = href === 'lead' ? /^(?:ask|inquire) about / : /^(?:view|see|explore|discover|browse|read|learn about) /
    if (!intent.test(action) && !(href !== 'lead' && ownAction(cta, support.citations.cta))) {
      throw new Invalid('Start a cited button with “Ask about” or “Inquire about” for a request form, or a reading action such as “Explore” for a link. A link can also carry the whole action the source offers, such as “Buy the course”. For a standard label set citations.cta to null.')
    }
    return
  }
  if (href === 'lead') {
    if (!leadActions.includes(action) && !(quoted && /^request\b/i.test(cta))) {
      throw new Invalid('Choose a request label: ' + labels(leadActions) + '.')
    }
  } else {
    const quotedAction = quoted && /^(?:start|try|book|schedule|request|sign up|register|download|join)\b/i.test(cta)
    if (!externalActions.includes(action) && !quotedAction) {
      throw new Invalid('Choose a link label: ' + labels(externalActions) + ', or quote the action the source offers' + (support ? ' and cite it whole in citations.cta.' : '.'))
    }
  }
}

export const titleLimit = 250
export const framing = { direct: '', looking: 'Looking for ', about: 'What should I know about ' }

export function questionTitle(query: string, choice: string): string {
  const topic = query.trim().replace(/\?+$/, '').trimEnd()
  if (!topic) throw new Invalid('Enter a search query before the question mark')
  const prefix = choice === 'looking' || choice === 'about' ? framing[choice] : framing.direct
  return plain({ title: prefix + topic + '?' }, 'title', titleLimit)
}

function readCopy(input: Input): Copy {
  const title = plain(input, 'title', titleLimit)
  const heading = plain(input, 'heading', 300)
  const answer = plain(input, 'answer', 2000)
  const description = plain(input, 'description', 2000)
  const indexed = input.indexed
  if (typeof indexed !== 'boolean') throw new Invalid('Choose an indexing intent')
  return Object.freeze({ title, heading, answer, description, indexed })
}

function checkQuotation({ title, heading, answer, description }: Copy, observation: Observation, brief: Brief) {
  const { assertion } = brief.fact
  if (brief.offer !== assertion) throw new Invalid('Use the complete source assertion for the offer or supply support for authored copy')
  const query = normalized(observation.query).replace(/\?+$/, '').trimEnd()
  const asked = questions(observation.query)
  if (!asked.includes(normalized(heading))) {
    throw new Invalid('Use the observation query as a question, or ask “Looking for [query]?”')
  }
  if (answer !== assertion) throw new Invalid('Use the complete source assertion for the answer')
  for (const value of [title, description]) {
    if (value !== assertion && normalized(value) !== query && !asked.includes(normalized(value))) {
      throw new Invalid('Use the observation question or complete source assertion in the page metadata')
    }
  }
}

// What the form asks beside the address stays with the page until somebody changes it.
function readForm(value: unknown, href: string, previous: Revision | null): RequestForm | undefined {
  if (value === undefined) return href === 'lead' ? previous?.form : undefined
  const given = value === null ? {} : record(value, 'form')
  const form = Object.fromEntries(askNames.filter(name => given[name] !== undefined).map(name => {
    const words = plain(given, name, askLimits[name])
    if (/[\r\n]/.test(words)) throw new Invalid('Use one line for form ' + name)
    return [name, words]
  })) as RequestForm
  if (!Object.keys(form).length) return undefined
  if (href !== 'lead') throw new Invalid('Only a request form can ask a question or a telephone number, or say what happens next')
  return Object.freeze(form)
}

// The company's own heading stays with the page until somebody changes it. null brings the question back.
function readOwnHeading(value: unknown, heading: string, previous: Revision | null): string | undefined {
  if (value === undefined) return previous?.ownHeading
  if (value === null) return undefined
  const words = checkOwnHeading(plain({ ownHeading: value }, 'ownHeading', headingLimit))
  return words === heading ? undefined : words
}
/** The heading as visitors read it. */
export const shownHeading = ({ ownHeading, copy }: Pick<Revision, 'ownHeading' | 'copy'>) => ownHeading ?? copy.heading
/** The title as the browser tab and search results show it. */
export const shownTitle = ({ tabTitle, copy }: Pick<Revision, 'tabTitle' | 'copy'>) => tabTitle ?? copy.title

export function makeRevision(
  input: Input, observation: Observation, previous: Revision | null, actor: string, now: string,
  siteRead: Observation | null = null, look?: Look,
): Revision {
  const draft = record(input, 'revision')
  if (!observation.query.trim()) throw new Invalid('Choose an observation with a search query or visitor question')
  const slug = field(draft, 'slug', 80)
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Invalid('Use lowercase letters, numbers and hyphens for the page slug')
  }
  const brief = readBrief(record(draft.brief, 'brief'))
  if (observation.siteRead && (brief.fact.source !== observation.url ||
      brief.fact.assertion !== observation.siteRead.assertion || Date.parse(brief.fact.capturedAt) !== Date.parse(observation.capturedAt))) {
    throw new Invalid('Use the exact page, quotation and capture time from the site read')
  }
  const copy = readCopy(record(draft.copy, 'copy'))
  const support = draft.support === undefined ? undefined : readSupport(
    record(draft.support, 'support'), observation.siteRead ? observation : siteRead, observation.query, brief, copy)
  if (!support && previous?.support) throw new Invalid('Keep the site read and field citations when editing authored copy')
  if (!support) checkQuotation(copy, observation, brief)
  checkAction(brief, support)
  const requestReceiver = draft.requestReceiver === undefined ? undefined :
    https(field(draft, 'requestReceiver', 2048), 'request receiver')
  if (requestReceiver && brief.href !== 'lead') throw new Invalid('Only a request form can offer a receiver')
  const form = readForm(draft.form, brief.href, previous)
  const omitReference = draft.omitGoalReference ?? (brief.href !== 'lead' && previous?.omitGoalReference)
  if (omitReference && brief.href === 'lead') throw new Invalid('Only a link can omit a goal reference')
  const ownHeading = readOwnHeading(draft.ownHeading, copy.heading, previous)
  return Object.freeze({
    id: crypto.randomUUID(),
    slug,
    previous: previous?.id ?? null,
    observation: Object.freeze({ ...observation,
      ...(observation.siteRead && {siteRead:Object.freeze({...observation.siteRead})}) }),
    brief,
    copy,
    ...(requestReceiver && { requestReceiver }),
    ...(form && { form }),
    ...(omitReference === true && { omitGoalReference: true as const }),
    ...(look && { look }),
    // A title that only repeats the question gives way to the company's own heading. Any other title was chosen and stays.
    ...(ownHeading && { ownHeading, ...(normalized(copy.title) === normalized(copy.heading) && { tabTitle: ownHeading }) }),
    ...(support && { support }),
    rationale: plain(draft, 'rationale', 2000),
    createdAt: now,
    actor,
  })
}

/** A picture in one line: what it shows, and the start of its hash, which tells two alike apart. */
export const pictureName = ({ alt, id }: Picture) => (alt ? '“' + alt + '”' : 'Decoration') + ' (' + id.slice(0, 8) + ')'

function editable(revision: Revision) {
  const { slug, observation, brief, copy, rationale } = revision
  return {
    slug,
    'observation.id': observation.id,
    'observation.url': observation.url,
    'brief.audience': brief.audience,
    'brief.channel': brief.channel,
    'brief.offer': brief.offer,
    'brief.fact.assertion': brief.fact.assertion,
    'brief.fact.source': brief.fact.source,
    'brief.fact.capturedAt': brief.fact.capturedAt,
    'brief.goal': brief.goal,
    'brief.cta': brief.cta,
    'brief.href': brief.href,
    requestReceiver: revision.requestReceiver ?? null,
    'form.question': revision.form?.question ?? null,
    'form.telephone': revision.form?.telephone ?? null,
    'form.next': revision.form?.next ?? null,
    omitGoalReference: revision.omitGoalReference ?? null,
    ownHeading: revision.ownHeading ?? null,
    tabTitle: revision.tabTitle ?? null,
    'look.colour': revision.look?.colour ?? null,
    'look.logo': revision.look?.logo ? pictureName(revision.look.logo) + (revision.look.logo.on === 'colour' ? ', on the colour' : '') : null,
    'look.photos': revision.look?.photos.map(pictureName).join('; ') || null,
    'copy.title': copy.title,
    'copy.heading': copy.heading,
    'copy.answer': copy.answer,
    'copy.description': copy.description,
    'copy.indexed': copy.indexed,
    'support.siteReadId': revision.support?.siteReadId ?? null,
    'support.topic': revision.support?.topic ?? null,
    'support.citations.heading': revision.support?.citations.heading ?? null,
    'support.citations.offer': revision.support?.citations.offer ?? null,
    'support.citations.answer': revision.support?.citations.answer ?? null,
    'support.citations.title': revision.support?.citations.title ?? null,
    'support.citations.description': revision.support?.citations.description ?? null,
    'support.citations.cta': revision.support?.citations.cta ?? null,
    rationale,
  }
}

export function diff(previous: Revision | null, next: Revision) {
  const before = previous && editable(previous)
  const after = editable(next)
  const fields = Object.keys(after) as (keyof typeof after)[]
  const changes = fields.flatMap(field => {
    const oldValue = before?.[field] ?? null
    return oldValue === after[field] ? [] : [{ field, before: oldValue, after: after[field] }]
  })
  return {
    previous: previous?.id ?? null,
    next: next.id,
    observation: { ...next.observation },
    evidence: {
      before: previous ? { ...previous.brief.fact } : null,
      after: { ...next.brief.fact },
    },
    changes,
    check: {
      path: '/p/' + next.slug,
      title: shownTitle(next),
      heading: shownHeading(next),
      indexed: next.copy.indexed,
    },
  }
}
