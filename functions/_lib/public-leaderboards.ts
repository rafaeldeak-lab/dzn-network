import { leaderboardModeSql } from "./leaderboard-mode";
import { listingMode, type ListingCategory } from "../../lib/server-modes";
import { PLAYER_RANKED_DEATHS_JOIN, RANKED_DEATH_EVENTS, RANKED_DEATHS_SQL, RANKED_JOINS_SQL } from "./ranked-deaths";
import { getRankedBuildServers, type PublicBuildLeaderboardRow } from "./build-events";
import { requireDb } from "./db";
import { readPublicProfileLinksByDiscordIds, type PublicProfileLink } from "./player-public-profiles";
import { calculateServerScore, calculateServerScoreBreakdown, rankServers, type ServerScoreBreakdown } from "./server-ranking";
import { normalizeServerCategoryFromRecord } from "./server-categories";
import type { Env } from "./types";
import {
  SERVER_LIFECYCLE_PUBLIC_LIVE_STATUSES,
  serverLifecycleInSql,
  serverLifecycleSqlExpression,
} from "../../lib/server-lifecycle";
import { formatPublicServerName } from "../../lib/public-display-text";

export { calculateServerScore, calculateServerScoreBreakdown };

const MOCK_PLAYER_PREFIXES = ["MockSurvivor", "MockBandit", "MockRunner"];
const PUBLIC_LIFECYCLE_SQL = `${serverLifecycleSqlExpression("linked_servers")} IN (${serverLifecycleInSql(SERVER_LIFECYCLE_PUBLIC_LIVE_STATUSES)})`;

export type PublicLeaderboardPlayer = {
  rank: number;
  player_name: string;
  player_id: null;
  server_name: string;
  server_slug: string | null;
  kills: number;
  deaths: number;
  kd: number | null;
  kd_label: string;
  longest_kill: number;
  last_seen: string | null;
  public_profile_handle?: string | null;
  public_profile_href?: string | null;
  public_profile_avatar_url?: string | null;
  highest_killstreak?: number;
  total_time_alive_seconds?: number;
  headshots?: number;
  favourite_weapon?: string;
  combat_logs_count?: number;
  rage_quits_count?: number;
  spawn_kills_count?: number;
};

export type PublicLeaderboardServer = {
  rank: number;
  server_id: string;
  server_name: string;
  slug: string | null;
  mode: string;
  category: string;
  kills: number;
  deaths: number;
  ranked_deaths?: number;
  kd: number | null;
  kd_label: string;
  longest_kill: number;
  unique_players: number;
  joins: number;
  stats_sync_active: boolean;
  score: number;
  score_label: string;
  score_breakdown: ServerScoreBreakdown | null;
};

export type PublicLongestKill = {
  rank: number;
  player_name: string;
  victim_name: string;
  server_name: string;
  server_slug: string | null;
  weapon: string;
  distance: number;
  occurred_at: string | null;
  player_public_profile_handle?: string | null;
  player_public_profile_href?: string | null;
  player_public_profile_avatar_url?: string | null;
};

export type PublicKillHighlight = Omit<PublicLongestKill, "rank">;

export type { PublicBuildLeaderboardRow };

export type PublicPlayerStatInput = {
  playerName: string | null;
  serverName: string | null;
  serverSlug: string | null;
  kills: number | null;
  deaths: number | null;
  longestKill: number | null;
  lastSeen: string | null;
  discordId?: string | null;
};

type PublicServerStatRow = {
  server_id: string;
  server_name: string | null;
  slug: string | null;
  mode: string | null;
  category: string | null;
  kills: number | null;
  deaths: number | null;
  ranked_deaths: number | null;
  ranked_joins?: number | null;
  unique_players: number | null;
  total_joins: number | null;
  total_disconnects: number | null;
  longest_kill: number | null;
  stats_active: number | null;
  last_activity_at: string | null;
};

export type PublicPlayerKillRow = {
  linked_server_id: string;
  player_key: string;
  player_name: string | null;
  server_name: string | null;
  server_slug: string | null;
  kills: number | null;
  deaths: number | null;
  longest_kill: number | null;
  last_seen: string | null;
  discord_id?: string | null;
};

type PublicPlayerDeathRow = {
  linked_server_id: string;
  player_key: string;
  player_name: string | null;
  server_name: string | null;
  server_slug: string | null;
  deaths: number | null;
  last_seen: string | null;
  discord_id?: string | null;
};

export type PublicLeaderboardMetric =
  | "total_kills"
  | "deaths"
  | "kd_ratio"
  | "highest_killstreak"
  | "longest_kill_distance"
  | "total_survival_time_alive"
  | "headshots"
  | "favourite_weapon"
  | "combat_logs"
  | "rage_quits"
  | "spawn_kills";

export type PublicTelemetryLeaderboardRow = PublicLeaderboardPlayer & {
  metric: PublicLeaderboardMetric;
  metric_value: number | string | null;
  metric_label: string;
};

export type PublicLeaderboardsOptions = {
  full?: boolean;
  metric?: string | null;
  mode?: string | null;
  page?: number;
  pageSize?: number;
  directory?: string | null;
};

export type PublicLeaderboardDirectory = "servers" | "players";

// Public browsing is intentionally capped so a single directory response remains quick to load and cache.
export const PUBLIC_LEADERBOARD_DIRECTORY_CAP = 250;

export type PublicLongestKillRow = {
  player_key?: string | null;
  player_name: string | null;
  victim_name: string | null;
  server_name: string | null;
  server_slug: string | null;
  weapon: string | null;
  distance: number | null;
  occurred_at: string | null;
  created_at?: string | null;
  discord_id?: string | null;
};

type PublicServerLookupRow = {
  id: string;
  public_slug: string | null;
  server_name: string | null;
  nitrado_service_name: string | null;
  guild_name: string | null;
};

export async function getPublicLeaderboardsPayload(env: Env, viewerLoggedIn = true, options: PublicLeaderboardsOptions = {}) {
  if (!env.DB) return applyLeaderboardsAccess(emptyPublicLeaderboards(), viewerLoggedIn);

  await ensurePublicLeaderboardSchema(env);
  const requestOptions = normalizePublicLeaderboardOptions(options);
  if (requestOptions.directory) {
    return getPublicLeaderboardDirectoryPayload(env, viewerLoggedIn, requestOptions);
  }
  const limit = requestOptions.full ? requestOptions.pageSize : 10;
  const offset = requestOptions.full ? (requestOptions.page - 1) * requestOptions.pageSize : 0;
  const selectedMetric = normalizeLeaderboardMetric(requestOptions.metric);

  // Guest responses expose only the first three server rows. Do not query the
  // player, kill and build boards that applyLeaderboardsAccess would discard.
  if (!viewerLoggedIn) {
    const topServers = await getRankedPublicServers(env, limit, requestOptions.mode);
    return applyLeaderboardsAccess({ ...emptyPublicLeaderboards(requestOptions), top_servers: topServers }, false);
  }

  const [topServers, topPlayers, killSummary, buildLeaderboard, playerLeaderboards] = await Promise.all([
    getRankedPublicServers(env, limit, requestOptions.mode),
    getTopPlayers(env, limit, undefined, offset, requestOptions.mode),
    getLongestKillSummary(env, limit, requestOptions.mode),
    getRankedBuildServers(env, limit, requestOptions.mode),
    getAllTelemetryLeaderboards(env, limit, offset, requestOptions.mode),
  ]);

  return applyLeaderboardsAccess({
    ok: true,
    full: requestOptions.full,
    leaderboard_limit: limit,
    page: requestOptions.full ? requestOptions.page : 1,
    page_size: limit,
    selected_metric: selectedMetric,
    top_servers: topServers,
    top_players: topPlayers,
    best_overall_kill: killSummary.bestOverallKill,
    latest_kill: killSummary.latestKill,
    personal_best_kills: killSummary.personalBestKills,
    longest_kills: killSummary.personalBestKills,
    build_leaderboard: buildLeaderboard,
    player_leaderboards: playerLeaderboards,
    selected_metric_leaderboard: playerLeaderboards[selectedMetric],
    updated_at: new Date().toISOString(),
  }, viewerLoggedIn);
}

