CREATE TABLE tw_revisions (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
  html TEXT NOT NULL, digest TEXT NOT NULL
);
CREATE INDEX tw_revision_route ON tw_revisions(slug);
CREATE TABLE tw_releases (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
  operation TEXT NOT NULL UNIQUE, previous TEXT REFERENCES tw_releases(id),
  action TEXT NOT NULL CHECK(action IN ('publish','rollback','unpublish'))
);
CREATE INDEX tw_release_route ON tw_releases(slug);
CREATE TABLE tw_routes (slug TEXT PRIMARY KEY, current_id TEXT NOT NULL REFERENCES tw_releases(id));
CREATE TABLE tw_checks (
  id TEXT PRIMARY KEY, release_id TEXT NOT NULL REFERENCES tw_releases(id),
  checked_at TEXT NOT NULL, status INTEGER, digest TEXT, outcome TEXT NOT NULL
);
CREATE TABLE tw_followup (
  release_id TEXT PRIMARY KEY REFERENCES tw_releases(id), due_at TEXT NOT NULL, compared_at TEXT
);
