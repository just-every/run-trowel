export async function storageReady(db: D1Database) {
  try {
    // Compile against the working schema even before this installation has data.
    await db.prepare(`SELECT reported.recorded_at, leads.erased_at, route.current_id, portability.epoch, draft.id
      FROM tw_outcome_receipts reported, lead_receipts leads, tw_routes route, rer_portability_state portability, tw_editorial_drafts draft
      LIMIT 0`).all()
    return true
  } catch {
    return false
  }
}