async function getPublicLeaderboardDirectoryPayload(
  env: Env,
  viewerLoggedIn: boolean,
  options: ReturnType<typeof normalizePublicLeaderboardOptions>,
) {
  const directory = options.directory;
  const [topServers, topPlayers] = await Promise.all([
    directory === "servers"
      ? getRankedPublicServers(env, PUBLIC_LEADERBOARD_DIRECTORY_CAP, options.mode)
      : Promise.resolve([] as PublicLeaderboardServer[]),
    directory === "players"
      ? options.mode === "survival" && options.metric === "total_survival_time_alive"
        ? getTelemetryLeaderboard(env, options.metric, PUBLIC_LEADERBOARD_DIRECTORY_CAP, 0, options.mode)
        : getTopPlayers(env, PUBLIC_LEADERBOARD_DIRECTORY_CAP, undefined, 0, options.mode)
      : Promise.resolve([] as PublicLeaderboardPlayer[]),
  ]);
  const directoryRows = directory === "servers" ? topServers : topPlayers;

  return applyLeaderboardsAccess({
    ok: true,
    full: true,
    directory,
    directory_cap: PUBLIC_LEADERBOARD_DIRECTORY_CAP,
    directory_total: directoryRows.length,
    directory_capped: directoryRows.length >= PUBLIC_LEADERBOARD_DIRECTORY_CAP,
    leaderboard_limit: PUBLIC_LEADERBOARD_DIRECTORY_CAP,
    page: 1,
    page_size: PUBLIC_LEADERBOARD_DIRECTORY_CAP,
    selected_metric: options.metric,
    top_servers: topServers,
    top_players: topPlayers,
    best_overall_kill: null,
    latest_kill: null,
    personal_best_kills: [],
    longest_kills: [],
    build_leaderboard: [],
    player_leaderboards: emptyTelemetryLeaderboards(),
    selected_metric_leaderboard: [],
    updated_at: new Date().toISOString(),
  }, viewerLoggedIn);
}

export async function getPublicServerLeaderboardPayload(env: Env, options: { serverId?: string | null; slug?: string | null; limit?: number }, viewerLoggedIn = true) {
  if (!env.DB) {
    return applyServerLeaderboardAccess({ ok: true, players: [], updated_at: new Date().toISOString() }, viewerLoggedIn);
  }

  await ensurePublicLeaderboardSchema(env);

  const linkedServerId = options.serverId ?? (options.slug ? await resolvePublicLinkedServerId(env, options.slug) : null);
  if (!linkedServerId) {
    return applyServerLeaderboardAccess({ ok: true, players: [], updated_at: new Date().toISOString() }, viewerLoggedIn);
  }

  // Server profile leaderboards must be scoped by the resolved linked_server_id.
  // Omit linkedServerId only on global leaderboard/homepage surfaces.
  const players = await getTopPlayers(env, options.limit ?? 10, linkedServerId);
  return applyServerLeaderboardAccess({
    ok: true,
    players,
    updated_at: new Date().toISOString(),
  }, viewerLoggedIn);
}

export async function getPublicServerLeaderboardById(env: Env, linkedServerId: string, limit = 5) {
  if (!env.DB) return [];
  await ensurePublicLeaderboardSchema(env);
  return getTopPlayers(env, limit, linkedServerId);
}

export async function getServerSurvivalLeaderboard(env: Env, linkedServerId: string) {
  if (!env.DB || !linkedServerId) return [];
  return getTelemetryLeaderboard(env, "total_survival_time_alive", 10, 0, "survival", true, linkedServerId);
}

async function ensurePublicLeaderboardSchema(env: Env) {
  void env;
}

