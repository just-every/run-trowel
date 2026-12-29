import { validateSchema } from '../../modules/agent-door/json-schema.ts'
import { ToolRefusal, type JsonSchema, type JsonSchemaObject } from '../../modules/agent-door/index.ts'
import type { Brief, Copy, Fact, Input, Observation } from '../model.ts'
import { bases, criterion, decisions, definition, coverage, findings, supportsDecision } from '../leads/qualification.ts'
import { ways } from '../leads/elsewhere.ts'
import { cohortCoverage, splitCoverage, interpretation } from '../experiments/qualification.ts'
import { inquiryCoverage } from '../outcomes/receipts.ts'
import { campaignLimit } from '../outcomes/campaigns.ts'
import { relayReasons, relayStates } from '../outcomes/business-relay.ts'
import { goalNote, goalReceivers } from '../outcomes/reported-goals.ts'
import { requestKey } from '../leads/form.ts'
import { STOP_CALLS } from '../leads/stops/company-stops.ts'
import { relayLimits } from '../leads/stops/relay.ts'
import { askLimits } from '../leads/asks.ts'
import { askedStates } from '../leads/reply/asked.ts'
import { fromRelay, own } from '../leads/stops/store.ts'
import { editorial } from '../pages/support.ts'
import { subjects } from '../observations/ranked.ts'
import { reportRowLimit } from '../observations/store.ts'
import { headingLimit } from '../look/heading.ts'
import { pictureLimit, pictureRules } from '../look/picture.ts'
import { altLimit, libraryLimit, photosOnPage } from '../look/store.ts'

