-- Only trusted site enrollment writes this table. Commands read it before public egress.
CREATE TABLE tw_change_public_origins (
  origin TEXT PRIMARY KEY
);

CREATE TABLE tw_changes (
  id TEXT PRIMARY KEY,
  target_key TEXT NOT NULL,
  public_url TEXT NOT NULL,
  plan TEXT NOT NULL,
  actor TEXT NOT NULL,
  staged_at TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1))
);

CREATE UNIQUE INDEX tw_change_active_target ON tw_changes(target_key) WHERE active = 1;
CREATE UNIQUE INDEX tw_change_active_url ON tw_changes(public_url) WHERE active = 1;

CREATE TABLE tw_change_events (
  change_id TEXT NOT NULL REFERENCES tw_changes(id),
  seq INTEGER NOT NULL,
  event_key TEXT NOT NULL,
  request TEXT NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  state TEXT NOT NULL,
  PRIMARY KEY (change_id, seq),
  UNIQUE (change_id, event_key)
);

CREATE TRIGGER tw_change_project_event AFTER INSERT ON tw_change_events
BEGIN
  UPDATE tw_changes SET seq = NEW.seq, active = NEW.active WHERE id = NEW.change_id;
END;
