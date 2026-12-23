-- A count keeps its UTC day. Counts are read by day, campaign and page only.
UPDATE tw_outcome_receipts SET recorded_at=recorded_at-recorded_at%86400000 WHERE recorded_at%86400000<>0;
UPDATE tw_inquiry_reports SET queued_at=queued_at-queued_at%86400000 WHERE queued_at%86400000<>0;

-- The same for a backup made before this file.
CREATE TRIGGER tw_outcome_days_restored
AFTER UPDATE OF import_job ON rer_portability_state
WHEN OLD.import_job IS NOT NULL AND NEW.import_job IS NULL AND OLD.applying=1
BEGIN
  UPDATE tw_outcome_receipts SET recorded_at=recorded_at-recorded_at%86400000 WHERE recorded_at%86400000<>0;
  UPDATE tw_inquiry_reports SET queued_at=queued_at-queued_at%86400000 WHERE queued_at%86400000<>0;
END;

-- And for whatever an older Worker writes on this store.
CREATE TRIGGER tw_outcome_day AFTER INSERT ON tw_outcome_receipts
WHEN NEW.recorded_at%86400000<>0
BEGIN
  UPDATE tw_outcome_receipts SET recorded_at=NEW.recorded_at-NEW.recorded_at%86400000
    WHERE release_id=NEW.release_id AND kind=NEW.kind AND receipt_hash=NEW.receipt_hash;
END;
