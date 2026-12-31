-- One global budget for successful public snapshot reads by /dzn-find.
-- Failed or over-budget attempts are not represented as new rows.
CREATE TABLE discord_find_budget (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  day_key TEXT NOT NULL,
  day_used INTEGER NOT NULL CHECK (day_used >= 0),
  hour_key TEXT NOT NULL,
  hour_used INTEGER NOT NULL CHECK (hour_used >= 0),
  registration_locked INTEGER NOT NULL DEFAULT 0 CHECK (registration_locked IN (0, 1))
);

INSERT INTO discord_find_budget (id, day_key, day_used, hour_key, hour_used)
VALUES (1, '', 0, '', 0);
