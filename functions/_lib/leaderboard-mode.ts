import { LISTING_ALIASES, SERVER_MODES, type ListingCategory } from "../../lib/server-modes";

export type LeaderboardMode = "all" | ListingCategory;

// Match the server board's category precedence, including legacy type-only rows.
// Only fixed listing constants produce SQL literals. A request can select a
// clause, never supply its contents. Apply it before grouping and pagination.
export const leaderboardCategorySql = "COALESCE(NULLIF(linked_servers.server_category, ''), NULLIF(linked_servers.server_type, ''), linked_servers.server_mode, '')";
const compact = `lower(replace(replace(replace(replace(${leaderboardCategorySql}, ' ', ''), '/', ''), '-', ''), '_', ''))`;
const clauses = new Map<LeaderboardMode, string>();
for (const { value } of SERVER_MODES) {
  const names = [value, ...Object.keys(LISTING_ALIASES).filter(key => LISTING_ALIASES[key] === value)];
  if (value === "pvp") names.push("player_versus_player");
  if (value === "pve") names.push("player_versus_environment");
  const keys = new Set(names.map(key => key.replaceAll("_", "")));
  const terms = Array.from(keys, key => `'${key.replaceAll("'", "''")}'`).join(", ");
  clauses.set(value, `AND ${compact} IN (${terms})`);
}

export function leaderboardModeSql(mode: LeaderboardMode) {
  return mode === "all" ? "" : clauses.get(mode) ?? "AND 0";
}
