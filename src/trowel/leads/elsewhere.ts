// A request the company dealt with outside Trowel, as by telephone or from somebody's own mailbox. The record says who,
// how and when. It says nothing about whether the request fits, and nobody reads it as an answer that went out from here.
import { Invalid, type Context, type Input } from '../model.ts'
import { requestKey } from './form.ts'
import { commitOnce } from './reply/checkpoint.ts'
import { lease } from './reply/mail.ts'
import { withinRetention } from './retention.ts'
import { activeOwner } from './window.ts'

export const ways = ['telephone', 'mail', 'in_person', 'other'] as const
export type Way = typeof ways[number]
/** What the one who dealt with the person did, after their name. */
const did: Record<Way, string> = {
  telephone: 'telephoned', mail: 'wrote from their own mailbox', in_person: 'spoke with them in person', other: 'dealt with it in another way',
}
export interface Dealt { how: Way; day: string }

/** The last record about request `r`, as `m`. */
export const latestMark = `LEFT JOIN lead_elsewhere m ON m.lead_id=r.id
  AND m.version=(SELECT MAX(version) FROM lead_elsewhere WHERE lead_id=r.id)`
const name = (id: string) => `(SELECT COALESCE(NULLIF(display_name,''),email) FROM oa_operators WHERE id=${id})`
/** `dealt` while the record stands. It stops standing when it is taken back or when the form comes again with other words. */
export const markColumns = `COALESCE(m.version,0) AS markVersion,(m.how IS NOT NULL AND m.resent=r.resent) AS dealt,
  m.how,m.day,m.who,${name('m.who')} AS whoName,${name('m.sponsor')} AS recordedBy,m.agent_id AS markAgent`
const standing = (r: 'r' | 'o', also = '') => `EXISTS (SELECT 1 FROM lead_elsewhere m WHERE m.lead_id=${r}.id AND m.how IS NOT NULL AND m.resent=${r}.resent
  AND m.version=(SELECT MAX(version) FROM lead_elsewhere WHERE lead_id=${r}.id)${also})`
/** Request `r` has a record that stands. */
export const dealtWith = standing('r')
/** Another request `o` from the address of `r` has one, about a day since `r` came. The company's day is not the day in UTC. */
export const otherDealtWith = `EXISTS (SELECT 1 FROM lead_receipts o WHERE lower(o.email)=lower(r.email) AND o.id<>r.id AND o.erased_at IS NULL
  AND ${standing('o', " AND m.day>=date(r.captured_at,'-1 day')")})`

export interface Mark {
  markVersion: number; dealt: number; how: Way | null; day: string | null; who: string | null
  whoName: string | null; recordedBy: string | null; markAgent: string | null
}
type Told = Pick<Mark, 'how' | 'day' | 'whoName'>
/** Who dealt with the person, how and when, as one sentence. */
export const markWords = ({ how, day, whoName }: Told) => `${whoName ?? 'Somebody'} ${did[how!]} on ${day}.`
/** What an agent reads of a record. Somebody without a name here is known by an address, which it does not get. */
export const markFor = ({ how, day, whoName, markAgent }: Told & Pick<Mark, 'markAgent'>) =>
  ({ how: how!, by: whoName?.includes('@') ? null : whoName, day: day!, recordedBy: markAgent === null ? 'owner' as const : 'agent' as const })
/** Names the record and the words it was made about. A change to either since makes a new one necessary. */
export const markState = (row: { markVersion: number; resent: number }) => `${row.markVersion}-${row.resent}`

type Selected = { releaseId: string; by: 'id' | 'assessment_ref'; ref: string }
interface Head extends Mark { id: string; resent: number; capturedAt: string; disposition: string | null; started: number | null }

const from = (by: Selected['by']) => `FROM lead_receipts r ${latestMark} LEFT JOIN lead_replies a ON a.lead_id=r.id
  WHERE r.release_id=? AND r.${by}=? AND r.synthetic=0 AND r.erased_at IS NULL AND ${withinRetention}`
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10)
const sending = (row: Head) => row.disposition === 'sending' && row.started! > Date.now() - lease

