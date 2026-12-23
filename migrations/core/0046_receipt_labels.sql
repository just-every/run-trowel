-- What the visitor's address said about its campaign, as JSON: {} when it held
-- no label that is kept. No backfill: null means that nobody looked.
ALTER TABLE tw_outcome_receipts ADD COLUMN labels TEXT;
