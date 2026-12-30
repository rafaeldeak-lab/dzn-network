-- Opt-in browser subscriptions only. Logout automatically revokes this session.
CREATE TABLE dzn_comms_push_devices (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint_hash TEXT NOT NULL UNIQUE,
  subscription_ciphertext TEXT NOT NULL,
  muted INTEGER NOT NULL DEFAULT 0 CHECK (muted IN (0,1)),
  quiet_rooms TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(quiet_rooms))
);
CREATE INDEX idx_comms_push_recipient ON dzn_comms_push_devices(user_id, muted);
