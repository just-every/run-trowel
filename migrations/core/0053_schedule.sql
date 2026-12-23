-- One row, written by the first run of the schedule after this update.
CREATE TABLE tw_schedule (
  id INTEGER PRIMARY KEY CHECK (id=1),
  -- The run that last took the hourly work.
  hour_at INTEGER NOT NULL DEFAULT 0,
  -- When the mails about requests were last looked after, and the last restore they know of.
  mail_at INTEGER NOT NULL DEFAULT 0,
  restored TEXT
) STRICT;