/** Everything that keeps this from being recorded, said before anybody is asked and again when a record fails. */
async function recordable(ctx: Pick<Context, 'db' | 'now'>, { releaseId, by, ref }: Selected, state: string, dealt: Dealt | null, who: string, byAgent: boolean) {
  const row = await ctx.db.prepare(`SELECT r.id,r.resent,r.captured_at AS capturedAt,a.disposition,a.started_at AS started,${markColumns} ${from(by)}`)
    .bind(releaseId, ref, ctx.now).first<Head>()
  if (!row) throw new Invalid(by === 'id' ? 'This request was erased or has expired.' :
    'Request unavailable. Every decision about whether a request fits gives it a new assessmentRef. Read lead.requests again and use the one it shows now.', 404)
  if (row.disposition === 'accepted') throw new Invalid('This request was answered from here, so there is nothing to record.', 409)
  if (sending(row)) throw new Invalid('An answer to this request is being sent just now. Look again in a minute.', 409)
  if (markState(row) !== state) throw new Invalid('Somebody else recorded something about this request, or the person sent it again. Nothing was changed. Read it again first.', 409)
  if (byAgent && row.dealt && row.who !== who) {
    throw new Invalid('Somebody else at the company dealt with this request. An owner can correct that or take it back in Requests.', 409)
  }
  if (dealt ? row.dealt && row.how === dealt.how && row.day === dealt.day && row.who === who : row.how === null) {
    throw new Invalid(dealt ? 'This is recorded already.' : 'Nothing is recorded here that could be taken back.', 409)
  }
  if (dealt) {
    // A day on either side, because the company's day is not the day in UTC.
    if (dealt.day < dayOf(Date.parse(row.capturedAt) - 86_400_000) || dealt.day > dayOf(Date.parse(ctx.now) + 86_400_000)) {
      throw new Invalid(`Choose a day from ${row.capturedAt.slice(0, 10)}, when the request came, until today.`)
    }
    if (!await ctx.db.prepare("SELECT 1 FROM oa_operators WHERE id=? AND status='active'").bind(who).first()) {
      throw new Invalid('Choose who dealt with it from the people who can sign in here.')
    }
  }
  return row
}

/** Appends one record, or takes the last one back with `dealt` null. It compares and writes in one step, so of two
 * people who record at once one is told, and an answer that is on its way out keeps it from being written. */
async function record(ctx: Context, selected: Selected, state: string, dealt: Dealt | null, who: string, agent?: Context['qualificationAgent']) {
  const row = await recordable(ctx, selected, state, dealt, who, !!agent), sponsor = agent?.sponsor ?? ctx.actor
  const conflict = 'This request changed just now. Nothing was recorded. Read it again first.'
  await commitOnce(ctx, ctx.db.prepare(`INSERT INTO lead_elsewhere(lead_id,version,how,who,day,resent,recorded_at,sponsor,agent_id,operation_id)
      SELECT r.id,?,?,?,?,r.resent,?,?,?,? ${from(selected.by)} AND COALESCE(m.version,0)=? AND r.resent=?
        AND a.disposition IS NOT 'accepted' AND NOT (a.disposition IS 'sending' AND a.started_at>?) AND ${activeOwner}`)
    .bind(row.markVersion + 1, dealt?.how ?? null, dealt ? who : null, dealt?.day ?? null, Date.parse(ctx.now), sponsor,
      agent?.agentId ?? null, agent?.operationId ?? null, selected.releaseId, selected.ref, ctx.now, row.markVersion, row.resent,
      Date.now() - lease, sponsor), conflict)
  return markState({ markVersion: row.markVersion + 1, resent: row.resent })
}

const isDay = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) && dayOf(Date.parse(value)) === value
const validState = (value: unknown) => /^(0|[1-9]\d{0,14})-(0|[1-9]\d{0,14})$/.test(String(value))

/** From the form on the request's page. Without `how` it takes the record back. */
export async function recordElsewhere(ctx: Context, form: URLSearchParams) {
  const { releaseId = '', id = '', state, how, who, day = '' } = Object.fromEntries(form)
  const back = !form.has('how')
  if (form.size !== (back ? 3 : 6) || !requestKey.test(releaseId) || !/^[a-f0-9]{64}$/.test(id) || !validState(state) ||
      !back && (!ways.some(way => way === how) || !who || !isDay(day))) throw new Invalid('Choose who dealt with the request, how and on which day.')
  await record(ctx, { releaseId, by: 'id', ref: id }, state!, back ? null : { how: how as Way, day }, back ? ctx.actor : who!)
  return releaseId
}

const selectedBy = (input: Input): Selected => ({ releaseId: String(input.releaseId), by: 'assessment_ref', ref: String(input.assessmentRef) })
/** An agent records only what the person it acts for did. Somebody else's call that person records in Requests. */
export async function recordElsewhereByAgent(ctx: Context, input: Input) {
  const agent = ctx.qualificationAgent
  if (!agent) throw new Invalid('Qualification authority required', 403)
  return { status: 'recorded', state: await record(ctx, selectedBy(input), String(input.state), input.dealt as Dealt | null, agent.sponsor, agent) }
}

/** What the owner reads before an agent's record is made. Refuses what could not be recorded after a yes. */
export async function elsewhereSummary(input: Input, db: D1Database, now: string, person: { id: string; name: string }) {
  const dealt = input.dealt as Dealt | null
  const { capturedAt } = await recordable({ db, now }, selectedBy(input), String(input.state), dealt, person.id, true)
  return { target: { id: String(input.assessmentRef) }, items: [
    dealt ? 'Dealt with elsewhere: ' + markWords({ ...dealt, whoName: person.name }) : 'Take back that this request was dealt with elsewhere',
    'About the request of ' + capturedAt.slice(0, 16).replace('T', ' ') + ' UTC · Requests shows who sent it',
    dealt ? 'It then no longer counts as open, and no answer goes out from here until somebody takes this back' :
      'It then counts as it did before, and an answer can go out from here again',
    'Sends nothing, and says nothing about whether the request fits',
  ] }
}
