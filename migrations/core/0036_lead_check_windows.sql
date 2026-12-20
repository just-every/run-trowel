-- One installation, one owner-selected window for future checks. No row
-- means one hour. Existing checks keep their original absolute expiry.
CREATE TABLE lead_check_windows (
  version INTEGER PRIMARY KEY CHECK (version > 0),
  hours INTEGER NOT NULL CHECK (hours IN (1,4,24)),
  actor TEXT NOT NULL,
  changed_at TEXT NOT NULL
) STRICT;

-- Withdrawal removes the check without advancing the delivery history.
-- Invalidate open forms even when the deletion came from a v0.1.17 Worker.
CREATE TABLE lead_check_generations (
  lead_id TEXT PRIMARY KEY REFERENCES lead_receipts(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL CHECK (generation > 0)
) STRICT;

CREATE TRIGGER lead_check_withdrawn
AFTER DELETE ON lead_checks
BEGIN
  INSERT INTO lead_check_generations (lead_id,generation)
    SELECT lead_id,1 FROM lead_attempts WHERE id=OLD.attempt AND lead_id IS NOT NULL
    ON CONFLICT(lead_id) DO UPDATE SET generation=generation+1;
END;

-- 0034 deletes checks before erasure. Remove the counter afterwards.
CREATE TRIGGER lead_check_generation_erase
AFTER UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  DELETE FROM lead_check_generations WHERE lead_id=OLD.id;
END;
