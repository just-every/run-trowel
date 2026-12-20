-- A suppression survives erasure and works across releases. Keep the
-- installation salt and the address digests private, including in backups.
CREATE TABLE lead_reply_namespace (id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL) STRICT;
INSERT INTO lead_reply_namespace SELECT 1,lower(hex(randomblob(32)))
  WHERE EXISTS (SELECT 1 FROM lead_receipts WHERE synthetic=0 AND erased_at IS NULL);
CREATE TABLE lead_reply_suppressions (
  digest TEXT PRIMARY KEY,
  recorded_at INTEGER NOT NULL,
  actor TEXT NOT NULL
) STRICT;

-- Stable selection for one original submission. An assessment reference rotates
-- on correction, but a reply must remain discoverable across corrections.
CREATE TABLE lead_reply_routes (
  reference TEXT PRIMARY KEY,
  release_id TEXT NOT NULL,
  lead_id TEXT UNIQUE REFERENCES lead_receipts(id),
  invalid INTEGER NOT NULL DEFAULT 0 CHECK(invalid IN (0,1))
) STRICT;

INSERT INTO lead_reply_routes(reference,release_id,lead_id)
  SELECT 'reply-' || lower(hex(randomblob(16))),release_id,id FROM lead_receipts
  WHERE synthetic=0 AND erased_at IS NULL;

CREATE TRIGGER lead_reply_capture AFTER INSERT ON lead_receipts
WHEN NEW.synthetic=0 AND NEW.erased_at IS NULL
BEGIN
  INSERT INTO lead_reply_namespace SELECT 1,lower(hex(randomblob(32)))
    WHERE NOT EXISTS (SELECT 1 FROM lead_reply_namespace);
  INSERT INTO lead_reply_routes(reference,release_id,lead_id)
    VALUES('reply-' || lower(hex(randomblob(16))),NEW.release_id,NEW.id);
END;

-- Even an edit followed by restoration must never redirect an approved reply.
CREATE TRIGGER lead_reply_address_changed AFTER UPDATE OF email,release_id,synthetic ON lead_receipts
WHEN NEW.email IS NOT OLD.email OR NEW.release_id<>OLD.release_id OR NEW.synthetic<>OLD.synthetic
BEGIN
  UPDATE lead_reply_routes SET invalid=1 WHERE lead_id=OLD.id;
END;

-- A claim consumes the one reply even if the Worker or provider goes away.
CREATE TABLE lead_replies (
  lead_id TEXT PRIMARY KEY REFERENCES lead_receipts(id),
  version INTEGER NOT NULL,
  operation_id TEXT NOT NULL UNIQUE,
  sponsor TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  call_hash TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  delivery_id TEXT NOT NULL UNIQUE,
  provider_id TEXT,
  sender_ref TEXT NOT NULL,
  disposition TEXT NOT NULL CHECK(disposition IN ('sending','accepted','rejected','rate_limited','uncertain'))
) STRICT;

-- Also applies during a retained Worker reversal. Only the opaque selection
-- remains to answer "erased", without any link to a receipt or mail provider.
CREATE TRIGGER lead_reply_erase BEFORE UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  DELETE FROM lead_replies WHERE lead_id=OLD.id;
  UPDATE lead_reply_routes SET lead_id=NULL,invalid=1 WHERE lead_id=OLD.id;
END;
