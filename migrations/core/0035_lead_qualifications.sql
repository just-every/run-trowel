-- Owner decisions and corrections belong to the original receipt. No backfill.
CREATE TABLE lead_qualifications (
  lead_id TEXT NOT NULL REFERENCES lead_receipts(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  criterion TEXT NOT NULL CHECK (criterion = 'fit-v1'),
  decision TEXT NOT NULL CHECK (decision IN ('qualified','ruled_out','unknown')),
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (lead_id, version)
) STRICT;

-- Also runs when an older Worker performs erasure or retention cleanup.
CREATE TRIGGER lead_qualifications_erase
BEFORE UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  DELETE FROM lead_qualifications WHERE lead_id=OLD.id;
END;
