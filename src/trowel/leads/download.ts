import type { Context } from '../model.ts'
import { withinRetention } from './retention.ts'
import { correction, stopsFor, yesStands } from './stops/store.ts'

type Row = { email: string, name: string | null, submitted: string | null, page: string, source: string, marketing: number | null, corrected: number,
  telephone: string | null, question: string | null }
// A spreadsheet runs a cell that begins like a formula. In many countries it starts a new cell at each semicolon, whatever stands in quotes.
const inert = (value: string | null) => value && value.replace(/(^|[;\t\r\n])([\s"]*)(?=[=+\-@])/g, "$1$2'")
const line = (cells: (string | null)[]) => cells.map(cell => /[",\r\n]/.test(cell ?? '') ? '"' + cell!.replaceAll('"', '""') + '"' : cell ?? '').join(',') + '\r\n'

/** Every contact this installation holds, one line for each inquiry, for a spreadsheet or another tool.
 * What Trowel was never told stays empty: an imported file carries no marketing choice.
 * A yes from before the person's last stop is a no. */
export async function contactsCsv(ctx: Context) {
  const { results } = await ctx.db.prepare(`SELECT * FROM (
      SELECT r.email, NULL AS name, r.captured_at AS submitted, l.slug AS page, 'trowel' AS source, r.marketing, ${correction}, r.telephone, r.question
      FROM lead_receipts r JOIN tw_releases l ON l.id=r.release_id
      WHERE r.erased_at IS NULL AND r.synthetic=0 AND r.email IS NOT NULL AND ${withinRetention}
      UNION ALL
      SELECT email, name, source_created_at, campaign, namespace, NULL, 0, NULL, NULL FROM tw_move_leads WHERE email<>''
    ) ORDER BY submitted DESC, email`).bind(ctx.now).all<Row>()
  const stops = await stopsFor(ctx.db, results.map(row => row.email))
  return '\ufeff' + line(['Email', 'Name', 'Submitted', 'Page', 'Source', 'Marketing', 'Do not contact', 'Telephone', 'Question']) +
    results.map((row, i) => line([inert(row.email), inert(row.name), row.submitted, inert(row.page), inert(row.source),
      row.marketing === null ? '' : row.marketing && yesStands(stops[i], row.submitted!, row.corrected) ? 'yes' : 'no', stops[i] ? 'yes' : '',
      inert(row.telephone), inert(row.question)])).join('')
}
