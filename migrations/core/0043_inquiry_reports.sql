-- One row for each measured inquiry owed to the Business relay, written in the
-- capture transaction. The key is that capture's random receipt. No backfill:
-- receipts captured earlier, or with no relay configured, stay local.
CREATE TABLE tw_inquiry_reports (
  idempotency_key TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'reported', 'refused')),
  queued_at INTEGER NOT NULL,
  next_at INTEGER NOT NULL DEFAULT 0,
  answer TEXT
) STRICT;
CREATE INDEX tw_inquiry_reports_due ON tw_inquiry_reports(state, next_at, queued_at);
