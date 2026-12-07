-- Additive: preserve listing impressions independently of raw reporting history.
-- Capture a stable per-record total and enough lineage to survive removal of an old listing row.
CREATE TABLE IF NOT EXISTS listing_view_totals (
  server_id TEXT PRIMARY KEY NOT NULL,
  views_all_time INTEGER NOT NULL DEFAULT 0 CHECK (views_all_time >= 0),
  service_key TEXT,
  merged_into_server_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_listing_view_totals_service ON listing_view_totals(service_key);
CREATE INDEX IF NOT EXISTS idx_listing_view_totals_merge ON listing_view_totals(merged_into_server_id);

INSERT OR IGNORE INTO listing_view_totals(server_id, views_all_time, service_key, merged_into_server_id)
SELECT s.id,
       (SELECT COUNT(*) FROM promotion_impressions AS i WHERE i.server_id = s.id),
       NULLIF(lower(trim(s.nitrado_service_id)), ''),
       NULLIF(trim(s.merged_into_server_id), '')
FROM linked_servers AS s;

INSERT OR IGNORE INTO listing_view_totals(server_id, views_all_time)
SELECT server_id, COUNT(*) FROM promotion_impressions GROUP BY server_id;

CREATE TRIGGER IF NOT EXISTS listing_view_totals_increment
AFTER INSERT ON promotion_impressions
BEGIN
  INSERT INTO listing_view_totals(server_id, views_all_time)
  VALUES(NEW.server_id, 1)
  ON CONFLICT(server_id) DO UPDATE SET views_all_time = listing_view_totals.views_all_time + 1;
END;

CREATE TRIGGER IF NOT EXISTS listing_view_totals_link_created
AFTER INSERT ON linked_servers
BEGIN
  INSERT INTO listing_view_totals(server_id, service_key, merged_into_server_id)
  VALUES(NEW.id, NULLIF(lower(trim(NEW.nitrado_service_id)), ''), NULLIF(trim(NEW.merged_into_server_id), ''))
  ON CONFLICT(server_id) DO UPDATE SET
    service_key = COALESCE(listing_view_totals.service_key, excluded.service_key),
    merged_into_server_id = excluded.merged_into_server_id;
END;

CREATE TRIGGER IF NOT EXISTS listing_view_totals_link_updated
AFTER UPDATE OF nitrado_service_id, merged_into_server_id ON linked_servers
WHEN OLD.nitrado_service_id IS NOT NEW.nitrado_service_id
  OR OLD.merged_into_server_id IS NOT NEW.merged_into_server_id
BEGIN
  UPDATE listing_view_totals SET
    service_key = COALESCE(service_key, NULLIF(lower(trim(NEW.nitrado_service_id)), '')),
    merged_into_server_id = NULLIF(trim(NEW.merged_into_server_id), '')
  WHERE server_id = NEW.id;
END;
