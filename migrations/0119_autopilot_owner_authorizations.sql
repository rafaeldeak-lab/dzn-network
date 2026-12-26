-- Owner decisions are separate from GitHub reviews and cannot publish a PR.
CREATE TABLE IF NOT EXISTS autopilot_owner_authorizations (
  id TEXT PRIMARY KEY,
  owner_discord_id TEXT NOT NULL,
  pull_request_number INTEGER NOT NULL CHECK (pull_request_number > 0),
  base_sha TEXT NOT NULL CHECK (length(base_sha) = 40),
  head_sha TEXT NOT NULL CHECK (length(head_sha) = 40),
  state TEXT NOT NULL CHECK (state IN ('authorized', 'revoked', 'consumed', 'expired')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  finalized_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS autopilot_owner_one_active_candidate
  ON autopilot_owner_authorizations (pull_request_number, base_sha, head_sha) WHERE state = 'authorized';
