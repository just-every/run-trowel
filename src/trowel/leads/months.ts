// What came of the requests of each month. Triggers in the store keep the numbers (0055_dealt_elsewhere.sql), so they
// stand when a contact expires or is erased. They hold nothing about a person.
import { e } from '../fields.ts'
import { Invalid, type Context, type Input } from '../model.ts'

const outcomes = ['answered', 'elsewhere', 'ruled_out', 'uncertain', 'open'] as const
type Outcome = typeof outcomes[number]
export interface Month { month: string; asked: number; answered: number; dealtElsewhere: number; ruledOut: number; uncertain: number; open: number }

const meaning = {
  asked: 'Every request that came in that month (UTC). One person can ask twice.',
  answered: 'An answer went out from here and the mail service took it.',
  dealtElsewhere: 'Somebody recorded that they dealt with it elsewhere, or another company confirmed that it has it.',
  ruledOut: 'It did not fit, or no answer was wanted.',
  uncertain: 'An answer may have gone out.',
  open: 'None of these. It includes people who told the company to stop.',
}

async function months({ db }: Context, limit: number) {
  const [counted, started] = await db.batch<{ month: string; outcome: Outcome; requests: number } & { since: string }>([
    db.prepare(`SELECT month,outcome,SUM(requests) AS requests FROM (SELECT month,outcome,requests FROM lead_months
        UNION ALL SELECT month,outcome,COUNT(*) FROM lead_outcomes GROUP BY month,outcome)
      WHERE month IN (SELECT month FROM lead_months UNION SELECT month FROM lead_outcomes ORDER BY month DESC LIMIT ?)
      GROUP BY month,outcome ORDER BY month DESC`).bind(limit),
    db.prepare('SELECT since FROM lead_counting'),
  ])
  const items = new Map<string, Record<Outcome, number>>()
  for (const { month, outcome, requests } of counted!.results) {
    const row = items.get(month) ?? { answered: 0, elsewhere: 0, ruled_out: 0, uncertain: 0, open: 0 }
    row[outcome] = requests
    items.set(month, row)
  }
  return { since: started!.results[0]?.since.slice(0, 10) ?? null, items: [...items].map(([month, row]): Month => ({ month,
    asked: outcomes.reduce((sum, outcome) => sum + row[outcome], 0),
    answered: row.answered, dealtElsewhere: row.elsewhere, ruledOut: row.ruled_out, uncertain: row.uncertain, open: row.open })) }
}

/** For an agent: the same numbers the owner reads. */
export async function monthReport(ctx: Context, input: Input) {
  if (input.releaseId !== undefined || input.after !== undefined || input.deals !== undefined) throw new Invalid('Use view months with limit only')
  const { since, items } = await months(ctx, Number(input.limit ?? 24))
  return { since, note: since ? `Counted since ${since}. Requests that came before counting began are not counted, also on that day, so that month can be incomplete.` :
    'Nothing is counted yet. Counting starts with the next request. Earlier ones are not counted.', meaning, items }
}

const shown = 24
/** For the owner, on the Requests screen. */
export async function monthTable(ctx: Context) {
  const { since, items } = await months(ctx, shown)
  if (!since) return '<h2 id="months">What came of them</h2><p>Counting by month starts with the next request. Earlier requests are not counted.</p>'
  const heads = ['Month', 'Asked', 'Answered here', 'Dealt with elsewhere', 'Ruled out', 'Uncertain', 'Open']
  return `<h2 id="months">What came of them</h2><div tabindex="0" role="region" aria-labelledby="months" style="overflow-x:auto"><table style="margin:0 -16px;border-spacing:16px 6px;text-align:left;white-space:nowrap"><thead><tr>${heads.map(head => `<th scope="col">${head}</th>`).join('')}</tr></thead>
    <tbody>${items.map(row => `<tr><th scope="row">${e(row.month)}</th>${[row.asked, row.answered, row.dealtElsewhere, row.ruledOut, row.uncertain, row.open].map(count => `<td>${count}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p>Counted since ${e(since)}, by the month in which a request came (UTC). Requests that came before counting began are not counted, also on that day. The numbers stay when a contact expires or is erased, and hold nothing about a person. One person can ask twice.
      <b>Dealt with elsewhere</b> also counts what another company confirmed it has. <b>Uncertain</b> means that an answer may have gone out. <b>Open</b> includes people who told you to stop.</p>`
}
