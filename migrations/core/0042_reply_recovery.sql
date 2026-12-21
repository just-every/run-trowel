-- Keep the 0039 single-row barrier visible to older Workers. No backfill:
-- earlier dispositions lack the answer comparison and Retry-After evidence.
ALTER TABLE lead_replies ADD COLUMN answer_hash TEXT;
ALTER TABLE lead_replies ADD COLUMN refused_status INTEGER;
ALTER TABLE lead_replies ADD COLUMN retry_at INTEGER;
ALTER TABLE lead_replies ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1;

CREATE TABLE lead_reply_history (
  lead_id TEXT NOT NULL REFERENCES lead_receipts(id),
  version INTEGER NOT NULL,
  operation_id TEXT NOT NULL UNIQUE,
  sponsor TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  call_hash TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  delivery_id TEXT NOT NULL UNIQUE,
  sender_ref TEXT NOT NULL,
  disposition TEXT NOT NULL CHECK(disposition IN ('rejected','rate_limited')),
  answer_hash TEXT NOT NULL,
  refused_status INTEGER NOT NULL,
  retry_at INTEGER NOT NULL,
  attempt INTEGER NOT NULL,
  PRIMARY KEY(lead_id,attempt),
  UNIQUE(lead_id,call_hash)
) STRICT;

-- Archive in the same statement that acquires the next claim. Never rotate
-- an in-flight, ambiguous, contradictory, legacy or accepted head.
CREATE TRIGGER lead_reply_rotate BEFORE UPDATE OF delivery_id ON lead_replies
BEGIN
  SELECT RAISE(ABORT,'Invalid reply transition') WHERE
    OLD.provider_id IS NOT NULL OR OLD.retry_at > unixepoch('subsec')*1000
    OR NEW.lead_id<>OLD.lead_id OR NEW.attempt<>OLD.attempt+1
    OR NEW.disposition<>'sending' OR NEW.call_hash=OLD.call_hash
    OR NOT ((OLD.disposition='rate_limited' AND OLD.refused_status=429)
      OR (OLD.disposition='rejected' AND OLD.refused_status BETWEEN 400 AND 499
        AND OLD.refused_status NOT IN (408,409,429)
        AND (NEW.answer_hash<>OLD.answer_hash OR NEW.sender_ref<>OLD.sender_ref)));
  INSERT INTO lead_reply_history VALUES(OLD.lead_id,OLD.version,OLD.operation_id,
    OLD.sponsor,OLD.agent_id,OLD.call_hash,OLD.started_at,OLD.delivery_id,OLD.sender_ref,
    OLD.disposition,OLD.answer_hash,OLD.refused_status,OLD.retry_at,OLD.attempt);
END;

CREATE TRIGGER lead_reply_history_erase BEFORE UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  DELETE FROM lead_reply_history WHERE lead_id=OLD.id;
END;
