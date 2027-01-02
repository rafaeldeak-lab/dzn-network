-- Dedicated opt-in destinations and durable state for server health alerts.
-- No existing server, account, billing, statistics, or Discord records change.
CREATE TABLE discord_server_health_alerts (
  server_id TEXT PRIMARY KEY NOT NULL REFERENCES linked_servers(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  revision TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE discord_server_health_alert_state (
  server_id TEXT PRIMARY KEY NOT NULL REFERENCES linked_servers(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  last_state TEXT NOT NULL CHECK (last_state IN ('online', 'offline')),
  evidence_at TEXT NOT NULL,
  delivery_state TEXT NOT NULL CHECK (delivery_state IN ('baseline', 'claimed', 'sent', 'failed', 'uncertain')),
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_discord_server_health_alerts_enabled ON discord_server_health_alerts(enabled, server_id);

-- One row only: duplicate or replayed ticks must not trigger another scan.
CREATE TABLE discord_server_health_alert_budget (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  month TEXT NOT NULL,
  last_slot TEXT NOT NULL,
  checks INTEGER NOT NULL CHECK (checks BETWEEN 1 AND 2976),
  cursor_server_id TEXT NOT NULL DEFAULT ''
);