export async function getRankedPublicServers(env: Env, limit: number, mode: PublicLeaderboardMode = "all") {
  const db = requireDb(env);
  const result = await db
    .prepare(
      `SELECT
        linked_servers.id AS server_id,
        COALESCE(NULLIF(linked_servers.display_name, ''), NULLIF(linked_servers.hostname, ''), linked_servers.server_name, linked_servers.nitrado_service_name) AS server_name,
        linked_servers.public_slug AS slug,
        COALESCE(NULLIF(linked_servers.server_mode, ''), NULLIF(linked_servers.server_type, ''), linked_servers.server_category, 'UNKNOWN') AS mode,
        COALESCE(NULLIF(linked_servers.server_category, ''), NULLIF(linked_servers.server_type, ''), linked_servers.server_mode, 'UNKNOWN') AS category,
        (SELECT COUNT(*) FROM kill_events WHERE kill_events.linked_server_id = linked_servers.id) AS kills,
        (
          (SELECT COUNT(*) FROM kill_events WHERE kill_events.linked_server_id = linked_servers.id AND kill_events.victim_name IS NOT NULL)
          + (SELECT COUNT(*) FROM player_events WHERE player_events.linked_server_id = linked_servers.id AND player_events.event_type IN ('player_suicide', 'player_killed_environment', 'player_died_stats'))
        ) AS deaths,
        ${RANKED_DEATHS_SQL} AS ranked_deaths,
        ${RANKED_JOINS_SQL} AS ranked_joins,
        (SELECT COUNT(*) FROM player_profiles WHERE player_profiles.linked_server_id = linked_servers.id) AS unique_players,
        (SELECT COUNT(*) FROM player_events WHERE player_events.linked_server_id = linked_servers.id AND player_events.event_type = 'player_connected') AS total_joins,
        (SELECT COUNT(*) FROM player_events WHERE player_events.linked_server_id = linked_servers.id AND player_events.event_type = 'player_disconnected') AS total_disconnects,
        COALESCE((SELECT MAX(distance) FROM kill_events WHERE kill_events.linked_server_id = linked_servers.id), 0) AS longest_kill,
        CASE
          WHEN EXISTS (SELECT 1 FROM kill_events WHERE kill_events.linked_server_id = linked_servers.id LIMIT 1)
            OR EXISTS (SELECT 1 FROM player_events WHERE player_events.linked_server_id = linked_servers.id LIMIT 1)
            OR EXISTS (SELECT 1 FROM player_profiles WHERE player_profiles.linked_server_id = linked_servers.id LIMIT 1)
            OR lower(COALESCE(adm_sync_state.last_sync_status, '')) IN ('completed', 'idle', 'no_new_lines', 'no_supported_events')
            OR EXISTS (
              SELECT 1
              FROM sync_runs
              WHERE sync_runs.linked_server_id = linked_servers.id
                AND lower(sync_runs.status) IN ('completed', 'idle', 'no_new_lines', 'no_supported_events')
              LIMIT 1
            )
          THEN 1 ELSE 0
        END AS stats_active,
        COALESCE(
          server_stats.last_event_at,
          (
            SELECT MAX(COALESCE(kill_events.occurred_at, kill_events.created_at))
            FROM kill_events
            WHERE kill_events.linked_server_id = linked_servers.id
          ),
          linked_servers.updated_at,
          linked_servers.created_at
        ) AS last_activity_at
       FROM linked_servers
       LEFT JOIN server_stats ON server_stats.linked_server_id = linked_servers.id
       LEFT JOIN adm_sync_state ON adm_sync_state.linked_server_id = linked_servers.id
       WHERE lower(linked_servers.status) = 'live'
         AND ${PUBLIC_LIFECYCLE_SQL}
         AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
       LIMIT 500`,
    )
    .all<PublicServerStatRow>();

  const candidates = (result.results ?? []).map((row) => {
    const kills = numberOrZero(row.kills);
    const deaths = numberOrZero(row.deaths);
    const longestKill = numberOrZero(row.longest_kill);
    const uniquePlayers = numberOrZero(row.unique_players);
    const joins = numberOrZero(row.total_joins);
    const statsSyncActive = Number(row.stats_active) === 1;
    const rankedDeaths = numberOrZero(row.ranked_deaths);
    const kd = calculateKd(kills, rankedDeaths);
    return {
      rankedDeaths,
      rankedJoins: numberOrZero(row.ranked_joins),
      id: row.server_id,
      server_id: row.server_id,
      server_name: formatPublicServerName(row.server_name, "Unnamed DZN Server"),
      slug: row.slug,
      mode: listingMode(row.category)?.type ?? normalizeMode(row.mode),
      category: normalizeServerCategoryFromRecord({ server_category: row.category }) ?? normalizeMode(row.category),
      kills,
      deaths,
      kd: kd.value,
      kd_label: kd.label,
      longest_kill: longestKill,
      unique_players: uniquePlayers,
      joins,
      statsSyncActive,
      stats_sync_active: statsSyncActive,
      lastActivityAt: row.last_activity_at,
      longestKill,
      uniquePlayers,
    };
  });

  const rankedServers = rankServers(candidates, 500).map((server) => {
    return {
      rank: server.rank,
      server_id: server.server_id,
      server_name: server.server_name,
      slug: server.slug,
      mode: server.mode,
      category: server.category,
      kills: server.kills,
      deaths: server.deaths,
      ranked_deaths: server.rankedDeaths,
      kd: server.kd,
      kd_label: server.kd_label,
      longest_kill: server.longest_kill,
      unique_players: server.unique_players,
      joins: server.joins,
      stats_sync_active: server.stats_sync_active,
      score: server.score,
      score_label: server.score_label,
      score_breakdown: server.score_breakdown,
    } satisfies PublicLeaderboardServer;
  });
  return filterRankedPublicServersByMode(rankedServers, mode, limit);
}

export type PublicLeaderboardMode = "all" | ListingCategory;

export function filterRankedPublicServersByMode(servers: PublicLeaderboardServer[], mode: PublicLeaderboardMode, limit: number) {
  const queryLimit = Math.max(1, Math.min(Math.trunc(limit) || 10, 500));
  return servers.filter((server) => matchesPublicLeaderboardMode(server.category, mode)).slice(0, queryLimit);
}

async function getTopPlayers(env: Env, limit: number, linkedServerId?: string, offset = 0, mode: PublicLeaderboardMode = "all", includeVerifiedLinks = true): Promise<PublicLeaderboardPlayer[]> {
  const db = requireDb(env);
  const serverFilter = linkedServerId ? "AND kill_events.linked_server_id = ?" : "";
  const queryLimit = Math.max(1, Math.min(Math.trunc(limit) || 10, 500));
  const queryOffset = Math.max(0, Math.trunc(offset) || 0);

  try {
    const killStatement = db.prepare(
      `SELECT
          kill_events.linked_server_id,
          COALESCE(kill_events.killer_id, lower(kill_events.killer_name)) AS player_key,
          MAX(kill_events.killer_name) AS player_name,
          COALESCE(NULLIF(linked_servers.display_name, ''), NULLIF(linked_servers.hostname, ''), linked_servers.server_name, linked_servers.nitrado_service_name) AS server_name,
          linked_servers.public_slug AS server_slug,
          COUNT(*) AS kills,
          COALESCE(death_stats.deaths, 0) AS deaths,
          MAX(COALESCE(kill_events.distance, 0)) AS longest_kill,
          MAX(COALESCE(kill_events.occurred_at, kill_events.created_at)) AS last_seen,
          ${playerProfileDiscordLookupSql("kill_events", "killer_id", includeVerifiedLinks)} AS discord_id
         FROM kill_events
         INNER JOIN linked_servers ON linked_servers.id = kill_events.linked_server_id
         LEFT JOIN (
           SELECT
             death_events.linked_server_id,
             COALESCE(death_events.victim_id, lower(death_events.victim_name)) AS player_key,
             COUNT(*) AS deaths
            FROM (${RANKED_DEATH_EVENTS}) AS death_events
            WHERE death_events.victim_name IS NOT NULL
              AND ${mockNameFilterSql("death_events.victim_name")}
            GROUP BY death_events.linked_server_id, COALESCE(death_events.victim_id, lower(death_events.victim_name))
         ) AS death_stats
           ON death_stats.linked_server_id = kill_events.linked_server_id
          AND death_stats.player_key = COALESCE(kill_events.killer_id, lower(kill_events.killer_name))
         WHERE lower(linked_servers.status) = 'live'
           AND ${PUBLIC_LIFECYCLE_SQL}
           ${leaderboardModeSql(mode)}
           AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
           AND kill_events.killer_name IS NOT NULL
           AND ${mockNameFilterSql("kill_events.killer_name")}
           ${serverFilter}
         GROUP BY kill_events.linked_server_id, COALESCE(kill_events.killer_id, lower(kill_events.killer_name)), linked_servers.public_slug
         ORDER BY kills DESC, longest_kill DESC, last_seen DESC
         LIMIT ? OFFSET ?`,
    );
    const killRows = linkedServerId
      ? await killStatement.bind(linkedServerId, queryLimit, queryOffset).all<PublicPlayerKillRow>()
      : await killStatement.bind(queryLimit, queryOffset).all<PublicPlayerKillRow>();

    const deathStatement = db.prepare(
      `SELECT
          kill_events.linked_server_id,
          COALESCE(kill_events.victim_id, lower(kill_events.victim_name)) AS player_key,
          MAX(kill_events.victim_name) AS player_name,
          COALESCE(NULLIF(linked_servers.display_name, ''), NULLIF(linked_servers.hostname, ''), linked_servers.server_name, linked_servers.nitrado_service_name) AS server_name,
          linked_servers.public_slug AS server_slug,
          COUNT(*) AS deaths,
          MAX(COALESCE(kill_events.occurred_at, kill_events.created_at)) AS last_seen,
          ${playerProfileDiscordLookupSql("kill_events", "victim_id", includeVerifiedLinks)} AS discord_id
         FROM (${RANKED_DEATH_EVENTS}) AS kill_events
         INNER JOIN linked_servers ON linked_servers.id = kill_events.linked_server_id
         WHERE lower(linked_servers.status) = 'live'
           AND ${PUBLIC_LIFECYCLE_SQL}
           ${leaderboardModeSql(mode)}
           AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
           AND kill_events.victim_name IS NOT NULL
           AND ${mockNameFilterSql("kill_events.victim_name")}
           ${serverFilter}
         GROUP BY kill_events.linked_server_id, player_key, linked_servers.public_slug
         ORDER BY deaths DESC, last_seen DESC
         LIMIT ? OFFSET ?`,
    );
    const deathRows = linkedServerId
      ? await deathStatement.bind(linkedServerId, queryLimit, queryOffset).all<PublicPlayerDeathRow>()
      : await deathStatement.bind(queryLimit, queryOffset).all<PublicPlayerDeathRow>();

    const mergedPlayers = mergePublicPlayerRows(killRows.results ?? [], deathRows.results ?? []);
    const publicProfileLinksByDiscordId = await readPublicProfileLinksByDiscordIds(env, mergedPlayers.map((player) => player.discordId));
    return rankPublicPlayers(mergedPlayers, queryLimit, publicProfileLinksByDiscordId);
  } catch (error) {
    if (includeVerifiedLinks && isMissingVerifiedIdentityLinkTable(error)) return getTopPlayers(env, limit, linkedServerId, offset, mode, false);
    throw error;
  }
}

