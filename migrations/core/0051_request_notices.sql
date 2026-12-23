-- One row for each request and each person who can answer it, written in the capture
-- transaction once a mail service is set up. No backfill: nobody is told about older requests.
CREATE TABLE lead_notices (
  lead_id TEXT NOT NULL REFERENCES lead_receipts(id),
  operator_id TEXT NOT NULL,
  queued_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'sending', 'told', 'uncertain')),
  mail_id TEXT,
  sent_at INTEGER,
  PRIMARY KEY (lead_id, operator_id)
) STRICT;
CREATE INDEX lead_notices_due ON lead_notices (state, operator_id);
CREATE INDEX lead_notices_mail ON lead_notices (mail_id);

-- What one person chose, and when their next mail may go. No row means that mails are on.
CREATE TABLE lead_notice_people (
  operator_id TEXT PRIMARY KEY,
  off INTEGER NOT NULL DEFAULT 0 CHECK (off IN (0, 1)),
  next_at INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  answer TEXT
) STRICT;

-- Also for an older Worker, which erases and expires requests without knowing this table.
CREATE TRIGGER lead_notices_erase AFTER UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  DELETE FROM lead_notices WHERE lead_id=NEW.id;
END;
