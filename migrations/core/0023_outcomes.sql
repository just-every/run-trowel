CREATE TABLE tw_outcome_receipts (
  release_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('visit', 'click', 'lead', 'goal')),
  receipt_hash TEXT NOT NULL,
  PRIMARY KEY (release_id, kind, receipt_hash)
) WITHOUT ROWID;
