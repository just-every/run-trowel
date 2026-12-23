-- What the visitor's address said about its campaign, as JSON: {} when it said
-- nothing. No backfill: null means that nobody looked, never that it said nothing.
ALTER TABLE tw_outcome_receipts ADD COLUMN labels TEXT;
