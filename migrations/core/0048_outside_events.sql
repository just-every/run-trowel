-- trowel.outside.list reads both by time every few minutes.
CREATE INDEX lead_receipts_captured ON lead_receipts (captured_at);
CREATE INDEX lead_reply_suppressions_recorded ON lead_reply_suppressions (recorded_at);
