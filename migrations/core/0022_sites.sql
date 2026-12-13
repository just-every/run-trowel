CREATE TABLE trowel_sites (
  id TEXT PRIMARY KEY NOT NULL,
  origin TEXT NOT NULL,
  scope TEXT NOT NULL,
  observed_url TEXT NOT NULL,
  entry_url TEXT NOT NULL,
  token TEXT NOT NULL,
  registered_at TEXT NOT NULL,
  registered_by TEXT NOT NULL,
  verified_at TEXT,
  verified_by TEXT,
  UNIQUE (origin, scope)
);

CREATE TABLE trowel_site_audits (
  id TEXT PRIMARY KEY NOT NULL,
  site_id TEXT NOT NULL REFERENCES trowel_sites(id),
  request_id TEXT,
  parameters TEXT NOT NULL,
  receipt_json TEXT NOT NULL,
  UNIQUE (site_id, request_id)
);

CREATE TABLE trowel_site_egress (
  origin TEXT PRIMARY KEY NOT NULL,
  lease TEXT NOT NULL,
  available_at INTEGER NOT NULL
);
