-- A private, cancellable instruction from the player, never a claim on a name.
-- The provider binding is the existing non-reversible PSN fingerprint, not a token.
CREATE TABLE player_link_waits (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES dzn_fair_accounts(user_id) ON DELETE CASCADE,
  discord_id TEXT NOT NULL,
  linked_server_id TEXT NOT NULL REFERENCES linked_servers(id) ON DELETE CASCADE,
  provider_key TEXT NOT NULL,
  handle TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  next_check_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, linked_server_id)
);
CREATE INDEX player_wait_due ON player_link_waits(next_check_at, id);
CREATE INDEX player_wait_server ON player_link_waits(linked_server_id);
CREATE INDEX player_wait_name ON player_profiles(linked_server_id, lower(trim(player_name)));
CREATE INDEX player_wait_activity ON player_events(linked_server_id, player_id, occurred_at)
  WHERE event_type IN ('playerlist_entry','player_connected');
