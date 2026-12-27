// Rankings use positive evidence only. All deaths remain in the ADM totals.
// kill_events contains credited PvP (including a confirmed delayed kill).
// An earlier hit, an uncredited death or a "bled out" line cannot award a kill.
export const RANKED_DEATH_EVENTS = `
  SELECT linked_server_id, victim_id, victim_name, occurred_at, created_at
  FROM kill_events WHERE victim_name IS NOT NULL
  UNION ALL
  SELECT linked_server_id, player_id, player_name, occurred_at, created_at
  FROM player_events WHERE event_type = 'player_suicide'
`;

export const RANKED_DEATHS_SQL = `(
  (SELECT COUNT(*) FROM kill_events k WHERE k.linked_server_id = linked_servers.id AND k.victim_name IS NOT NULL)
  + (SELECT COUNT(*) FROM player_events suicide WHERE suicide.linked_server_id = linked_servers.id AND suicide.event_type = 'player_suicide')
)`;

// Aggregate by the same server + player key as the kill leaderboard. Grouping
// once avoids a full victim search for every profile on metric leaderboards.
export const PLAYER_RANKED_DEATHS_JOIN = `
  LEFT JOIN (
    SELECT linked_server_id, COALESCE(victim_id, lower(victim_name)) AS player_key, COUNT(*) AS deaths
    FROM (${RANKED_DEATH_EVENTS})
    GROUP BY linked_server_id, COALESCE(victim_id, lower(victim_name))
  ) ranked_deaths ON ranked_deaths.linked_server_id = player_profiles.linked_server_id
    AND ranked_deaths.player_key = COALESCE(player_profiles.player_id, lower(player_profiles.player_name))
`;

// A same-player connection immediately after death, without a fresh login
// handshake, is respawn evidence. Keep the event for activity, not points.
// Allow a paired raw cause/summary between the stored death and spawn.
export const NOT_RESPAWN_SQL = `NOT EXISTS (
  SELECT 1 FROM player_events d
  WHERE d.source_service_id = player_events.source_service_id
    AND d.source_adm_file = player_events.source_adm_file
    AND d.source_line_number IN (player_events.source_line_number - 1, player_events.source_line_number - 2)
    AND (d.source_line_number = player_events.source_line_number - 1 OR EXISTS (
      SELECT 1 FROM adm_raw_events cause
      WHERE cause.source_service_id = d.source_service_id AND cause.source_adm_file = d.source_adm_file
        AND cause.source_line_number = d.source_line_number + 1 AND cause.linked_server_id = d.linked_server_id
        AND instr(cause.raw_line, '(id=' || d.player_id || ' ') > 0
        AND (lower(rtrim(cause.raw_line, ' .')) LIKE '%) bled out' OR cause.event_type = 'player_died_stats')
    ))
    AND d.linked_server_id = player_events.linked_server_id
    AND d.player_id = player_events.player_id AND player_events.player_id <> ''
    AND unixepoch(player_events.occurred_at) - unixepoch(d.occurred_at) BETWEEN 0 AND 90
    AND (d.event_type IN ('player_died_stats', 'player_killed_environment', 'player_suicide')
      OR (d.event_type = 'plain_player_state' AND lower(rtrim(d.raw_line, ' .')) LIKE '%) bled out'))
)`;

export const RANKED_JOINS_SQL = `(SELECT COUNT(*) FROM player_events
  WHERE player_events.linked_server_id = linked_servers.id
    AND player_events.event_type = 'player_connected' AND ${NOT_RESPAWN_SQL})`;
