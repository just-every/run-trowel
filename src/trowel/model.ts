// One installation owns one business. Keep external identities separate from our keys.
export interface Observation {
  siteRead?: { companySite: string; assertion: string }
  id: string
  query: string
  url: string
  source: string
  capturedAt: string
  start: string
  end: string
  impressions: number | null
  clicks: number | null
  /** Average search position as the report gives it. Absent when the report has none. */
  position?: number
  coverage: string
}
export interface Fact {
  assertion: string
  source: string
  capturedAt: string
}
export interface Brief {
  audience: string
  channel: string
  offer: string
  fact: Fact
  goal: string
  cta: string
  href: string
}
export interface Copy {
  title: string
  heading: string
  answer: string
  description: string
  indexed: boolean
}
export interface CopySupport {
  siteReadId: string
  companySite: string
  question: string
  topic?: string
  terms: string | null
  citations: Record<'heading' | 'offer' | 'answer' | 'title' | 'description', string> & { cta: string | null }
}
export interface Revision {
  id: string
  slug: string
  previous: string | null
  observation: Observation
  brief: Brief
  copy: Copy
  requestReceiver?: string
  /** Absent on a form that asks for the email address only. */
  form?: import('./leads/asks.ts').RequestForm
  omitGoalReference?: true
  /** The colour, logo and photos this version was made with. Absent on a page in Trowel's own design. */
  look?: import('./look/store.ts').Look
  /** What visitors read as the heading, in the company's own words. copy.heading keeps the question the page answers. */
  ownHeading?: string
  /** What the browser tab says instead of copy.title. A version saved before this existed has none and keeps its page. */
  tabTitle?: string
  support?: CopySupport
  rationale: string
  createdAt: string
  actor: string
}
export interface Release {
  id: string
  revision: string
  url: string
  digest: string
  actor: string
  publishedAt: string
  verifiedAt: string | null
}
export interface Context {
  db: D1Database
  agentWrite?: (effect: D1PreparedStatement, dependents?: D1PreparedStatement[]) => Promise<D1Result[]>
  replyAgent?: import('./leads/reply/status.ts').ReplyAgent
  confirmationSponsor?: string
  qualificationAgent?: { sponsor:string, agentId:string, operationId:string }
  goalDestination?: string
  /** Another server can confirm goals here. Without it a goal nobody confirmed is unknown, not zero. */
  goalReceiver?: boolean
  /** true where pages of the company's own website can be opened. Never from a copy on somebody's computer. A text says why else not. */
  pageChecks?: boolean | string
  requestReceiver?: string
  /** This installation has a Business relay, so measured inquiries are queued for it. */
  inquiryRelay?: boolean
  /** Whether the people who can answer get a mail when a request arrives. */
  notices?: import('./leads/notices/mail.ts').NoticeSetup
  /** How an answer the owner writes here leaves. */
  answers?: import('./leads/reply/owner-mail.ts').OwnerMail
  /** Whether an approval waits for the signed-in person, or only may be read by them. */
  decides?: import('./leads/reply/decider.ts').Decider
  /** The company sends through a relay that keeps one opt-out list for all its tools. */
  sharedOptOuts?: import('./leads/stops/relay.ts').OptOutRelay
  /** The company's name from its Business settings, where it has one. */
  companyName?: () => Promise<string | undefined>
  /** Who sends this inquiry, for the limit on new ones from one network. */
  sender?: import('./leads/intake-limit.ts').Sender
  origin: string
  actor: string
  now: string
}
export type Input = Record<string, unknown>
export type Command = (ctx: Context, input: Input) => Promise<unknown>

export class Invalid extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

// The flags of England, Scotland and Wales, Han variants, and a phone number as an address book copies it.
const written = /\u{1f3f4}\u{e0067}\u{e0062}(?:\u{e0065}\u{e006e}\u{e0067}|\u{e0073}\u{e0063}\u{e0074}|\u{e0077}\u{e006c}\u{e0073})\u{e007f}|(?<=\p{Script=Han})[\u{e0100}-\u{e01ef}]|\u202d(?=[+\d\s().\/-]{1,40}\u202c)/gu
const concealing = /[\u202d\u202e\u{e0000}-\u{e0fff}]|\p{Default_Ignorable_Code_Point}{4}/u
/** Holds text that a program reads and a person does not see, or sees in another order.
 * The joiners of Persian, Hindi and emoji are ordinary writing. */
export const concealed = (value: string) => concealing.test(value.replace(written, ''))

export function field(input: Input, key: string, limit = 500): string {
  const value = input[key]
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) {
    throw new Invalid('Check ' + key)
  }
  return value.trim()
}
