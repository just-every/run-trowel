-- An opaque handoff belongs to one exposed visit. Store only its digest.
ALTER TABLE tw_experiment_visits ADD COLUMN click_hash TEXT;
ALTER TABLE tw_experiment_visits ADD COLUMN clicked_at INTEGER;
CREATE UNIQUE INDEX tw_experiment_click ON tw_experiment_visits(click_hash)
  WHERE click_hash IS NOT NULL;

-- Withdrawal closes attribution without changing the original sample window.
ALTER TABLE tw_experiment_assignments ADD COLUMN withdrawn INTEGER NOT NULL DEFAULT 0;
