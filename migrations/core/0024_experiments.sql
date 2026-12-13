CREATE TABLE tw_experiments (
  id TEXT PRIMARY KEY NOT NULL,
  url TEXT NOT NULL,
  config TEXT NOT NULL,
  prepared TEXT NOT NULL,
  started TEXT,
  finished TEXT,
  CHECK (finished IS NULL OR started IS NOT NULL)
);

CREATE UNIQUE INDEX tw_experiments_running_url ON tw_experiments(url)
  WHERE started IS NOT NULL AND finished IS NULL;

CREATE TABLE tw_experiment_routes (
  url TEXT PRIMARY KEY NOT NULL,
  experiment_id TEXT NOT NULL REFERENCES tw_experiments(id)
);

CREATE TRIGGER tw_experiments_route_on_start
AFTER UPDATE OF started ON tw_experiments
WHEN OLD.started IS NULL AND NEW.started IS NOT NULL
BEGIN
  INSERT INTO tw_experiment_routes(url, experiment_id) VALUES(NEW.url, NEW.id)
  ON CONFLICT(url) DO UPDATE SET experiment_id = excluded.experiment_id;
END;

CREATE TABLE tw_experiment_assignments (
  experiment_id TEXT NOT NULL REFERENCES tw_experiments(id),
  id TEXT NOT NULL,
  arm TEXT NOT NULL CHECK (arm IN ('control', 'treatment')),
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (experiment_id, id)
);

CREATE TABLE tw_experiment_visits (
  experiment_id TEXT NOT NULL,
  id TEXT NOT NULL,
  assignment_id TEXT NOT NULL,
  exposed_at INTEGER,
  goal_receipt TEXT,
  PRIMARY KEY (experiment_id, id),
  UNIQUE (experiment_id, goal_receipt),
  FOREIGN KEY (experiment_id, assignment_id)
    REFERENCES tw_experiment_assignments(experiment_id, id),
  CHECK (goal_receipt IS NULL OR exposed_at IS NOT NULL)
);

CREATE INDEX tw_experiment_visits_assignment
  ON tw_experiment_visits(experiment_id, assignment_id);
