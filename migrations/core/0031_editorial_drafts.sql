-- Private copy has no route, release artifact or observation. One successor
-- per saved version prevents two editors from replacing the same draft.
CREATE TABLE tw_editorial_drafts (
  id TEXT PRIMARY KEY NOT NULL,
  previous TEXT UNIQUE REFERENCES tw_editorial_drafts(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  notes TEXT,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
