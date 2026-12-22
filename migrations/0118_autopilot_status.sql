-- Separate from job authority: these reports are informational only and can
-- never authorise a job, a merge or a production release.
CREATE TABLE IF NOT EXISTS autopilot_status_reports (
  component TEXT PRIMARY KEY CHECK (component IN ('runner', 'watchdog')),
  state TEXT NOT NULL CHECK (state IN ('ready', 'active', 'blocked')),
  received_at TEXT NOT NULL
);
