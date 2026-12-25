import { action } from '../shell.ts'
import { e, hidden } from '../fields.ts'
import type { Context } from '../model.ts'
import { markState, ways, type Mark, type Way } from './elsewhere.ts'

const labels: Record<Way, string> = { telephone: 'By telephone', mail: 'By mail from their own mailbox', in_person: 'In person', other: 'In another way' }

/** Everybody who can sign in here, the reader first. Anyone of them can have telephoned. */
export const colleagues = async ({ db, actor }: Context) => (await db.prepare(`SELECT id,COALESCE(NULLIF(display_name,''),email) AS name
  FROM oa_operators WHERE status='active' ORDER BY id<>?,name`).bind(actor).all<{ id: string; name: string }>()).results

type Row = Mark & { id: string; resent: number; reply: string }

/** Records on the request's page that somebody telephoned or wrote from their own mailbox, corrects it and takes it back. */
export function elsewhereForm(row: Row, releaseId: string, people: Awaited<ReturnType<typeof colleagues>>, now: number) {
  if (row.reply === 'accepted' || row.reply === 'sending') return ''
  const fields = { releaseId, id: row.id, state: markState(row) }, today = new Date(now).toISOString().slice(0, 10)
  const options = (list: [string, string][], chosen: string | null) =>
    list.map(([value, label]) => `<option value="${e(value)}"${value === chosen ? ' selected' : ''}>${e(label)}</option>`).join('')
  return `<details><summary>Dealt with elsewhere${row.dealt ? ' · correct it or take it back' : ''}</summary>
    <p>If somebody telephoned or wrote from their own mailbox, record it here. The request then no longer counts as open, and no owner or agent answers it from here by mistake.
      This sends nothing and says nothing about whether the request fits.</p>
    ${row.markAgent ? `<p>The agent ${e(row.markAgent)} recorded the last entry for ${e(row.recordedBy)}.</p>` :
      row.how && row.recordedBy !== row.whoName ? `<p>${e(row.recordedBy)} recorded the last entry.</p>` : ''}
    <form action="/app/leads/elsewhere" method="post" class="actions">
      ${Object.entries(fields).map(([name, value]) => hidden(name, value)).join('')}
      <label>Who<select name="who" required>${row.dealt && !people.some(({ id }) => id === row.who) ? '<option value="">Choose</option>' : ''}${options(people.map(({ id, name }) => [id, name]), row.dealt ? row.who : people[0]?.id ?? null)}</select></label>
      <label>How<select name="how" required>${row.dealt ? '' : '<option value="">Choose</option>'}${options(ways.map(way => [way, labels[way]]), row.dealt ? row.how : null)}</select></label>
      <label>Day<input type="date" name="day" required value="${e(row.dealt ? row.day : today)}"></label>
      <button>${row.dealt ? 'Correct it' : 'Record it'}</button>
    </form>
    ${row.dealt ? action('leads/elsewhere', 'Take it back', fields, true) : ''}</details>`
}
