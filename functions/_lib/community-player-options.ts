import { requireDb } from "./db";
import type { Env } from "./types";

const pageSize = 25;

type PlayerOption = {
  handle: string;
  display_name: string | null;
  gamertags: string | null;
  saved: number;
};

// Use public profile eligibility for every option. Only attach gameplay labels
// from the selected server. A revoked link must not fall back to a stale ID.
export async function communityPlayerOptions(env: Env, serverId: string, search: string, page: number) {
  const result = await requireDb(env).prepare(`
    WITH server_players AS (
      SELECT u.id AS user_id, trim(p.player_name) AS tag
      FROM player_game_identity_links l
      JOIN users u ON u.id = l.user_id AND u.discord_id = l.discord_id
      JOIN player_profiles p ON p.id = l.player_profile_id AND p.player_id = l.player_id
        AND p.linked_server_id = l.linked_server_id
      WHERE l.linked_server_id = ?1 AND l.status = 'active' AND l.revoked_at IS NULL
        AND (NULLIF(trim(p.discord_id), '') IS NULL OR p.discord_id = u.discord_id)
      UNION
      SELECT u.id, trim(p.player_name)
      FROM player_profiles p
      JOIN users u ON u.discord_id = p.discord_id
      WHERE p.linked_server_id = ?1 AND NULLIF(trim(p.discord_id), '') IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM player_game_identity_links l
          WHERE l.linked_server_id = p.linked_server_id AND l.player_id = p.player_id
        )
    ), labels AS (
      SELECT user_id, group_concat(tag, ' · ') AS gamertags
      FROM server_players WHERE length(tag) BETWEEN 1 AND 64 GROUP BY user_id
    ), options AS (
      SELECT pp.handle,
        CASE WHEN pref.show_display_name = 1 THEN u.username END AS display_name,
        labels.gamertags,
        CASE WHEN m.id IS NULL THEN 0 ELSE 1 END AS saved
      FROM player_public_profiles pp
      JOIN users u ON u.id = pp.user_id
      JOIN player_profile_privacy_preferences pref ON pref.user_id = u.id
      LEFT JOIN labels ON labels.user_id = u.id AND pref.show_gameplay_summary = 1
      LEFT JOIN server_community_members m ON m.linked_server_id = ?1 AND m.user_id = u.id
      WHERE pp.status = 'active' AND pref.public_profile_enabled = 1
    )
    SELECT handle, display_name, gamertags, saved FROM options
    WHERE ?2 = '' OR instr(lower(handle), lower(?2)) > 0
      OR instr(lower(display_name), lower(?2)) > 0 OR instr(lower(gamertags), lower(?2)) > 0
    ORDER BY gamertags IS NULL, handle
    LIMIT ?3 OFFSET ?4
  `).bind(serverId, search, pageSize + 1, page * pageSize).all<PlayerOption>();
  const rows = result.results ?? [];
  return {
    players: rows.slice(0, pageSize).map(row => ({ ...row, saved: row.saved === 1 })),
    more: rows.length > pageSize,
  };
}