async function getLongestKillSummary(env: Env, limit: number, mode: PublicLeaderboardMode, includeVerifiedLinks = true): Promise<{
  bestOverallKill: PublicKillHighlight | null;
  latestKill: PublicKillHighlight | null;
  personalBestKills: PublicLongestKill[];
}> {
  const db = requireDb(env);
  try {
    const distanceResult = await db
      .prepare(
        `WITH selected_kills AS MATERIALIZED (
         SELECT
          COALESCE(kill_events.killer_id, lower(kill_events.killer_name)) AS player_key,
          kill_events.linked_server_id,
          kill_events.killer_id,
          kill_events.killer_name AS player_name,
          kill_events.victim_name,
          COALESCE(NULLIF(linked_servers.display_name, ''), NULLIF(linked_servers.hostname, ''), linked_servers.server_name, linked_servers.nitrado_service_name) AS server_name,
          linked_servers.public_slug AS server_slug,
          kill_events.weapon,
          kill_events.distance,
          COALESCE(kill_events.occurred_at, kill_events.created_at) AS occurred_at,
          kill_events.created_at
         FROM kill_events
         INNER JOIN linked_servers ON linked_servers.id = kill_events.linked_server_id
         WHERE lower(linked_servers.status) = 'live'
           AND ${PUBLIC_LIFECYCLE_SQL}
           ${leaderboardModeSql(mode)}
           AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
           AND kill_events.killer_name IS NOT NULL
           AND kill_events.victim_name IS NOT NULL
           AND COALESCE(kill_events.distance, 0) > 0
           AND ${mockNameFilterSql("kill_events.killer_name")}
           AND ${mockNameFilterSql("kill_events.victim_name")}
         ORDER BY kill_events.distance DESC, occurred_at DESC
         LIMIT ?
        )
        SELECT kill_events.player_key, kill_events.player_name, kill_events.victim_name,
          kill_events.server_name, kill_events.server_slug, kill_events.weapon, kill_events.distance,
          kill_events.occurred_at, kill_events.created_at,
          ${playerProfileDiscordLookupSql("kill_events", "killer_id", includeVerifiedLinks)} AS discord_id
        FROM selected_kills AS kill_events
        ORDER BY kill_events.distance DESC, kill_events.occurred_at DESC`,
      )
      .bind(Math.max(limit * 8, 100))
      .all<PublicLongestKillRow>();

    const latestKill = await db
      .prepare(
        `WITH selected_kills AS MATERIALIZED (
         SELECT
          COALESCE(kill_events.killer_id, lower(kill_events.killer_name)) AS player_key,
          kill_events.linked_server_id,
          kill_events.killer_id,
          kill_events.killer_name AS player_name,
          kill_events.victim_name,
          COALESCE(NULLIF(linked_servers.display_name, ''), NULLIF(linked_servers.hostname, ''), linked_servers.server_name, linked_servers.nitrado_service_name) AS server_name,
          linked_servers.public_slug AS server_slug,
          kill_events.weapon,
          kill_events.distance,
          COALESCE(kill_events.occurred_at, kill_events.created_at) AS occurred_at,
          kill_events.created_at
         FROM kill_events
         INNER JOIN linked_servers ON linked_servers.id = kill_events.linked_server_id
         WHERE lower(linked_servers.status) = 'live'
           AND ${PUBLIC_LIFECYCLE_SQL}
           ${leaderboardModeSql(mode)}
           AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
           AND kill_events.killer_name IS NOT NULL
           AND kill_events.victim_name IS NOT NULL
           AND ${mockNameFilterSql("kill_events.killer_name")}
           AND ${mockNameFilterSql("kill_events.victim_name")}
         ORDER BY datetime(COALESCE(kill_events.occurred_at, kill_events.created_at)) DESC, kill_events.created_at DESC
         LIMIT 1
        )
        SELECT kill_events.player_key, kill_events.player_name, kill_events.victim_name,
          kill_events.server_name, kill_events.server_slug, kill_events.weapon, kill_events.distance,
          kill_events.occurred_at, kill_events.created_at,
          ${playerProfileDiscordLookupSql("kill_events", "killer_id", includeVerifiedLinks)} AS discord_id
        FROM selected_kills AS kill_events`,
      )
      .first<PublicLongestKillRow>();

    const rows = distanceResult.results ?? [];
    const publicProfileLinksByDiscordId = await readPublicProfileLinksByDiscordIds(env, [
      ...rows.map((row) => row.discord_id),
      latestKill?.discord_id,
    ]);
    const bestOverall = rows[0] ? toKillHighlight(rows[0], publicProfileLinksByDiscordId) : null;
    return {
      bestOverallKill: bestOverall,
      latestKill: latestKill ? toKillHighlight(latestKill, publicProfileLinksByDiscordId) : null,
      personalBestKills: rankLongestKills(rows, limit, publicProfileLinksByDiscordId),
    };
  } catch (error) {
    if (includeVerifiedLinks && isMissingVerifiedIdentityLinkTable(error)) return getLongestKillSummary(env, limit, mode, false);
    throw error;
  }
}

export function mergePublicPlayerRows(kills: PublicPlayerKillRow[], deaths: PublicPlayerDeathRow[]) {
  const players = new Map<string, PublicPlayerStatInput>();

  function key(row: { linked_server_id: string; player_key: string | null; player_name: string | null }) {
    return `${row.linked_server_id}:${row.player_key || row.player_name?.toLowerCase() || "unknown"}`;
  }

  for (const row of kills) {
    const id = key(row);
    players.set(id, {
      playerName: row.player_name,
      serverName: row.server_name,
      serverSlug: row.server_slug,
      kills: numberOrZero(row.kills),
      deaths: numberOrZero(row.deaths),
      longestKill: numberOrZero(row.longest_kill),
      lastSeen: row.last_seen,
      discordId: row.discord_id ?? null,
    });
  }

  for (const row of deaths) {
    const id = key(row);
    const existing = players.get(id);
    if (existing) {
      existing.deaths = numberOrZero(row.deaths);
      existing.lastSeen = latestDateString(existing.lastSeen, row.last_seen);
      existing.discordId = existing.discordId ?? row.discord_id ?? null;
    } else {
      players.set(id, {
        playerName: row.player_name,
        serverName: row.server_name,
        serverSlug: row.server_slug,
        kills: 0,
        deaths: numberOrZero(row.deaths),
        longestKill: 0,
        lastSeen: row.last_seen,
        discordId: row.discord_id ?? null,
      });
    }
  }

  return [...players.values()];
}

