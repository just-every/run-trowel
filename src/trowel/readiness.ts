/** What keeps the store from serving this release, or undefined when it is ready. */
export async function storageProblem(db: D1Database): Promise<{ reason: string; missing?: string; next: string } | undefined> {
  try {
    // Compile against the working schema even before this installation has data.
    await db.prepare(`SELECT reply.reference, attempt.disposition, attempt.retry_at, history.attempt, blocked.digest, stop.next_at, namespace.salt, link.lead_id, link.experiment_id, link.visit_id, reported.recorded_at, reported.labels, report.next_at, leads.erased_at, leads.question, leads.telephone, leads.resent, leads.sent_as, leads.answer_history, leads.confirmed_change, qualification.reopened, checks.reference, w.hours, g.generation, leads.assessment_ref, qualification.decision, qualification.basis, route.current_id, portability.epoch, draft.id, visit.click_hash, visit.clicked_at, visit.form_hash, a.withdrawn, experiment.accepted_inquiries, lasting.revoked_at, opened.consumed_at, notice.mail_id, told.next_at, looked.version, picture.public_at, schedule.hour_at, elsewhere.how, came.outcome, month.requests, counting.since
      FROM lead_reply_history history, lead_reply_routes reply, lead_replies attempt, lead_reply_suppressions blocked, lead_stops stop, lead_reply_namespace namespace,
        tw_experiment_inquiries link, tw_outcome_receipts reported, tw_inquiry_reports report, lead_receipts leads, lead_checks checks, lead_check_windows w, lead_check_generations g, lead_qualifications qualification, tw_routes route, rer_portability_state portability, tw_editorial_drafts draft,
        tw_experiment_visits visit, tw_experiment_assignments a, tw_experiments experiment, agent_door_standing_approvals lasting, oa_business_opens opened,
        lead_notices notice, lead_notice_people told, tw_looks looked, tw_pictures picture, tw_schedule schedule,
        lead_elsewhere elsewhere, lead_outcomes came, lead_months month, lead_counting counting
      LIMIT 0`).all()
  } catch (error) {
    const missing = /no such (?:table|column): [\w.]+/.exec(String(error))?.[0]
    return missing
      ? { reason: 'migrations_missing', missing, next: "Run this release's migrations from its checkout: rer deploy, or rer dev for a copy on this computer. Keep the data. See When it stops working in OPERATIONS.md." }
      : { reason: 'database_unavailable', next: 'The database gave no answer. Try again, then check the DB binding and the provider. Restore nothing yet.' }
  }
}
