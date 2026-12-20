-- The two historical hashes cannot be joined. Only a new capture can
-- establish this private link, once, in the transaction crediting the visit.
CREATE TABLE tw_experiment_inquiries (
  experiment_id TEXT NOT NULL,
  visit_id TEXT NOT NULL,
  lead_id TEXT NOT NULL UNIQUE REFERENCES lead_receipts(id) ON DELETE CASCADE,
  PRIMARY KEY (experiment_id, visit_id),
  FOREIGN KEY (experiment_id, visit_id)
    REFERENCES tw_experiment_visits(experiment_id, id) ON DELETE CASCADE
) STRICT;

-- Keep aggregate completion evidence even when an older Worker removes
-- the contact or records withdrawal of measurement consent.
CREATE TRIGGER tw_inquiries_erase
BEFORE UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  DELETE FROM tw_experiment_inquiries WHERE lead_id=OLD.id;
END;

CREATE TRIGGER tw_inquiries_withdraw
AFTER UPDATE OF withdrawn ON tw_experiment_assignments
WHEN NEW.withdrawn=1
BEGIN
  DELETE FROM tw_experiment_inquiries WHERE experiment_id=OLD.experiment_id
    AND visit_id IN (SELECT id FROM tw_experiment_visits
      WHERE experiment_id=OLD.experiment_id AND assignment_id=OLD.id);
END;
