CREATE TABLE tw_move_plans (
  id TEXT PRIMARY KEY,
  campaign TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('source', 'leads', 'archive')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  applied_at TEXT,
  applied_by TEXT,
  CHECK ((applied_at IS NULL) = (applied_by IS NULL))
);

CREATE INDEX tw_move_plans_campaign ON tw_move_plans (campaign, kind, applied_at, id);

CREATE TABLE tw_move_leads (
  campaign TEXT NOT NULL,
  namespace TEXT NOT NULL,
  source_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT,
  source_created_at TEXT,
  imported_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES tw_move_plans(id),
  PRIMARY KEY (campaign, namespace, source_id)
);
