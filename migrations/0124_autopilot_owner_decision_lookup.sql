-- Bound the service's lookup to the exact candidate and unexpired decisions.
CREATE INDEX IF NOT EXISTS autopilot_owner_pending_candidate
  ON autopilot_owner_authorizations (base_sha, head_sha, expires_at)
  WHERE state = 'authorized';
