-- One owner-verified processor check per uncertain attempt. The random
-- reference identifies this particular check, including after withdrawal.
CREATE TABLE lead_checks (
  attempt INTEGER PRIMARY KEY REFERENCES lead_attempts(id),
  latest INTEGER NOT NULL REFERENCES lead_attempts(id),
  reference TEXT NOT NULL UNIQUE,
  verifier TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('received','not_received','conflict'))
) STRICT;

CREATE TRIGGER lead_checks_erase
BEFORE UPDATE OF erased_at ON lead_receipts
WHEN OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL
BEGIN
  DELETE FROM lead_checks WHERE attempt IN (SELECT id FROM lead_attempts WHERE lead_id=OLD.id);
END;