export function rankPublicPlayers(
  players: PublicPlayerStatInput[],
  limit = 50,
  publicProfileLinksByDiscordId: ReadonlyMap<string, PublicProfileLink> = new Map(),
) {
  return players
    .filter((player) => Boolean(player.playerName) && (numberOrZero(player.kills) > 0 || numberOrZero(player.deaths) > 0))
    .sort((a, b) => {
      const killsDiff = numberOrZero(b.kills) - numberOrZero(a.kills);
      if (killsDiff) return killsDiff;
      const kdDiff = (calculateKd(numberOrZero(b.kills), numberOrZero(b.deaths)).value ?? -1) - (calculateKd(numberOrZero(a.kills), numberOrZero(a.deaths)).value ?? -1);
      if (kdDiff) return kdDiff;
      const longestDiff = numberOrZero(b.longestKill) - numberOrZero(a.longestKill);
      if (longestDiff) return longestDiff;
      return dateValue(b.lastSeen) - dateValue(a.lastSeen);
    })
    .slice(0, limit)
    .map((player, index) => {
      const kills = numberOrZero(player.kills);
      const deaths = numberOrZero(player.deaths);
      const kd = calculateKd(kills, deaths);
      const publicProfile = player.discordId ? publicProfileLinksByDiscordId.get(player.discordId) : null;
      return {
        rank: index + 1,
        player_name: player.playerName ?? "Unknown Player",
        player_id: null,
        server_name: formatPublicServerName(player.serverName, "Unnamed DZN Server"),
        server_slug: player.serverSlug ?? null,
        kills,
        deaths,
        kd: kd.value,
        kd_label: kd.label,
        longest_kill: roundOne(numberOrZero(player.longestKill)),
        last_seen: player.lastSeen ?? null,
        public_profile_handle: publicProfile?.handle ?? null,
        public_profile_href: publicProfile?.href ?? null,
        public_profile_avatar_url: publicProfile?.avatar_url ?? null,
      } satisfies PublicLeaderboardPlayer;
    });
}

export function rankLongestKills(
  rows: PublicLongestKillRow[],
  limit = 50,
  publicProfileLinksByDiscordId: ReadonlyMap<string, PublicProfileLink> = new Map(),
) {
  const seenKillers = new Set<string>();
  const personalBests: PublicLongestKillRow[] = [];

  for (const row of rows
    .filter((row) => numberOrZero(row.distance) > 0)
    .sort((a, b) => {
      const distanceDiff = numberOrZero(b.distance) - numberOrZero(a.distance);
      if (distanceDiff) return distanceDiff;
      return dateValue(b.occurred_at) - dateValue(a.occurred_at);
    })) {
    const playerKey = row.player_key || row.player_name?.toLowerCase() || `unknown:${personalBests.length}`;
    if (seenKillers.has(playerKey)) continue;
    seenKillers.add(playerKey);
    personalBests.push(row);
    if (personalBests.length >= limit) break;
  }

  return personalBests
    .slice(0, limit)
    .map((row, index) => ({
      rank: index + 1,
      player_name: row.player_name ?? "Unknown Player",
      victim_name: row.victim_name ?? "Unknown Player",
      server_name: formatPublicServerName(row.server_name, "Unnamed DZN Server"),
      server_slug: row.server_slug ?? null,
      weapon: row.weapon ?? "Unknown weapon",
      distance: roundOne(numberOrZero(row.distance)),
      occurred_at: row.occurred_at ?? null,
      player_public_profile_handle: row.discord_id ? publicProfileLinksByDiscordId.get(row.discord_id)?.handle ?? null : null,
      player_public_profile_href: row.discord_id ? publicProfileLinksByDiscordId.get(row.discord_id)?.href ?? null : null,
      player_public_profile_avatar_url: row.discord_id ? publicProfileLinksByDiscordId.get(row.discord_id)?.avatar_url ?? null : null,
    } satisfies PublicLongestKill));
}

export function selectLatestKill(rows: PublicLongestKillRow[]) {
  const row = [...rows]
    .filter((item) => item.player_name && item.victim_name)
    .sort((a, b) => dateValue(b.occurred_at ?? b.created_at ?? null) - dateValue(a.occurred_at ?? a.created_at ?? null))[0];
  return row ? toKillHighlight(row) : null;
}

const PUBLIC_LEADERBOARD_METRICS: Record<PublicLeaderboardMetric, {
  orderExpression: string;
  valueExpression: string;
  label: string;
}> = {
  total_kills: {
    orderExpression: "COALESCE(player_profiles.kills, 0)",
    valueExpression: "COALESCE(player_profiles.kills, 0)",
    label: "Total Kills",
  },
  deaths: {
    orderExpression: "COALESCE(player_profiles.deaths, 0)",
    valueExpression: "COALESCE(player_profiles.deaths, 0)",
    label: "Deaths",
  },
  kd_ratio: {
    orderExpression: "CASE WHEN COALESCE(ranked_deaths.deaths, 0) = 0 THEN COALESCE(player_profiles.kills, 0) ELSE CAST(COALESCE(player_profiles.kills, 0) AS REAL) / COALESCE(ranked_deaths.deaths, 1) END",
    valueExpression: "CASE WHEN COALESCE(ranked_deaths.deaths, 0) = 0 THEN COALESCE(player_profiles.kills, 0) ELSE CAST(COALESCE(player_profiles.kills, 0) AS REAL) / COALESCE(ranked_deaths.deaths, 1) END",
    label: "K/D Ratio",
  },
  highest_killstreak: {
    orderExpression: "COALESCE(player_profiles.highest_killstreak, 0)",
    valueExpression: "COALESCE(player_profiles.highest_killstreak, 0)",
    label: "Highest Killstreak",
  },
  longest_kill_distance: {
    orderExpression: "COALESCE(player_profiles.longest_kill_distance, 0)",
    valueExpression: "COALESCE(player_profiles.longest_kill_distance, 0)",
    label: "Longest Kill",
  },
  total_survival_time_alive: {
    orderExpression: "COALESCE(player_profiles.total_time_alive_seconds, 0)",
    valueExpression: "COALESCE(player_profiles.total_time_alive_seconds, 0)",
    label: "Survival Time",
  },
  headshots: {
    orderExpression: "COALESCE(player_profiles.headshots, 0)",
    valueExpression: "COALESCE(player_profiles.headshots, 0)",
    label: "Headshots",
  },
  favourite_weapon: {
    orderExpression: "COALESCE(player_profiles.kills, 0)",
    valueExpression: "COALESCE(NULLIF(player_profiles.favourite_weapon, ''), 'Unknown')",
    label: "Favourite Weapon",
  },
  combat_logs: {
    orderExpression: "COALESCE(player_profiles.combat_logs_count, 0)",
    valueExpression: "COALESCE(player_profiles.combat_logs_count, 0)",
    label: "Combat Logs",
  },
  rage_quits: {
    orderExpression: "COALESCE(player_profiles.rage_quits_count, 0)",
    valueExpression: "COALESCE(player_profiles.rage_quits_count, 0)",
    label: "Rage Quits",
  },
  spawn_kills: {
    orderExpression: "COALESCE(player_profiles.spawn_kills_count, 0)",
    valueExpression: "COALESCE(player_profiles.spawn_kills_count, 0)",
    label: "Spawn Kills",
  },
};