const text = (maxLength: number) => ({
  type: 'string', maxLength, pattern: '^(?=[\\s\\S]*\\S)[^\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]*$',
})
const token = { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$' }
const nullableToken = { anyOf: [token, { type: 'null' }] }
const datetime = { type: 'string', format: 'date-time', maxLength: 40 }
const date = { anyOf: [datetime, { type: 'string', format: 'date', maxLength: 10 }] }
const calendar = { type: 'string', format: 'date', maxLength: 10 }
const position = { type: ['number', 'null'], minimum: 1, description: 'Average search position as reported.' }
const count = { type: ['integer', 'null'], minimum: 0, maximum: Number.MAX_SAFE_INTEGER }

function closed(properties: Record<string, JsonSchema>, optional: string[] = []): JsonSchemaObject {
  return { type: 'object', properties, required: Object.keys(properties).filter(key => !optional.includes(key)), additionalProperties: false }
}

const observationFilters = {
  id: text(64), query: text(500), url: text(2048), source: text(2048),
  limit: { type: 'integer', minimum: 1, maximum: 100 }, after: text(80),
  view: { enum: ['evidence', 'pages', 'runs', 'ranked'] },
  by: { enum: [...subjects], description: 'For view ranked. Default query.' },
  start: { type: 'string', format: 'date', description: 'View ranked needs start and end and has no default: it lists reports that lie wholly inside both.' },
  end: { type: 'string', format: 'date' },
  site: text(160), provider: text(160), kind: text(160),
  property: text(2048), method: text(160), country: text(3), device: text(160),
  watch: text(160), panel: text(160),
}
const results = closed({
  releaseId: token, previousReleaseId: token, days: { type: 'integer', minimum: 1, maximum: 365 },
}, ['previousReleaseId', 'days'])
const observation = closed({
  query: text(500), url: text(2048), source: text(2048), capturedAt: datetime,
  start: date, end: date, impressions: count, clicks: count, position, coverage: text(500),
} satisfies Record<keyof Omit<Observation, 'id' | 'siteRead'>, JsonSchema>, ['position'])
const report = closed({
  source: text(2048), capturedAt: datetime, coverage: text(500),
  start: { ...calendar, description: 'First day of the report. A row can carry its own.' }, end: calendar,
  rows: { type: 'array', minItems: 1, maxItems: reportRowLimit, items: closed({
    query: { ...text(500), description: 'Leave out when the report gives none, as in a pages table.' },
    url: { ...text(2048), description: 'Leave out when the report gives none, as in a queries table. Never guess it.' },
    impressions: count, clicks: count, position, start: calendar, end: calendar,
  }, ['query', 'url', 'position', 'start', 'end']) },
})
const fact = closed({
  assertion: text(2000), source: text(2048), capturedAt: datetime,
} satisfies Record<keyof Fact, JsonSchema>)
const brief = closed({
  audience: text(500), channel: text(500), offer: text(2000), fact,
  goal: { ...text(500), description: 'The visitor-safe action to count, such as Repair request.' },
  cta: { ...text(100), description: 'With href lead: Send request, Request information, Contact us or Get in touch, or a cited Ask about … label. With a link: Learn more, View offer, Visit site, Get details or Continue, or a cited reading action such as Explore ….' },
  href: { ...text(2048), description: '"lead" for the built-in inquiry form on the page, or one HTTPS destination.' },
} satisfies Record<keyof Brief, JsonSchema>)
const copy = closed({
  title: { ...text(250), description: 'Browser tab and search result only. The observation query or the site read question, with a question mark, or authored words with support.' },
  heading: { ...text(300), description: 'First on the page. The observation query or the site read question, with a question mark, or authored words with support.' },
  answer: { ...text(2000), description: 'On the page under brief.offer. The page shows heading, offer and answer, so do not repeat the answer in the offer.' },
  description: { ...text(2000), description: 'Search results only. Never shown on the page.' },
  indexed: { type: 'boolean', description: 'true lets search engines index the page. false adds noindex.' },
} satisfies Record<keyof Copy, JsonSchema>)
const support = {
  ...closed({
    siteReadId: token,
    topic: { type:'string', maxLength:80, description:'Optional informational subject of one to four words that stand together in both the query and one cited sentence. Use this to introduce a qualified quotation without asserting its terms separately.' },
    citations: closed({
      heading: text(2000), offer: text(2000), answer: text(2000), title: text(2000), description: text(2000),
      cta: { anyOf: [text(2000), { type: 'null' }] },
    }),
  }, ['topic']),
  description: 'For authored copy, cite complete consecutive sentences of the site read for each field. The heading and title may ask the observation query or the site read question, with a question mark. Elsewhere use exact content phrases in your own order. The company name as its web address spells it fits anywhere. End the answer with the entire passage from the first qualified sentence (including numbers, prices, trials, conditions or negation) unchanged. Use these terms only as a whole. Outside the answer a whole sentence of them also fits word for word when it names no price, time, offer, promise or exception and the next sentence adds no condition. For a generic action like Learn more or Send request set citations.cta to null. A link can carry the whole action the source offers, such as Buy the course: cite it. Editorial words: ' + editorial,
}

const paging = { after: text(200), limit: { type:'integer', minimum:1, maximum:100 } }
const list = closed(paging, Object.keys(paging))

const releaseKey = { type:'string', pattern:requestKey.source }
const inquiries = { type:'integer', minimum:0 }
// Describe the local inquiry count without changing the search report contract.
const countingRule = {
  since: { type: ['string', 'null'], description: 'The first UTC day with only visits and clicks counted with machines left out.' },
  earlier: { ...closed({ visits: inquiries, clicks: inquiries, leads: inquiries }), description: 'The part of the counts from before since. It can include machines.' },
} satisfies Record<string, JsonSchema>
const actions = { visits: inquiries, clicks: inquiries, leads: inquiries } satisfies Record<string, JsonSchema>
const label = { type: ['string', 'null'] } satisfies JsonSchema
const campaign = { utm_source: label, utm_medium: label, utm_campaign: label, utm_content: label, ...actions }
export const campaignOutput: JsonSchemaObject = {
  type: 'object',
  properties: {
    source: { const: 'trowel-receipts' },
    coverage: { const: 'recorded-receipts-only' },
    inquiryCoverage: { const: inquiryCoverage },
    inquiryRelay: closed({ state: { enum: [...relayStates] }, reason: { enum: [...relayReasons, null] },
      reported: inquiries, waiting: inquiries, refused: inquiries, localOnly: inquiries }),
    counting: closed({ ...countingRule, previous: { anyOf: [{ type: 'null' }, closed(countingRule)] }, note: { type: 'string' } }),
    current: closed({
      releaseId: token, revisionId: token, url: { type:'string' },
      publishedAt: { type:'string' }, verifiedAt: { type:['string','null'] },
      goal: { ...text(500), description: 'Goal declared on this release’s revision, when recorded.' },
      counts: closed({ visits: inquiries, clicks: inquiries, leads: inquiries,
        goals: { type: ['integer', 'null'], minimum: 0, description: 'Null means not reported, never zero.' } }),
    }, ['goal']),
    goalReceiver: { enum: [...goalReceivers] }, goalNote: { const: goalNote },
    campaigns: closed({
      named: { type: 'array', items: closed(campaign) },
      others: closed(actions),
      othersWithLeads: closed({
        items: { type: 'array', maxItems: campaignLimit, items: closed({ ...campaign, leads: { ...inquiries, minimum: 1 } }),
          description: 'A subset already counted in others, most measured requests first.' },
        more: { type: 'boolean', description: 'More label combinations in others have measured requests.' },
      }),
      unlabelled: closed(actions), unrecorded: closed(actions), note: { type: 'string' },
    }),
  },
  required: ['source', 'coverage', 'inquiryCoverage', 'inquiryRelay', 'counting', 'current', 'goalReceiver', 'goalNote', 'campaigns'],
}
export const qualificationOutput = closed({
  criterion:{const:criterion}, definition:{const:definition}, coverage:{const:coverage},
  releases:{type:'array', minItems:1, maxItems:2, items:closed({
    id:releaseKey, releaseId:releaseKey, total:inquiries, qualified:inquiries, ruledOut:inquiries, unknown:inquiries,
  })},
})

const arm = closed({
  releaseId:releaseKey, total:inquiries, qualified:inquiries, ruledOut:inquiries, unknown:inquiries,
  unavailable:{...inquiries,description:'Subset of unknown without a retained eligible link.'},
})
const cohortArm = closed({
  releaseId:releaseKey, revisionId:token, matureAssignments:inquiries, matureExposed:inquiries,
  matureConverted:inquiries, immatureAssignments:inquiries, qualified:inquiries, ruledOut:inquiries,
  unresolved:inquiries, unresolvedUnavailable:{...inquiries,description:'Subset of unresolved with unavailable evidence.'},
  noSubmission:inquiries,
  qualifiedRate:{type:['number','null'],minimum:0,maximum:1,description:'Qualified assignments divided by all mature assignments. Null without mature assignments.'},
})
export const experimentQualityOutput = closed({
  criterion:{const:criterion}, definition:{const:definition}, asOf:datetime,
  status:{enum:['unsupported','not_started','running','finished']},
  report:{anyOf:[{type:'null'},closed({
    cohort:closed({
      unit:{const:'assignment_window'}, assignmentWindowSeconds:inquiries, cutoff:datetime,
      coverage:{const:cohortCoverage}, control:cohortArm, treatment:cohortArm,
    }),
    offerText:{enum:['same','different','unavailable'],description:'Exact original offer wording only. Matching text cannot establish equivalent terms.'},
    startedAt:datetime, finishedAt:{anyOf:[datetime,{type:'null'}]},
    acceptedInquiries:inquiries, unattributedInquiries:inquiries, control:arm, treatment:arm,
    coverage:{const:splitCoverage}, interpretation:{const:interpretation},
  })]},
})

const selection = { releaseId:releaseKey, assessmentRef:{type:'string', pattern:'^fit-[0-9a-f]{32}$'} }
const version = { type:'integer', minimum:0, maximum:999999999999999 }
const finding = { enum:findings }
const decision = { enum:decisions }
export const assessmentOutput = closed({
  releaseId:releaseKey, criterion:{const:criterion}, definition:{const:definition},
  version, decision, recordedBy:{enum:['none','owner','agent']},
})
export const qualifyOutput = closed({ status:{const:'recorded'}, version:{type:'integer',minimum:1} })
const elsewhereState = { type:'string', pattern:'^(0|[1-9][0-9]{0,14})-(0|[1-9][0-9]{0,14})$' }
export const recordElsewhereOutput = closed({ status:{const:'recorded'}, state:elsewhereState })

const replyTarget = {releaseId:releaseKey,replyRef:{type:'string',pattern:'^reply-[a-f0-9]{32}$'}}
const precondition = {type:'string',pattern:'^[a-f0-9]{64}$'}
const outcomes = ['accepted','uncertain','rejected','rate_limited']
export const replyOutput = closed({
  disposition:{enum:[...outcomes,'not_sent','sender_unavailable'],
    description:'not_sent: the mail relay refused for the company reason named in reason. Nothing left and the inquiry keeps its answer.'},
  delivery:{const:'unconfirmed'},
  reason:{enum:['opted_out','outside_mail_off','domain_unsigned','relay_refused_sender','reply_address_forbidden'],
    description:'opted_out is final for this person. The others are for the owner to settle.'},
  limit:{enum:[...relayLimits],
    description:'Whose limit the mail relay named with rate_limited. person: go on with other people. tool, company, owner, platform: hold every reply until retryAfter.'},
  retryAfter:{...datetime,description:'Beside limit: nothing was sent, and no new attempt before this time.'},
},['reason','limit','retryAfter'])
const stop = {
  source:{type:'string',description:'The tool the person told. trowel for this one, mail-relay when only the company’s relay said so.'},
  recordedAt:{...datetime,description:'When it was recorded here.'},
  stoppedAt:{anyOf:[datetime,{type:'null'}],description:'When the person said it, or for mail-relay when the relay heard it. Null when unknown.'},
  relay:{enum:['not_given','waiting','given','unconfirmed','refused'],
    description:'Whether the company’s mail relay has it. not_given: it was not passed on. unconfirmed: an answer was lost and nobody can tell.'},
}
export const stopsOutput = closed({
  items:{type:'array',items:closed({...stop,
    email:{type:['string','null'],description:'Null when the address is not held here: erased, expired, or only ever named by another tool.'}})},
  next:{type:['string','null'],description:'Pass as after for the rest.'},
  nextSince:{...datetime,description:'Pass as since on the next run. It overlaps a little, so a stop can come twice.'},
})
export const recordStopOutput = closed({
  recorded:{type:'integer',minimum:0}, alreadyStopped:{type:'integer',minimum:0},
  invalid:{type:'array',items:{type:'integer',minimum:0},description:'Positions in stops that hold no usable address or time. These were not recorded.'},
})
const attempt = {type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER}
export const suppressionOutput = closed({status:{const:'suppressed'}})
export const historyOutput = closed({record:{anyOf:[{type:'null'},closed({
  attempt,version,callHash:precondition,startedAt:datetime,disposition:{enum:[...outcomes,'sending']},
})]}})
export const replyStatusOutput = closed({
  attempt:{anyOf:[attempt,{type:'null'}]},retryAfter:{anyOf:[datetime,{type:'null'}]},
  eligibility:{enum:['correction_required','backoff','eligible','not_qualified','sender_unavailable','already_attempted',
    'suppressed','dealt_elsewhere','address_unavailable','retired','expired','erased']},
  mayPropose:{type:'boolean',description:'True when nobody has decided whether the request fits, no answer you or another agent proposed still waits for the owner, and nothing else stands against one. trowel.lead.propose_reply then asks the owner for both decisions in one step.'},
  precondition, version, decision, disposition:{enum:[...outcomes,'none','sending','unavailable']},
  attemptedVersion:{anyOf:[version,{type:'null'}]}, startedAt:{anyOf:[datetime,{type:'null'}]},
  callHash:{anyOf:[precondition,{type:'null'}],description:'SHA-256 of the original lowercase random call key, or null.'},
  delivery:{enum:['unconfirmed','handed_on','delivered','bounced','complained','suppressed','refused'],
    description:'handed_on: the relay passed it to the mail network, which is not proof of arrival.'},
  stop:{anyOf:[{type:'null'},closed({...stop,wroteAgain:{type:['boolean','null'],
    description:'True when this inquiry came in after the stop. A person at the company decides whether to answer. Null when the order is unknown.'}})]},
  elsewhere:{anyOf:[{type:'null'},closed({how:{enum:[...ways]},by:{type:['string','null']},day:calendar,recordedBy:{enum:['owner','agent']}})],
    description:'Who dealt with the request outside Trowel, how and on which day. While it stands no answer goes out from here.'},
  approval:{anyOf:[{type:'null'},closed({
    state:{enum:[...askedStates],
      description:'waiting: a person has not decided, so do not ask again under another key. declined: they said no, and nothing goes out unless they ask for other words. running: they said yes and the answer is on its way. approved: they said yes and the call ran; disposition says what became of the mail. refused: it could not run, see code. expired: nobody decided in time. uncertain: check disposition, never send again.'},
    yours:{type:'boolean',description:'Whether you asked. False means another agent did.'},
    url:{type:'string',description:'Where the owner decides or decided.'},
    askedAt:{anyOf:[datetime,{type:'null'}]}, expiresAt:{anyOf:[datetime,{type:'null'}]},
    outdated:{type:'boolean',description:'True when something the question rests on changed after it: what the visitor sent, the assessment or the sender, and for trowel.lead.propose_reply also the page. A yes then sends nothing: ask the owner to decline it, or let it expire, and ask again.'},
    text:{type:'string',description:'While it waits: the answer in front of the owner, word for word. The words around it are in mail.'},
    declinedAt:{anyOf:[datetime,{type:'null'}]},
    reason:{type:'string',description:'What the person wrote with their no. Only for the agent that asked.'},
    code:{type:'string'},
  },['outdated','text','declinedAt','reason','code'])],
    description:'The answer a person was asked about for this inquiry. Null when nobody was asked. One that waits is shown before older ones.'},
  sender:{...closed({via:{type:['string','null']},missing:{type:'array',items:{type:'string'}}}),
    description:'The mail sender for replies. missing names each setting that keeps this installation from answering anybody, whatever the eligibility. The owner or their operator sets them.'},
  mail:{...closed({subject:{type:'string'},closing:{type:'string'}}),
    description:'The words Trowel puts around your text: the subject, and the line under your answer. The company relay adds its own unsubscribe link. Show the owner the whole mail when they want to read it first.'},
})

const answerText = {type:'string',maxLength:2000,pattern:'^(?=[\\s\\S]*\\S)[^@\\u0000-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069]*$',
  description:'Plain answer only. Use line feeds. No personal details, addresses or advertising. Give a price, a date or a promise only as the company gave it to you. The @ sign is refused, also in the company’s own address.'}

const picture = { type: 'string', pattern: '^[a-f0-9]{64}$' }
const pictureInput = (more: Record<string, JsonSchema>) => closed({
  id: { ...picture, description: 'A picture that is in the look already.' },
  data: { type: 'string', maxLength: Math.ceil(pictureLimit / 3) * 4, description: `Or a new one as base64: ${pictureRules}. New pictures of one call have up to 750 KB together. Position, device and time are removed before it is stored. A call that waits for a person keeps what you sent until the decision.` },
  alt: { ...text(altLimit), description: 'What the picture shows, for people who do not see it. For a logo the name on it.' },
  decorative: { const: true, description: 'In place of alt, for a picture that only decorates.' },
  ...more,
}, ['id', 'data', 'alt', 'decorative', ...Object.keys(more)])

export const schemas = {
  'lead.stops': closed({
    since:{...datetime,description:'Stops recorded here at this time or later. Use nextSince from your last run.'},
    after:{type:'string',pattern:'^[0-9]{1,15}-[0-9]{1,15}$',description:'next from the page before, in place of since.'},
    limit:{type:'integer',minimum:1,maximum:500,description:'Default 100.'},
  },['since','after','limit']),
  'lead.record_stop': closed({
    source:{type:'string',pattern:'^[a-z0-9][a-z0-9-]{0,39}$',description:'Your short name for the tool the people told, such as mailing-list. Use the same one every time.'},
    stops:{type:'array',minItems:1,maxItems:500,items:closed({
      email:{type:'string',maxLength:254},
      stoppedAt:{...datetime,description:'When the person said it. Leave out when that tool does not tell. Never guess it.'},
    },['stoppedAt'])},
  }),
  'stops.read': STOP_CALLS.read.input as JsonSchemaObject,
  'stops.take': STOP_CALLS.take.input as JsonSchemaObject,
  'lead.suppress': closed(replyTarget),
  'lead.reply_history': closed({...replyTarget,attempt}),
  'lead.reply_status': closed({...replyTarget,checkDelivery:{type:'boolean'}},['checkDelivery']),
  'lead.reply': closed({...replyTarget,version,precondition,text:answerText}),
  'lead.propose_reply': closed({...replyTarget,version,precondition,text:answerText}),
  'lead.assessment': closed(selection),
  'lead.qualify': closed({
    ...selection, version, criterion:{const:criterion}, decision,
    evidence:closed({ fit:finding, followUp:finding, basis:{enum:bases} }),
  }),
  'lead.record_elsewhere': closed({
    ...selection, state:{...elsewhereState,description:'elsewhereState of this request in lead.requests.'},
    dealt:{anyOf:[closed({
      how:{enum:[...ways],description:'mail: the person you act for wrote from their own mailbox.'},
      day:{...calendar,description:'The day on which it happened, as they told you.'},
    }),{type:'null'}],description:'null takes the last record back.'},
  }),
  'page.list_drafts': list,
  'experiment.list': list,
  'lead.qualification': closed({releaseId:releaseKey, compareReleaseId:releaseKey}, ['compareReleaseId']),
  'lead.requests': closed({ releaseId:token, ...paging,
    view: { enum:['searches','notices','months'], description:'searches: every search with its request pages and inquiry counts. notices: every request nobody has answered yet, across all pages, and whether a person got a mail about it. months: what came of the requests of each month. Without releaseId.' },
    deals: { type:'array', maxItems:200, description:'With view searches: your CRM’s current deal counts by original release, one deal per inquiry. Leave out releases you have no counts for. Not saved.',
      items: closed({ releaseId:releaseKey, won:inquiries, lost:inquiries, open:inquiries }) },
  }, ['releaseId', 'view', 'deals', ...Object.keys(paging)]),
  'lead.confirm': closed({ attemptRef:{type:'string',pattern:'^check-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'} }),
  'lead.handoff': closed({ releaseId:token, id:token, receiver:text(2048) }),
  'search.snapshot_import': observation,
  'search.report_import': report,
  'search.observations': closed(observationFilters, Object.keys(observationFilters)),
  'change.save_draft': closed({
    draft: closed({ title:text(300), body:text(12000), notes:text(2000) }, ['notes']),
    previous: nullableToken,
  }),
  'page.read_draft': closed({ draftId:token }),
  'change.observe_site': closed({ companySite: text(1000), question: text(250), fact }),
  'change.propose': closed({
    observationId: token, slug: { type: 'string', maxLength: 80, pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$' },
    previous: nullableToken, brief, copy, support, rationale: text(2000),
    requestReceiver: { ...text(2048), description: 'Optional exact public company receiver URL. Offer a separate opt-in for request forms.' },
    form: { ...closed({
      question: { ...text(askLimits.question), description: 'The label of an optional text field, such as “What would you like to know?”. The visitor can write up to 1,000 characters.' },
      telephone: { ...text(askLimits.telephone), description: 'Adds an optional telephone field. Say here, in one line for the visitor, what the company uses the number for.' },
      next: { ...text(askLimits.next), description: 'One sentence about what happens next, such as how soon somebody answers. Visitors read it above the button and again on the thank-you page. A promise in the company’s name, so take it from the owner.' },
    }, ['question', 'telephone', 'next']), description: 'What a request form asks beside the email address, in the company’s words. Only with href lead. Leave out to keep what the previous revision has. {} removes all of it.' },
    omitGoalReference: { type: 'boolean', description: 'Set true to suppress automatic goal references. Link edits inherit suppression unless explicitly reset to false.' },
    ownHeading: { anyOf: [text(headingLimit), { type: 'null' }], description: 'What visitors read as the heading, in words the owner chose. It has no citation, so it cannot state a number, price, time, offer or promise. copy.heading stays the question the page answers. The browser tab and search results show it too when copy.title only repeats copy.heading. Any other copy.title stays. Leave out to keep what the previous revision has. null shows copy.heading again.' },
    photos: { anyOf: [{ type: 'array', maxItems: photosOnPage, items: picture }, { type: 'null' }], description: 'Photo ids from page.look for this page only. [] shows none. null takes the photos of every new page. Leave out to keep what the previous revision has.' },
  }, ['support', 'requestReceiver', 'form', 'omitGoalReference', 'ownHeading', 'photos']),
  'page.look': closed({}),
  'page.set_look': closed({
    version: { ...version, description: 'version from page.look.' },
    colour: { anyOf: [{ type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' }, { type: 'null' }], description: 'Any #rrggbb. It fills the box with the button or form. Trowel derives readable text from it and says what it changed. null is Trowel’s own green.' },
    logo: { anyOf: [pictureInput({ on: { enum: ['light', 'colour'], description: 'Behind the logo: the light page (default) or the colour, for a white logo.' } }), { type: 'null' }], description: 'null takes the logo off.' },
    photos: { type: 'array', maxItems: libraryLimit, items: pictureInput({ standard: { type: 'boolean', description: `Show it on every new page that has no photos of its own. Up to ${photosOnPage}.` } }), description: 'The complete list. A photo that is left out is taken out of the look and stays on pages that show it.' },
  }, ['colour', 'logo', 'photos']),
  'page.preview': closed({ revisionId: token }),
  'release.prepare': closed({ revisionId: token }),
  'release.publish': closed({
    revisionId: token,
    expected: { ...nullableToken, description: 'The expected value from release.prepare. null when nothing is live at this address.' },
    operation: { ...token, description: 'A new ID you choose for this one publication. Keep it to recognise the release later.' },
  }),
  'release.verify': closed({ releaseId: token }),
  'release.rollback': closed({ releaseId: token, expected: token, operation: token }),
  'release.unpublish': closed({ expected: token, operation: token }),
  'experiment.prepare': closed({
    id: token, url: text(2048), hypothesis: text(2000), goal: text(160),
    controlReleaseId: token, treatmentReleaseId: token, source: { enum: ['local'] },
    consentMode: { enum: ['explicit'] }, metric: { enum: ['confirmed', 'clicks', 'leads'] },
    assignmentWindowSeconds: { type: 'integer', minimum: 1, maximum: 604800 },
    minimumSamplePerArm: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    treatmentPercent: { type:'integer', minimum:1, maximum:99 },
  }, ['metric','treatmentPercent']),
  'experiment.start': closed({ id: token, expected: token }),
  'experiment.qualification': closed({ id: token }),
  'experiment.results': closed({ id: token }),
  'experiment.finish': closed({ id: token, expected: token, releaseId: token }),
  'campaign.results': results,
  'search.compare': results,
  'workspace.version': closed({}),
  'workspace.read': closed({ revisionId:token, view:{enum:['revisions','releases','sources','pages','imports']}, slug: { ...text(80), description: 'One page of view imports.' },
    start: { ...calendar, description: 'For view pages. Send it with end, or leave out both for the last 28 days up to today.' }, end: calendar, ...paging },
    ['revisionId','view','slug','start','end','after','limit']),
}

/** The members of an object argument, for a call that sent something else in its place. */
export function members(argument: unknown): string | null {
  for (const schema of Object.values(schemas) as JsonSchemaObject[]) {
    const nested = typeof argument === 'string' && Object.hasOwn(schema.properties ?? {}, argument) ? schema.properties![argument] : undefined
    if (typeof nested !== 'object' || !nested.properties) continue
    const required: string[] = Array.isArray(nested.required) ? nested.required : []
    const optional = Object.keys(nested.properties).filter(key => !required.includes(key))
    if (!required.length) return argument + ' takes ' + optional.join(', ') + ', all optional. No other members.'
    return argument + ' needs ' + required.join(', ') + (optional.length ? '. Optional ' + optional.join(', ') : '') + '. No other members.'
  }
  return null
}

function webUrl(value: unknown, relative = false): boolean {
  if (typeof value !== 'string' || /[\s\\\u0000-\u001f\u007f]/.test(value)) return false
  if (relative && /^\/(?!\/)/.test(value)) return true
  if (!/^https?:\/\/[^/]/i.test(value)) return false
  try {
    const url = new URL(value)
    return !url.username && !url.password
  } catch {
    return false
  }
}

export function validateInput(name: string, schema: JsonSchemaObject, input: Input) {
  if (!validateSchema(schema, input)) throw new ToolRefusal('invalid_arguments', `The arguments do not match the inputSchema of trowel.${name}.`)
  if (name === 'lead.qualify' && !supportsDecision(input)) {
    throw new ToolRefusal('invalid_arguments', 'The decision must match both fit-v1 findings. Unverified evidence requires two unknowns.')
  }
  if (name === 'lead.stops' && (input.since === undefined) === (input.after === undefined)) {
    throw new ToolRefusal('invalid_arguments', 'Send since for a first page or after for the next one, not both.', { field: 'since' })
  }
  if (name === 'lead.record_stop' && [own, fromRelay].includes(String(input.source))) {
    throw new ToolRefusal('invalid_arguments', `${input.source} is reserved for stops recorded here. Name the tool the people told. For a person who told this installation use trowel.lead.suppress.`, { field: 'source' })
  }
  if (name === 'search.report_import') {
    const broken = (input.rows as Input[]).findIndex(row => row.url !== undefined && !webUrl(row.url))
    if (broken >= 0) throw new ToolRefusal('invalid_arguments', `Argument rows[${broken}].url must be an http or https address without a user name or password.`, { field: `rows[${broken}].url` })
  }
  if (name === 'search.snapshot_import') {
    if (!webUrl(input.url)) throw new ToolRefusal('invalid_arguments', 'Argument url must be an http or https address without a user name or password.', { field: 'url' })
    if (Date.parse(String(input.start)) > Date.parse(String(input.end))) {
      throw new ToolRefusal('invalid_arguments', 'Argument end is before start; the reporting window must end on or after it starts.', { field: 'end' })
    }
  }
  if (name === 'change.propose') {
    const brief = input.brief as Brief
    if (brief.href !== 'lead' && (!webUrl(brief.href) || !/^https:/i.test(brief.href))) throw new ToolRefusal('invalid_arguments', 'Argument brief.href must be "lead" or an HTTPS address without a user name or password.', { field: 'brief.href' })
    if (!webUrl(brief.fact.source) || !/^https:/i.test(brief.fact.source)) throw new ToolRefusal('invalid_arguments', 'Argument brief.fact.source must be the HTTPS address the fact was read from, without a user name or password.', { field: 'brief.fact.source' })
  }
}
