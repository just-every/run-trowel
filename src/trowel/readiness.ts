export async function storageReady(db: D1Database) {
  try {
    // Compile against the working schema even before this installation has data.
    await db.prepare(`SELECT reply.reference, attempt.disposition, attempt.retry_at, history.attempt, blocked.digest, stop.next_at, namespace.salt, link.lead_id, link.experiment_id, link.visit_id, reported.recorded_at, reported.labels, report.next_at, leads.erased_at, checks.reference, w.hours, g.generation, leads.assessment_ref, qualification.decision, qualification.basis, route.current_id, portability.epoch, draft.id, visit.click_hash, visit.clicked_at, visit.form_hash, a.withdrawn, experiment.accepted_inquiries, lasting.revoked_at
      FROM lead_reply_history history, lead_reply_routes reply, lead_replies attempt, lead_reply_suppressions blocked, lead_stops stop, lead_reply_namespace namespace,
        tw_experiment_inquiries link, tw_outcome_receipts reported, tw_inquiry_reports report, lead_receipts leads, lead_checks checks, lead_check_windows w, lead_check_generations g, lead_qualifications qualification, tw_routes route, rer_portability_state portability, tw_editorial_drafts draft,
        tw_experiment_visits visit, tw_experiment_assignments a, tw_experiments experiment, agent_door_standing_approvals lasting
      LIMIT 0`).all()
    return true
  } catch {
    return false
  }
}
