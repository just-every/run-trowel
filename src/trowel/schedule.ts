const retention = 30 * 86_400_000 // The longest any contact is kept (leads/retention.ts).
const late = 2 * 3_600_000
const keep = 300_000
const hour = 57 * 60_000 // Short of an hour, so that a trigger every five minutes comes round after twelve runs.
let clear = 0

/** Whether the run of this moment does the hourly work too. One run in each hour takes it, also when the
 * one before was missed or the same run comes twice. */
export async function takeHour(db: D1Database, at: number) {
  return !!await db.prepare(`INSERT INTO tw_schedule(id,hour_at) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET hour_at=excluded.hour_at
    WHERE abs(excluded.hour_at-tw_schedule.hour_at)>=? RETURNING id`).bind(at, hour).first()
}

/** Proof that the hourly work stopped: a contact it should have cleared is still here.
 * No such contact proves nothing, so then this says nothing. */
export async function overdueSchedule(db: D1Database, now = Date.now()) {
  if (now - clear < keep) return // /health is public. Do not search the contacts for every caller.
  const oldest = await db.prepare('SELECT min(captured_at) AS oldest FROM lead_receipts WHERE erased_at IS NULL AND captured_at<?')
    .bind(new Date(now - retention - late).toISOString()).first<string>('oldest')
  if (!oldest) {
    clear = now
    return
  }
  return {
    state: 'overdue' as const,
    since: new Date(Date.parse(oldest) + retention).toISOString(),
    next: 'The hourly schedule has not run, or it fails. See When it stops working in OPERATIONS.md.',
  }
}
