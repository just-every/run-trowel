-- Include accepted requests without measurement consent only in the total.
-- No contact or assignment identifier is needed for these requests.
ALTER TABLE tw_experiments ADD COLUMN accepted_inquiries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tw_experiment_visits ADD COLUMN form_hash TEXT;
CREATE UNIQUE INDEX tw_experiment_form ON tw_experiment_visits(form_hash)
  WHERE form_hash IS NOT NULL;
