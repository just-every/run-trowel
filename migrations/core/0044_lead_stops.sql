-- Where each stop came from, and whether the company's mail relay has it.
-- No backfill: a stop recorded earlier has no row, still blocks replies here
-- and was never given to a relay.
CREATE TABLE lead_stops (
  digest TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  -- When the person said it. Null when the source did not tell.
  stopped_at INTEGER,
  -- local: not owed to the relay. waiting: owed, no unanswered attempt.
  -- sending: one attempt may have arrived. Ask the relay before another.
  state TEXT NOT NULL CHECK (state IN ('local','waiting','sending','given','unconfirmed','refused')),
  -- Only what the relay is still owed. Gone once it is settled.
  email TEXT,
  -- The relay already had an opt-out for this person before the attempt.
  known INTEGER CHECK (known IN (0,1)),
  next_at INTEGER NOT NULL DEFAULT 0,
  answer TEXT,
  CHECK ((email IS NOT NULL) = (state IN ('waiting','sending')))
) STRICT;
CREATE INDEX lead_stops_due ON lead_stops(state, next_at);
