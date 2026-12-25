import type { MailSendResult } from '../../../modules/mail/index.mjs'
import { Invalid, type Context } from '../../model.ts'
import { paused, stopped } from '../../outcomes/business-relay.ts'
import { dealtWith } from '../elsewhere.ts'
import { latestQualification } from '../qualification.ts'
import { requestTime } from '../reply/mail.ts'
import { retainedNow } from '../retention.ts'
import type { NoticeMail, NoticeSetup } from './mail.ts'

/** The first request is told at once. What comes in the next minutes goes together in one mail. */
export const together = 10 * 60_000
const lease = 60_000 // Longer than one attempt. After it nobody knows whether the mail went.
const backoff = 5 * 60_000
const silence = 20 * 60_000 // The schedule looks every five minutes. After four missed runs this store was asleep, or it is an old copy.
const longest = 86_400_000
const perRun = 10

// Only an owner opens a request and answers it.
const answers = "role='owner' AND status='active'"

/** Queue the request this capture transaction has just written, for everybody who can answer and wants the mail. */
export function queueNotices(ctx: Context, fresh: string, id: string, delivery: string) {
  return ctx.db.prepare(`INSERT INTO lead_notices(lead_id,operator_id,queued_at)
    SELECT ?,o.id,? FROM oa_operators o LEFT JOIN lead_notice_people p ON p.operator_id=o.id
    WHERE o.${answers.replace(' AND ', ' AND o.')} AND COALESCE(p.off,0)=0 AND ${fresh}
    ON CONFLICT DO NOTHING`).bind(id, Date.parse(ctx.now), id, delivery)
}

// One that was answered, dealt with elsewhere, ruled out or has expired since needs no mail any more.
const open = `EXISTS (SELECT 1 FROM lead_receipts r ${latestQualification}
  WHERE r.id=lead_notices.lead_id AND r.erased_at IS NULL AND ${retainedNow} AND q.decision IS NOT 'ruled_out' AND NOT ${dealtWith}
    AND NOT EXISTS (SELECT 1 FROM lead_replies answer WHERE answer.lead_id=r.id AND answer.disposition='accepted'))`
const due = `EXISTS (SELECT 1 FROM oa_operators WHERE id=lead_notices.operator_id AND ${answers})
  AND NOT EXISTS (SELECT 1 FROM lead_notice_people p WHERE p.operator_id=lead_notices.operator_id AND (p.off=1 OR p.next_at>?))
  AND NOT ${stopped} AND NOT ${paused}`

interface Told { id: string; release: string; slug: string; at: string }

/** Take everything that waits for one person into one mail, once, whoever else is sending. */
async function claim(db: D1Database, person: string, mail: string, now: number) {
  const result = await db.batch<Told>([
    db.prepare(`DELETE FROM lead_notices WHERE operator_id=? AND state='waiting' AND NOT ${open}`).bind(person),
    db.prepare(`UPDATE lead_notices SET state='sending',mail_id=?,sent_at=? WHERE operator_id=? AND state='waiting' AND ${due}`)
      .bind(mail, now, person, now),
    db.prepare(`INSERT INTO lead_notice_people(operator_id,next_at) SELECT ?,? WHERE EXISTS (SELECT 1 FROM lead_notices WHERE mail_id=?)
      ON CONFLICT(operator_id) DO UPDATE SET next_at=excluded.next_at`).bind(person, now + together, mail),
    db.prepare(`SELECT r.id,r.release_id AS release,l.slug,r.captured_at AS at FROM lead_notices n
      JOIN lead_receipts r ON r.id=n.lead_id JOIN tw_releases l ON l.id=r.release_id
      WHERE n.mail_id=? ORDER BY r.captured_at,r.id`).bind(mail),
  ])
  return result[3]!.results
}

