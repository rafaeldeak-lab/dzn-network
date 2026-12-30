-- Short-lived delivery reservations. No handle, message, Discord ID or token.
CREATE TABLE IF NOT EXISTS player_handle_shares (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  server_id TEXT NOT NULL REFERENCES linked_servers(id) ON DELETE CASCADE,
  attempted_at INTEGER NOT NULL DEFAULT (unixepoch()),
  outcome TEXT NOT NULL DEFAULT 'unknown' CHECK(outcome IN ('unknown','sent','failed')),
  CHECK(sender_id <> owner_id)
);
CREATE INDEX IF NOT EXISTS idx_handle_shares_sender ON player_handle_shares(sender_id,attempted_at DESC);
CREATE INDEX IF NOT EXISTS idx_handle_shares_owner ON player_handle_shares(owner_id,attempted_at DESC);
CREATE INDEX IF NOT EXISTS idx_handle_shares_expiry ON player_handle_shares(attempted_at);