export function normalizeLeaderboardMetric(value: unknown): PublicLeaderboardMetric {
  const text = typeof value === "string" ? value.trim().toLowerCase().replace(/[-\s]+/g, "_") : "";
  if (text === "kills") return "total_kills";
  if (text === "kd" || text === "k_d" || text === "kdr") return "kd_ratio";
  if (text === "killstreak") return "highest_killstreak";
  if (text === "longest_kill") return "longest_kill_distance";
  if (text === "survival_time" || text === "time_alive") return "total_survival_time_alive";
  if (text === "favorite_weapon") return "favourite_weapon";
  if (text === "combat_logging") return "combat_logs";
  if (text === "rage_quitting") return "rage_quits";
  if (text === "spawn_killing") return "spawn_kills";
  return isPublicLeaderboardMetric(text) ? text : "total_kills";
}

export function normalizePublicLeaderboardOptions(options: PublicLeaderboardsOptions = {}) {
  const directory = normalizePublicLeaderboardDirectory(options.directory);
  const full = directory !== null || options.full === true;
  const page = directory ? 1 : full ? Math.max(1, Math.trunc(Number(options.page ?? 1)) || 1) : 1;
  const pageSize = directory
    ? PUBLIC_LEADERBOARD_DIRECTORY_CAP
    : full
    ? Math.max(1, Math.min(Math.trunc(Number(options.pageSize ?? 100)) || 100, 500))
    : 10;
  return {
    full,
    ...(directory ? { directory } : {}),
    metric: normalizeLeaderboardMetric(options.metric),
    mode: normalizePublicLeaderboardMode(options.mode),
    page,
    pageSize,
  };
}

export function normalizePublicLeaderboardDirectory(value: unknown): PublicLeaderboardDirectory | null {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  return normalized === "servers" || normalized === "players" ? normalized : null;
}

export function normalizePublicLeaderboardMode(value: unknown): PublicLeaderboardMode {
  return listingMode(value)?.value ?? "all";
}

function matchesPublicLeaderboardMode(mode: string, filter: PublicLeaderboardMode) {
  return filter === "all" || listingMode(mode)?.value === filter;
}