/** What the mail says. It names pages and times. Who asked and what they wrote stays behind the sign-in. */
export function noticeText(requests: Told[], origin: string) {
  const [first] = requests as [Told]
  const pages = new Map<string, number>()
  for (const { slug } of requests) pages.set(slug, (pages.get(slug) ?? 0) + 1)
  const one = requests.length === 1
  const link = one ? '/app/leads?release=' + encodeURIComponent(first.release) + '&receipt=' + encodeURIComponent(first.id) : '/app/requests'
  const listed = [...pages].slice(0, 20).map(([slug, count]) => `/p/${slug}: ${count}`)
  if (pages.size > listed.length) listed.push(`${pages.size - listed.length} more pages`)
  return {
    subject: one ? `New request on /p/${first.slug}` : `${requests.length} new requests`,
    text: [
      one ? `A visitor sent a request on /p/${first.slug} at ${requestTime(first.at)}.`
        : `${requests.length} requests came in since ${requestTime(first.at)}.\n\n${listed.join('\n')}`,
      `Read and answer ${one ? 'it' : 'them'}: ${origin}${link}`,
      'This mail leaves out who asked and what they wrote. You see both after you sign in.',
      `To stop these mails: ${origin}/app/requests#mail`,
    ].join('\n\n'),
  }
}

async function settle(db: D1Database, person: string, mail: string, status: MailSendResult['status']) {
  if (status === 'rejected' || status === 'rate_limited') {
    // The mail service said that nothing went, so what waits may go again later, together with what comes until then.
    await db.batch([
      db.prepare("UPDATE lead_notices SET state='waiting',mail_id=NULL,sent_at=NULL WHERE mail_id=? AND state='sending'").bind(mail),
      db.prepare(`UPDATE lead_notice_people SET answer=?,failures=failures+1,next_at=?+MIN(?,?*(1<<MIN(failures,10))) WHERE operator_id=?`)
        .bind(status, Date.now(), longest, backoff, person),
    ])
    return
  }
  const told = status === 'accepted'
  await db.batch([
    db.prepare("UPDATE lead_notices SET state=? WHERE mail_id=? AND state='sending'").bind(told ? 'told' : 'uncertain', mail),
    db.prepare('UPDATE lead_notice_people SET answer=?,failures=0 WHERE operator_id=?').bind(told ? null : 'uncertain', person),
  ])
}

/** A copy brought back from a backup holds requests as waiting that the owner was told of since. Nobody can tell those
 * from the rest, so none that waited before the break is mailed. Requests lists them and says so.
 * An erasure clears the record of the last import. That is no new restore. */
async function leaveOld(db: D1Database, now: number) {
  const restore = "(SELECT id FROM rer_portability_jobs WHERE kind='import' AND phase='complete' ORDER BY rowid DESC LIMIT 1)"
  await db.batch([
    db.prepare(`UPDATE lead_notices SET state='uncertain',sent_at=? WHERE state='waiting' AND EXISTS (SELECT 1 FROM tw_schedule s
      WHERE lead_notices.queued_at<=s.mail_at+? AND (s.mail_at<? OR COALESCE(${restore},s.restored) IS NOT s.restored))`).bind(now, lease, now - silence),
    db.prepare(`INSERT INTO tw_schedule(id,mail_at,restored) VALUES(1,?,${restore})
      ON CONFLICT(id) DO UPDATE SET mail_at=excluded.mail_at,restored=COALESCE(excluded.restored,tw_schedule.restored)`).bind(now),
  ])
}

/** Tell each person once about what waits for them. Run it after the visitor's answer or from the schedule. */
export async function sendNotices(db: D1Database, mail: NoticeMail, origin: string) {
  const now = Date.now()
  await leaveOld(db, now)
  const { results: people } = await db.prepare(`SELECT DISTINCT lead_notices.operator_id AS id,o.email FROM lead_notices
      JOIN oa_operators o ON o.id=lead_notices.operator_id WHERE lead_notices.state='waiting' AND ${due} LIMIT ${perRun}`)
    .bind(now).all<{ id: string; email: string }>()
  for (const { id, email } of people) {
    const mailId = crypto.randomUUID(), requests = await claim(db, id, mailId, Date.now())
    if (!requests.length) continue
    // A lost answer may hide a mail that went, so it is not sent again.
    const status = await mail.sender.send({ deliveryId: mailId, kind: 'transactional',
      from: mail.from, to: [email], ...noticeText(requests, origin) }).then(result => result.status, () => 'uncertain' as const)
    await settle(db, id, mailId, status)
  }
}

/** A mail whose Worker went away in the middle. */
export const expireNotices = (db: D1Database) =>
  db.prepare("UPDATE lead_notices SET state='uncertain' WHERE state='sending' AND sent_at<?").bind(Date.now() - lease).run()

