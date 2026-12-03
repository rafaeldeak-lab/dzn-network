-- Additive, central-guild weekly stats only. No credentials or raw events.
-- One claim per guild per reporting week, even if its destination changes mid-window.
CREATE TABLE IF NOT EXISTS central_discord_stats_deliveries (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  period_start_utc TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('claimed', 'sent', 'failed', 'uncertain')),
  message_id TEXT,
  reason TEXT,
  claimed_at TEXT NOT NULL,
  completed_at TEXT,
  snapshot_key TEXT NOT NULL,
  PRIMARY KEY (guild_id, period_start_utc),
  CHECK (status <> 'sent' OR message_id IS NOT NULL)
);
