const retention = 30 * 86_400_000 // The longest any contact is kept (leads/retention.ts).
const late = 2 * 3_600_000
const keep = 300_000
let clear = 0

/** Proof that the hourly schedule stopped: a contact it should have cleared is still here.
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