export async function chooseNotices(ctx: Context, form: URLSearchParams) {
  const mail = form.get('mail')
  if (form.size !== 1 || mail !== 'on' && mail !== 'off') throw new Invalid('Choose whether you want the mails')
  await ctx.db.batch([
    ctx.db.prepare(`INSERT INTO lead_notice_people(operator_id,off) VALUES(?,?) ON CONFLICT(operator_id) DO UPDATE SET off=excluded.off`)
      .bind(ctx.actor, Number(mail === 'off')),
    ...mail === 'off' ? [ctx.db.prepare("DELETE FROM lead_notices WHERE operator_id=? AND state='waiting'").bind(ctx.actor)] : [],
  ])
}

interface Counts { stopped: number; paused: number; people: number; off: number; waiting: number; uncertain: number; refused: number }

/** Somebody who can answer now and wants the mails. What was meant for anybody else is not waiting any more. */
export const wantsNotices = `operator_id IN (SELECT o.id FROM oa_operators o LEFT JOIN lead_notice_people p ON p.operator_id=o.id
  WHERE o.role='owner' AND o.status='active' AND COALESCE(p.off,0)=0)`

/** The names of the others who get the mails, for somebody who decides about their own. */
export async function toldBeside(db: D1Database, person: string) {
  const { results } = await db.prepare(`SELECT COALESCE(NULLIF(o.display_name,''),o.email) AS name FROM oa_operators o LEFT JOIN lead_notice_people p ON p.operator_id=o.id
    WHERE o.role='owner' AND o.status='active' AND COALESCE(p.off,0)=0 AND o.id<>? ORDER BY o.created_at,o.id`).bind(person).all<{ name: string }>()
  return results.map(({ name }) => name)
}

/** A mail that may not have gone out: by its own answer, or because its Worker went away in the middle. */
const lost = (now: string) => `(state='uncertain' OR state='sending' AND sent_at<${now}) AND ${open}`

/** The newest open requests that this person may not have been told of. */
export async function perhapsUntold(db: D1Database, person: string) {
  const { results } = await db.prepare(`SELECT id,release_id AS release,captured_at AS at FROM lead_receipts WHERE id IN
      (SELECT lead_id FROM lead_notices WHERE operator_id=? AND ${lost('?')}) ORDER BY captured_at DESC,id LIMIT 5`)
    .bind(person, Date.now() - lease).all<{ id: string; release: string; at: string }>()
  return results
}

/** Who hears of a new request. With `person`, what waits and what went for that one. */
export async function noticeState(ctx: Context, person?: string) {
  const row = await ctx.db.prepare(`SELECT ${stopped} AS stopped,${paused} AS paused,
      (SELECT COUNT(*) FROM oa_operators o LEFT JOIN lead_notice_people p ON p.operator_id=o.id
        WHERE o.role='owner' AND o.status='active' AND COALESCE(p.off,0)=0) AS people,
      COALESCE((SELECT off FROM lead_notice_people WHERE operator_id=?1),0) AS off,
      (SELECT COUNT(DISTINCT lead_id) FROM lead_notices WHERE state='waiting' AND ${wantsNotices} AND (?1 IS NULL OR operator_id=?1)) AS waiting,
      (SELECT COUNT(DISTINCT lead_id) FROM lead_notices WHERE ${lost('?2')} AND (?1 IS NULL OR operator_id=?1)) AS uncertain,
      (SELECT COUNT(*) FROM lead_notice_people WHERE answer IN ('rejected','rate_limited') AND ${wantsNotices}
        AND (?1 IS NULL OR operator_id=?1)) AS refused`)
    .bind(person ?? null, Date.now() - lease).first<Counts>()
  if (!row) throw new Error('Could not read the notices')
  const setup: NoticeSetup = ctx.notices ?? { on: false, missing: [] }
  const reason = !setup.on ? 'no-mail-service' as const : !row.people ? 'everybody-turned-it-off' as const :
    row.stopped ? 'business-stopped' as const : row.paused ? 'agents-paused' as const :
    // While one owner still gets the mails, a new request is told.
    row.refused >= (person ? 1 : row.people) ? 'mail-service-refused' as const : null
  return { ...row, off: !!row.off, missing: setup.missing, reason,
    state: !setup.on || !row.people ? 'nobody' as const : reason ? 'held' as const : 'mail' as const }
}
