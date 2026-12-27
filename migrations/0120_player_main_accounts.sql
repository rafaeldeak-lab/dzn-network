-- A declaration is private. Only existing, reviewed game links can grant stats.
CREATE TABLE player_main_accounts (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  discord_id TEXT NOT NULL UNIQUE REFERENCES users(discord_id) ON DELETE CASCADE,
  main_name TEXT NOT NULL CHECK(length(trim(main_name)) BETWEEN 1 AND 64),
  declared_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_main_profile_discord ON player_profiles(discord_id, player_id) WHERE discord_id IS NOT NULL;
CREATE INDEX idx_main_identity_player ON player_game_identity_links(player_id, discord_id) WHERE status = 'active' AND revoked_at IS NULL;
CREATE INDEX idx_main_pending_discord ON player_game_identity_claims(discord_id, player_id) WHERE status = 'pending';
