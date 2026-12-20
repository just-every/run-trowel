-- Never put a receipt or processor identifier in a qualification approval.
-- A reference selects one version. Even a v0.1.18 owner edit consumes it.
ALTER TABLE lead_receipts ADD COLUMN assessment_ref TEXT;
CREATE UNIQUE INDEX lead_assessment_ref ON lead_receipts(assessment_ref)
  WHERE assessment_ref IS NOT NULL;

UPDATE lead_receipts SET assessment_ref='fit-' || lower(hex(randomblob(16)))
WHERE synthetic=0 AND erased_at IS NULL;

CREATE TRIGGER lead_assessment_capture
AFTER INSERT ON lead_receipts
WHEN NEW.synthetic=0 AND NEW.erased_at IS NULL AND NEW.assessment_ref IS NULL
BEGIN
  UPDATE lead_receipts SET assessment_ref='fit-' || lower(hex(randomblob(16))) WHERE id=NEW.id;
END;

CREATE TRIGGER lead_assessment_changed
AFTER INSERT ON lead_qualifications
BEGIN
  UPDATE lead_receipts SET assessment_ref='fit-' || lower(hex(randomblob(16)))
    WHERE id=NEW.lead_id AND synthetic=0 AND erased_at IS NULL;
END;

CREATE TRIGGER lead_assessment_erase
AFTER UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  UPDATE lead_receipts SET assessment_ref=NULL WHERE id=NEW.id;
END;

-- Preserve the original owner rows and insert contract. 0035 removes
-- evidence and attribution with each decision on erasure or expiry.
ALTER TABLE lead_qualifications ADD COLUMN sponsor TEXT;
ALTER TABLE lead_qualifications ADD COLUMN agent_id TEXT;
ALTER TABLE lead_qualifications ADD COLUMN operation_id TEXT;
ALTER TABLE lead_qualifications ADD COLUMN fit TEXT CHECK (fit IN ('yes','no','unknown'));
ALTER TABLE lead_qualifications ADD COLUMN follow_up TEXT CHECK (follow_up IN ('yes','no','unknown'));
ALTER TABLE lead_qualifications ADD COLUMN basis TEXT CHECK (basis IN ('requester_reply','company_record','unverified'));
