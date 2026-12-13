CREATE TABLE tw_observations (id TEXT PRIMARY KEY, body TEXT NOT NULL);

CREATE TABLE tw_search_evidence (
  id TEXT PRIMARY KEY, site TEXT NOT NULL, captured TEXT NOT NULL, body TEXT NOT NULL
);
CREATE INDEX tw_search_evidence_site ON tw_search_evidence(site, captured, id);

CREATE TABLE tw_search_watches (id TEXT PRIMARY KEY, site TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX tw_search_watches_site ON tw_search_watches(site, id);

CREATE TABLE tw_answer_panels (id TEXT PRIMARY KEY, site TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX tw_answer_panels_site ON tw_answer_panels(site, id);

CREATE TABLE tw_search_imports (id TEXT PRIMARY KEY, site TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX tw_search_imports_site ON tw_search_imports(site, id);

CREATE TABLE tw_search_runs (
  id TEXT PRIMARY KEY, site TEXT NOT NULL, captured TEXT NOT NULL,
  request TEXT NOT NULL, body TEXT
);
CREATE INDEX tw_search_runs_site ON tw_search_runs(site, captured, id);

CREATE INDEX tw_observations_query ON tw_observations(json_extract(body, '$.query'), id);
