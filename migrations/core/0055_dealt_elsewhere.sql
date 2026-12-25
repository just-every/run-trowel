-- What an owner, or an agent for one, recorded about a request that was dealt with outside Trowel, as by telephone or
-- from their own mailbox. Every correction is a new version. It holds nothing the person said.
CREATE TABLE lead_elsewhere (
  lead_id TEXT NOT NULL REFERENCES lead_receipts(id),
  version INTEGER NOT NULL CHECK (version>0),
  -- Null takes the record back. The request is then as open as before.
  how TEXT CHECK (how IN ('telephone','mail','in_person','other')),
  -- Who dealt with the person, and on which day, as recorded.
  who TEXT,
  day TEXT CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  -- How often the form had come again with other words. Once it comes again, the record no longer stands.
  resent INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,
  sponsor TEXT NOT NULL,
  agent_id TEXT,
  operation_id TEXT,
  PRIMARY KEY (lead_id, version),
  CHECK ((how IS NULL) = (who IS NULL) AND (how IS NULL) = (day IS NULL)),
  CHECK ((agent_id IS NULL) = (operation_id IS NULL))
) STRICT;

CREATE TRIGGER lead_elsewhere_erase BEFORE UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  DELETE FROM lead_elsewhere WHERE lead_id=OLD.id;
END;

-- The claim of an answer writes no row while such a record stands, whichever version of the Worker sends it.
CREATE TRIGGER lead_elsewhere_holds BEFORE INSERT ON lead_replies
WHEN NEW.disposition='sending' AND EXISTS (SELECT 1 FROM lead_elsewhere m JOIN lead_receipts r ON r.id=m.lead_id
  WHERE m.lead_id=NEW.lead_id AND m.how IS NOT NULL AND m.resent=r.resent
    AND m.version=(SELECT MAX(version) FROM lead_elsewhere WHERE lead_id=NEW.lead_id))
BEGIN
  SELECT RAISE(IGNORE);
END;

-- What came of the requests of each month. Triggers keep it, so an older Worker on this store counts too.
-- No backfill: requests from before this file are not counted, and lead_counting says from when it counts.
CREATE TABLE lead_counting (
  id INTEGER PRIMARY KEY CHECK (id=1),
  since TEXT NOT NULL
) STRICT;
-- One line for each request whose contact is still here.
CREATE TABLE lead_outcomes (
  lead_id TEXT PRIMARY KEY REFERENCES lead_receipts(id),
  month TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('answered','elsewhere','ruled_out','uncertain','open'))
) STRICT;
-- And only a number for those that were erased or have expired.
CREATE TABLE lead_months (
  month TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('answered','elsewhere','ruled_out','uncertain','open')),
  requests INTEGER NOT NULL CHECK (requests>0),
  PRIMARY KEY (month, outcome)
) STRICT;

CREATE VIEW lead_outcome_now AS SELECT r.id AS lead_id, CASE
    WHEN a.disposition='accepted' THEN 'answered'
    WHEN m.how IS NOT NULL AND m.resent=r.resent THEN 'elsewhere'
    WHEN a.disposition IN ('sending','uncertain') THEN 'uncertain'
    WHEN q.decision='ruled_out' THEN 'ruled_out'
    -- The company that handles requests for this one confirmed that it has it.
    WHEN EXISTS (SELECT 1 FROM lead_attempts WHERE lead_id=r.id AND outcome='delivered') THEN 'elsewhere'
    ELSE 'open' END AS outcome
  FROM lead_receipts r
  LEFT JOIN lead_replies a ON a.lead_id=r.id
  LEFT JOIN lead_elsewhere m ON m.lead_id=r.id AND m.version=(SELECT MAX(version) FROM lead_elsewhere WHERE lead_id=r.id)
  LEFT JOIN lead_qualifications q ON q.lead_id=r.id AND q.version=(SELECT MAX(version) FROM lead_qualifications WHERE lead_id=r.id);

CREATE TRIGGER lead_outcome_asked AFTER INSERT ON lead_receipts
WHEN NEW.synthetic=0 AND NEW.erased_at IS NULL
BEGIN
  INSERT INTO lead_counting(id,since) SELECT 1,NEW.captured_at WHERE NOT EXISTS (SELECT 1 FROM lead_counting);
  INSERT INTO lead_outcomes(lead_id,month,outcome) VALUES(NEW.id,substr(NEW.captured_at,1,7),'open');
END;
CREATE TRIGGER lead_outcome_claimed AFTER INSERT ON lead_replies
BEGIN
  UPDATE lead_outcomes SET outcome=(SELECT outcome FROM lead_outcome_now WHERE lead_id=NEW.lead_id) WHERE lead_id=NEW.lead_id;
END;
CREATE TRIGGER lead_outcome_answered AFTER UPDATE OF disposition ON lead_replies
BEGIN
  UPDATE lead_outcomes SET outcome=(SELECT outcome FROM lead_outcome_now WHERE lead_id=NEW.lead_id) WHERE lead_id=NEW.lead_id;
END;
-- An attempt is taken back at once when the mail service says that nothing left. Whatever is deleted later goes with
-- the contact, and then the count keeps what it was.
CREATE TRIGGER lead_outcome_released AFTER DELETE ON lead_replies
WHEN OLD.disposition='sending' AND OLD.started_at>unixepoch('subsec')*1000-60000
BEGIN
  UPDATE lead_outcomes SET outcome=(SELECT outcome FROM lead_outcome_now WHERE lead_id=OLD.lead_id) WHERE lead_id=OLD.lead_id;
END;
CREATE TRIGGER lead_outcome_decided AFTER INSERT ON lead_qualifications
BEGIN
  UPDATE lead_outcomes SET outcome=(SELECT outcome FROM lead_outcome_now WHERE lead_id=NEW.lead_id) WHERE lead_id=NEW.lead_id;
END;
CREATE TRIGGER lead_outcome_elsewhere AFTER INSERT ON lead_elsewhere
BEGIN
  UPDATE lead_outcomes SET outcome=(SELECT outcome FROM lead_outcome_now WHERE lead_id=NEW.lead_id) WHERE lead_id=NEW.lead_id;
END;
CREATE TRIGGER lead_outcome_passed_on AFTER INSERT ON lead_attempts WHEN NEW.outcome='delivered'
BEGIN
  UPDATE lead_outcomes SET outcome=(SELECT outcome FROM lead_outcome_now WHERE lead_id=NEW.lead_id) WHERE lead_id=NEW.lead_id;
END;
CREATE TRIGGER lead_outcome_confirmed AFTER UPDATE OF outcome ON lead_attempts WHEN NEW.outcome='delivered'
BEGIN
  UPDATE lead_outcomes SET outcome=(SELECT outcome FROM lead_outcome_now WHERE lead_id=NEW.lead_id) WHERE lead_id=NEW.lead_id;
END;
CREATE TRIGGER lead_outcome_resent AFTER UPDATE OF resent ON lead_receipts
WHEN NEW.resent<>OLD.resent
BEGIN
  UPDATE lead_outcomes SET outcome=(SELECT outcome FROM lead_outcome_now WHERE lead_id=NEW.id) WHERE lead_id=NEW.id;
END;
CREATE TRIGGER lead_outcome_kept AFTER UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  INSERT INTO lead_months(month,outcome,requests) SELECT month,outcome,1 FROM lead_outcomes WHERE lead_id=NEW.id
    ON CONFLICT(month,outcome) DO UPDATE SET requests=requests+1;
  DELETE FROM lead_outcomes WHERE lead_id=NEW.id;
END;
