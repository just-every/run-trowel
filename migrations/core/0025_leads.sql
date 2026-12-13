-- Provision from reviewed installation externals. The HTTPS adapter sends email,
-- marketing and synthetic, plus an opaque Idempotency-Key. It holds no token.
CREATE TABLE lead_destinations (
  release_id TEXT NOT NULL,
  id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  retention_days INTEGER NOT NULL CHECK (retention_days > 0),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  PRIMARY KEY (release_id, id)
) STRICT;

CREATE TRIGGER lead_destination_immutable
BEFORE UPDATE OF release_id, id, endpoint, retention_days ON lead_destinations
BEGIN
  SELECT RAISE(ABORT, 'Provision a new lead destination');
END;

CREATE TABLE lead_forms (
  release_id TEXT PRIMARY KEY NOT NULL,
  notice TEXT NOT NULL,
  destination_id TEXT,
  FOREIGN KEY (release_id, destination_id) REFERENCES lead_destinations (release_id, id) ON DELETE RESTRICT
) STRICT;

CREATE TABLE lead_receipts (
  id TEXT PRIMARY KEY NOT NULL,
  release_id TEXT NOT NULL REFERENCES lead_forms (release_id),
  destination_id TEXT,
  delivery_id TEXT UNIQUE,
  email TEXT,
  marketing INTEGER CHECK (marketing IN (0, 1)),
  synthetic INTEGER NOT NULL CHECK (synthetic IN (0, 1)),
  captured_at TEXT,
  erased_at TEXT,
  erased_by TEXT,
  FOREIGN KEY (release_id, destination_id) REFERENCES lead_destinations (release_id, id) ON DELETE RESTRICT
) STRICT;

CREATE INDEX lead_receipts_release ON lead_receipts (release_id, synthetic);

CREATE TABLE lead_attempts (
  id INTEGER PRIMARY KEY,
  release_id TEXT NOT NULL,
  lead_id TEXT REFERENCES lead_receipts (id),
  event_key TEXT,
  actor TEXT NOT NULL,
  started_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('sending', 'delivered', 'rejected', 'uncertain')),
  failure TEXT,
  http_status INTEGER,
  UNIQUE (lead_id, event_key)
) STRICT;

CREATE INDEX lead_attempts_latest ON lead_attempts (lead_id, id);
CREATE UNIQUE INDEX lead_attempts_in_flight ON lead_attempts (lead_id) WHERE outcome = 'sending';

CREATE TRIGGER lead_attempts_anonymize
AFTER UPDATE OF erased_at ON lead_receipts
WHEN OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL
BEGIN
  UPDATE lead_attempts SET lead_id = NULL, event_key = NULL WHERE lead_id = NEW.id;
END;