async function getAllTelemetryLeaderboards(env: Env, limit: number, offset: number, mode: PublicLeaderboardMode) {
  const metrics = Object.keys(PUBLIC_LEADERBOARD_METRICS) as PublicLeaderboardMetric[];
  const entries: Array<readonly [PublicLeaderboardMetric, PublicTelemetryLeaderboardRow[]]> = new Array(metrics.length);
  let next = 0;
  let failed = false;
  // Bound concurrent D1 work while preserving metric and player ordering.
  await Promise.all(Array.from({ length: Math.min(2, metrics.length) }, async () => {
    while (!failed && next < metrics.length) {
      const index = next++;
      const metric = metrics[index];
      try {
        entries[index] = [metric, await getTelemetryLeaderboard(env, metric, limit, offset, mode)];
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }));
  return Object.fromEntries(entries) as Record<PublicLeaderboardMetric, PublicTelemetryLeaderboardRow[]>;
}

async function getTelemetryLeaderboard(env: Env, metric: PublicLeaderboardMetric, limit: number, offset = 0, mode: PublicLeaderboardMode = "all", includeVerifiedLinks = true, linkedServerId?: string): Promise<PublicTelemetryLeaderboardRow[]> {
  const db = requireDb(env);
  const mapping = PUBLIC_LEADERBOARD_METRICS[metric];
  const queryLimit = Math.max(1, Math.min(Math.trunc(limit) || 10, 500));
  const queryOffset = Math.max(0, Math.trunc(offset) || 0);
  let result: D1Result<{
    player_name: string | null;
    player_id: string | null;
    discord_id: string | null;
    server_name: string | null;
    server_slug: string | null;
    kills: number | null;
    deaths: number | null;
    ranked_deaths: number | null;
    longest_kill: number | null;
    highest_killstreak: number | null;
    total_time_alive_seconds: number | null;
    headshots: number | null;
    favourite_weapon: string | null;
    combat_logs_count: number | null;
    rage_quits_count: number | null;
    spawn_kills_count: number | null;
    last_seen: string | null;
    metric_value: number | string | null;
  }>;
  try {
    result = await db
      .prepare(
        `SELECT
          player_profiles.player_name,
          player_profiles.player_id,
          ${playerProfileDiscordColumnSql(includeVerifiedLinks)} AS discord_id,
          COALESCE(NULLIF(linked_servers.display_name, ''), NULLIF(linked_servers.hostname, ''), linked_servers.server_name, linked_servers.nitrado_service_name) AS server_name,
          linked_servers.public_slug AS server_slug,
          COALESCE(player_profiles.kills, 0) AS kills,
          COALESCE(player_profiles.deaths, 0) AS deaths,
          COALESCE(ranked_deaths.deaths, 0) AS ranked_deaths,
          COALESCE(player_profiles.longest_kill_distance, 0) AS longest_kill,
          COALESCE(player_profiles.highest_killstreak, 0) AS highest_killstreak,
          COALESCE(player_profiles.total_time_alive_seconds, 0) AS total_time_alive_seconds,
          COALESCE(player_profiles.headshots, 0) AS headshots,
          COALESCE(NULLIF(player_profiles.favourite_weapon, ''), 'Unknown') AS favourite_weapon,
          COALESCE(player_profiles.combat_logs_count, 0) AS combat_logs_count,
          COALESCE(player_profiles.rage_quits_count, 0) AS rage_quits_count,
          COALESCE(player_profiles.spawn_kills_count, 0) AS spawn_kills_count,
          player_profiles.last_seen_at AS last_seen,
          ${mapping.valueExpression} AS metric_value
         FROM player_profiles
         ${PLAYER_RANKED_DEATHS_JOIN}
         INNER JOIN linked_servers ON linked_servers.id = player_profiles.linked_server_id
         WHERE lower(linked_servers.status) = 'live'
           AND ${PUBLIC_LIFECYCLE_SQL}
           ${leaderboardModeSql(mode)}
           AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
           AND player_profiles.player_name IS NOT NULL
           ${linkedServerId ? "AND player_profiles.linked_server_id = ?" : ""}
           ${metric === "total_survival_time_alive" ? "AND player_profiles.total_time_alive_seconds > 0" : ""}
           AND ${mockNameFilterSql("player_profiles.player_name")}
         ORDER BY ${mapping.orderExpression} DESC, COALESCE(player_profiles.kills, 0) DESC, datetime(COALESCE(player_profiles.last_seen_at, player_profiles.updated_at, player_profiles.created_at)) DESC, player_profiles.id
         LIMIT ? OFFSET ?`,
      )
      .bind(...(linkedServerId ? [linkedServerId] : []), queryLimit, queryOffset)
      .all<{
        player_name: string | null;
        player_id: string | null;
        discord_id: string | null;
        server_name: string | null;
        server_slug: string | null;
        kills: number | null;
        deaths: number | null;
        ranked_deaths: number | null;
        longest_kill: number | null;
        highest_killstreak: number | null;
        total_time_alive_seconds: number | null;
        headshots: number | null;
        favourite_weapon: string | null;
        combat_logs_count: number | null;
        rage_quits_count: number | null;
        spawn_kills_count: number | null;
        last_seen: string | null;
        metric_value: number | string | null;
      }>();
  } catch (error) {
    if (includeVerifiedLinks && isMissingVerifiedIdentityLinkTable(error)) return getTelemetryLeaderboard(env, metric, limit, offset, mode, false, linkedServerId);
    throw error;
  }

  const rows = result.results ?? [];
  const publicProfileLinksByDiscordId = await readPublicProfileLinksByDiscordIds(env, rows.map((row) => row.discord_id));

  return rows.map((row, index) => {
    const kills = numberOrZero(row.kills);
    const deaths = numberOrZero(row.deaths);
    const kd = calculateKd(kills, numberOrZero(row.ranked_deaths));
    const metricValue = normalizeMetricValue(metric, row.metric_value);
    const publicProfile = row.discord_id ? publicProfileLinksByDiscordId.get(row.discord_id) : null;
    return {
      rank: queryOffset + index + 1,
      player_name: row.player_name ?? "Unknown Player",
      player_id: null,
      server_name: formatPublicServerName(row.server_name, "Unnamed DZN Server"),
      server_slug: row.server_slug ?? null,
      kills,
      deaths,
      kd: kd.value,
      kd_label: kd.label,
      longest_kill: roundOne(numberOrZero(row.longest_kill)),
      last_seen: row.last_seen ?? null,
      highest_killstreak: numberOrZero(row.highest_killstreak),
      total_time_alive_seconds: numberOrZero(row.total_time_alive_seconds),
      headshots: numberOrZero(row.headshots),
      favourite_weapon: row.favourite_weapon ?? "Unknown",
      combat_logs_count: numberOrZero(row.combat_logs_count),
      rage_quits_count: numberOrZero(row.rage_quits_count),
      spawn_kills_count: numberOrZero(row.spawn_kills_count),
      public_profile_handle: publicProfile?.handle ?? null,
      public_profile_href: publicProfile?.href ?? null,
      public_profile_avatar_url: publicProfile?.avatar_url ?? null,
      metric,
      metric_value: metricValue,
      metric_label: formatMetricLabel(metric, metricValue),
    } satisfies PublicTelemetryLeaderboardRow;
  });
}

function normalizeMetricValue(metric: PublicLeaderboardMetric, value: number | string | null) {
  if (metric === "favourite_weapon") return typeof value === "string" && value.trim() ? value.trim() : "Unknown";
  if (metric === "kd_ratio") return roundTwo(numberOrZero(value));
  if (metric === "longest_kill_distance") return roundOne(numberOrZero(value));
  return numberOrZero(value);
}

function formatMetricLabel(metric: PublicLeaderboardMetric, value: number | string | null) {
  if (metric === "favourite_weapon") return String(value ?? "Unknown");
  if (metric === "kd_ratio") return numberOrZero(value).toFixed(2);
  if (metric === "longest_kill_distance") return `${roundOne(numberOrZero(value)).toFixed(1)}m`;
  if (metric === "total_survival_time_alive") return formatDuration(numberOrZero(value));
  return String(numberOrZero(value));
}

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.trunc(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function isPublicLeaderboardMetric(value: string): value is PublicLeaderboardMetric {
  return Object.prototype.hasOwnProperty.call(PUBLIC_LEADERBOARD_METRICS, value);
}

function toKillHighlight(
  row: PublicLongestKillRow,
  publicProfileLinksByDiscordId: ReadonlyMap<string, PublicProfileLink> = new Map(),
): PublicKillHighlight {
  const publicProfile = row.discord_id ? publicProfileLinksByDiscordId.get(row.discord_id) : null;
  return {
    player_name: row.player_name ?? "Unknown Player",
    victim_name: row.victim_name ?? "Unknown Player",
    server_name: formatPublicServerName(row.server_name, "Unnamed DZN Server"),
    server_slug: row.server_slug ?? null,
    weapon: row.weapon ?? "Unknown weapon",
    distance: roundOne(numberOrZero(row.distance)),
    occurred_at: row.occurred_at ?? row.created_at ?? null,
    player_public_profile_handle: publicProfile?.handle ?? null,
    player_public_profile_href: publicProfile?.href ?? null,
    player_public_profile_avatar_url: publicProfile?.avatar_url ?? null,
  };
}

export function calculateKd(kills: number, deaths: number) {
  const safeKills = numberOrZero(kills);
  const safeDeaths = numberOrZero(deaths);
  if (safeKills === 0 && safeDeaths === 0) return { value: null, label: "Awaiting data" };
  if (safeKills > 0 && safeDeaths === 0) return { value: safeKills, label: "Flawless" };
  const value = safeDeaths > 0 ? roundTwo(safeKills / safeDeaths) : 0;
  return { value, label: value.toFixed(2) };
}

async function resolvePublicLinkedServerId(env: Env, slug: string) {
  const db = requireDb(env);
  const rows = await db
    .prepare(
      `SELECT
        linked_servers.id,
        linked_servers.public_slug,
        COALESCE(NULLIF(linked_servers.display_name, ''), NULLIF(linked_servers.hostname, ''), linked_servers.server_name, linked_servers.nitrado_service_name) AS server_name,
        linked_servers.nitrado_service_name,
        discord_guilds.name AS guild_name
       FROM linked_servers
       LEFT JOIN discord_guilds ON discord_guilds.id = linked_servers.discord_guild_id
       WHERE lower(linked_servers.status) = 'live'
         AND ${PUBLIC_LIFECYCLE_SQL}
         AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
       LIMIT 500`,
    )
    .all<PublicServerLookupRow>();

  const normalized = sanitizeSlug(slug);
  if (!normalized) return null;

  const exactPublicSlugMatch = (rows.results ?? []).find((row) => sanitizeSlug(row.public_slug) === normalized);
  if (exactPublicSlugMatch) return exactPublicSlugMatch.id;

  for (const row of rows.results ?? []) {
    if (publicSlugCandidates(row.public_slug, row.server_name, row.nitrado_service_name, row.guild_name).has(normalized)) {
      return row.id;
    }
  }

  return null;
}

function publicSlugCandidates(...values: Array<string | null>) {
  const candidates = new Set<string>();
  for (const value of values) {
    for (const candidate of slugCandidates(value)) candidates.add(candidate);
  }
  return candidates;
}

function slugCandidates(value: string | null) {
  if (!value) return [];
  const normalized = value.trim().toLowerCase();
  const compact = normalized.replace(/[^a-z0-9]/g, "").slice(0, 90);
  const hyphenated = normalized.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 90);
  const preservedHyphen = normalized.replace(/[^a-z0-9-]/g, "").slice(0, 90);
  return Array.from(new Set([compact, hyphenated, preservedHyphen].filter(Boolean)));
}

function sanitizeSlug(value: string | null) {
  if (!value) return null;
  const slug = value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 90);
  return slug || null;
}

function playerProfileDiscordLookupSql(eventTable: "kill_events", playerIdColumn: string, includeVerifiedLinks: boolean) {
  if (!includeVerifiedLinks) {
    return `(
      SELECT player_profiles.discord_id
      FROM player_profiles
      WHERE player_profiles.linked_server_id = ${eventTable}.linked_server_id
        AND player_profiles.discord_id IS NOT NULL
        AND trim(player_profiles.discord_id) != ''
        AND ${eventTable}.${playerIdColumn} IS NOT NULL
        AND player_profiles.player_id = ${eventTable}.${playerIdColumn}
      ORDER BY datetime(COALESCE(player_profiles.last_seen_at, player_profiles.updated_at, player_profiles.created_at)) DESC
      LIMIT 1
    )`;
  }

  return `(
    SELECT COALESCE(NULLIF(trim(player_profiles.discord_id), ''), NULLIF(trim(player_game_identity_links.discord_id), ''))
    FROM player_profiles
    LEFT JOIN player_game_identity_links
      ON player_game_identity_links.linked_server_id = player_profiles.linked_server_id
      AND player_game_identity_links.player_profile_id = player_profiles.id
      AND player_game_identity_links.player_id = player_profiles.player_id
      AND player_game_identity_links.status = 'active'
      AND player_game_identity_links.revoked_at IS NULL
    WHERE player_profiles.linked_server_id = ${eventTable}.linked_server_id
      AND ${eventTable}.${playerIdColumn} IS NOT NULL
      AND player_profiles.player_id = ${eventTable}.${playerIdColumn}
      AND (
        (player_profiles.discord_id IS NOT NULL AND trim(player_profiles.discord_id) != '')
        OR (player_game_identity_links.discord_id IS NOT NULL AND trim(player_game_identity_links.discord_id) != '')
      )
    ORDER BY datetime(COALESCE(player_profiles.last_seen_at, player_profiles.updated_at, player_profiles.created_at)) DESC
    LIMIT 1
  )`;
}

function playerProfileDiscordColumnSql(includeVerifiedLinks: boolean) {
  if (!includeVerifiedLinks) return "player_profiles.discord_id";

  return `COALESCE(
    NULLIF(trim(player_profiles.discord_id), ''),
    (
      SELECT NULLIF(trim(player_game_identity_links.discord_id), '')
      FROM player_game_identity_links
      WHERE player_game_identity_links.linked_server_id = player_profiles.linked_server_id
        AND player_game_identity_links.player_profile_id = player_profiles.id
        AND player_game_identity_links.player_id = player_profiles.player_id
        AND player_game_identity_links.status = 'active'
        AND player_game_identity_links.revoked_at IS NULL
      LIMIT 1
    )
  )`;
}

function isMissingVerifiedIdentityLinkTable(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /player_game_identity_links/i.test(message) && /no such table|not found|does not exist/i.test(message);
}

function normalizeMode(value: string | null) {
  const mode = (value ?? "UNKNOWN").replace(/_/g, " ").trim().toUpperCase();
  return mode || "UNKNOWN";
}

function mockNameFilterSql(column: string) {
  return `(${column} IS NULL OR (${MOCK_PLAYER_PREFIXES.map((prefix) => `${column} NOT LIKE '${prefix}%'`).join(" AND ")}))`;
}

function latestDateString(a: string | null, b: string | null) {
  return dateValue(a) >= dateValue(b) ? a : b;
}

function dateValue(value: string | null) {
  if (!value) return 0;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function numberOrZero(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : Number(value ?? 0) || 0;
}

function roundOne(value: number) {
  return Math.round(numberOrZero(value) * 10) / 10;
}

function roundTwo(value: number) {
  return Math.round(numberOrZero(value) * 100) / 100;
}

export function applyLeaderboardsAccess<T extends {
  top_servers: PublicLeaderboardServer[];
  top_players: PublicLeaderboardPlayer[];
  best_overall_kill: PublicKillHighlight | null;
  latest_kill: PublicKillHighlight | null;
  personal_best_kills: PublicLongestKill[];
  longest_kills: PublicLongestKill[];
  build_leaderboard: PublicBuildLeaderboardRow[];
  player_leaderboards?: Record<PublicLeaderboardMetric, PublicTelemetryLeaderboardRow[]>;
  selected_metric_leaderboard?: PublicTelemetryLeaderboardRow[];
}>(payload: T, viewerLoggedIn: boolean): T & {
  access_level: "full" | "preview";
  is_locked: boolean;
  locked_reason: string | null;
} {
  if (viewerLoggedIn) {
    return {
      ...payload,
      access_level: "full",
      is_locked: false,
      locked_reason: null,
    };
  }

  return {
    ...payload,
    top_servers: payload.top_servers.slice(0, 3).map((server) => ({
      ...server,
      score_breakdown: null,
    })),
    top_players: [],
    best_overall_kill: null,
    latest_kill: null,
    personal_best_kills: [],
    longest_kills: [],
    build_leaderboard: [],
    player_leaderboards: emptyTelemetryLeaderboards(),
    selected_metric_leaderboard: [],
    access_level: "preview",
    is_locked: true,
    locked_reason: "Log in with Discord to unlock full leaderboards.",
  };
}

export function applyServerLeaderboardAccess<T extends { players: PublicLeaderboardPlayer[] }>(payload: T, viewerLoggedIn: boolean): T & {
  access_level: "full" | "preview";
  is_locked: boolean;
  locked_reason: string | null;
} {
  if (viewerLoggedIn) {
    return {
      ...payload,
      access_level: "full",
      is_locked: false,
      locked_reason: null,
    };
  }

  return {
    ...payload,
    players: [],
    access_level: "preview",
    is_locked: true,
    locked_reason: "Log in with Discord to unlock this server leaderboard.",
  };
}

export function emptyPublicLeaderboards(options: PublicLeaderboardsOptions = {}) {
  const requestOptions = normalizePublicLeaderboardOptions(options);
  const limit = requestOptions.full ? requestOptions.pageSize : 10;
  return {
    ok: true,
    full: requestOptions.full,
    ...(requestOptions.directory
      ? {
        directory: requestOptions.directory,
        directory_cap: PUBLIC_LEADERBOARD_DIRECTORY_CAP,
        directory_total: 0,
        directory_capped: false,
      }
      : {}),
    leaderboard_limit: limit,
    page: requestOptions.full ? requestOptions.page : 1,
    page_size: limit,
    selected_metric: requestOptions.metric,
    top_servers: [],
    top_players: [],
    best_overall_kill: null,
    latest_kill: null,
    personal_best_kills: [],
    longest_kills: [],
    build_leaderboard: [],
    player_leaderboards: emptyTelemetryLeaderboards(),
    selected_metric_leaderboard: [],
    updated_at: new Date().toISOString(),
  };
}

function emptyTelemetryLeaderboards() {
  const empty = {} as Record<PublicLeaderboardMetric, PublicTelemetryLeaderboardRow[]>;
  for (const metric of Object.keys(PUBLIC_LEADERBOARD_METRICS) as PublicLeaderboardMetric[]) {
    empty[metric] = [];
  }
  return empty;
}
