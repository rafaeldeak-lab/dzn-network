import { readLifetimeListingViews } from "../../_lib/listing-views";
import { requireDb } from "../../_lib/db";
import { json, methodNotAllowed } from "../../_lib/http";
import { publicCacheHeaders } from "../../_lib/performance";
import { readPublicServerCanonicalEvidence } from "../../_lib/public-server-canonical";
import {
  PUBLIC_CURRENT_PLAYERS_SQL,
  PUBLIC_MAX_PLAYERS_SQL,
  PUBLIC_PLAYER_COUNT_CHECKED_AT_SQL,
  PUBLIC_PLAYER_COUNT_STATUS_SQL,
} from "../../_lib/player-counts";
import type { Env, PagesFunction } from "../../_lib/types";
import { normalizeListingPlanKey } from "../../../lib/billing/plans";
import {
  SERVER_LIFECYCLE_PUBLIC_LIVE_STATUSES,
  serverLifecycleInSql,
  serverLifecycleSqlExpression,
} from "../../../lib/server-lifecycle";
import { formatPublicServerName } from "../../../lib/public-display-text";
import { matchesPublicServerDirectoryMode, normalizePublicServerDirectoryMode } from "../../../lib/public-server-directory-modes";
import { RAIL_BLOCK } from "../../../lib/server-rail-pages";

type RailRow = {
  geo_source?: string | null;
  geo_city?: string | null;
  geo_country?: string | null;
  platform?: string | null;
  map_name?: string | null;
  server_status?: string | null;
  server_status_confirmed_at?: string | null;
  player_count_last_checked_at?: string | null;
  last_processed_file?: string | null;
  id: string;
  nitrado_service_id: string | null;
  public_slug: string | null;
  server_name: string | null;
  server_type: string | null;
  guild_icon_url: string | null;
  current_players: number | null;
  max_players: number | null;
  player_count_status: string | null;
  average_rating: number | null;
  review_count: number | null;
  plan_key: string | null;
  subscription_status: string | null;
  last_bumped_at: string | null;
  rail_priority_at: string | null;
  updated_at: string | null;
  created_at: string | null;
  adm_logs_found: number | null;
  adm_sync_status: string | null;
  total_kills: number | null;
  unique_players: number | null;
  latest_success_sync_status: string | null;
};

export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "GET") return methodNotAllowed();
  const headers = publicCacheHeaders({ maxAge: 15, staleWhileRevalidate: 45 });
  headers.set("x-dzn-cache-policy", "s-maxage=15; stale-while-revalidate=45");

  if (!env.DB) {
    return json({ ok: true, items: [], generated_at: new Date().toISOString(), stale: true }, { headers });
  }

  try {
    const rows = await queryServerRail(env);
    const canonicalRows = await hydrateDuplicateCanonicalEvidence(env, rows);
    const params = new URL(request.url).searchParams;
    const listings = dedupeRailRows(canonicalRows);
    // Leave the original priority projection intact for existing clients. The
    // paged feed must keep its order through bumps, plan changes and refreshes.
    const mode = normalizePublicServerDirectoryMode(params.get("mode")) ?? "All";
    const slugs = new Set<string>();
    const ordered = params.has("block") ? listings
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      .filter((row) => {
        const slug = row.public_slug?.trim().toLowerCase();
        if (!slug || slugs.has(slug) || !matchesPublicServerDirectoryMode(row.server_type, mode)) return false;
        slugs.add(slug);
        return true;
      }) : listings;
    const requested = Number(params.get("block"));
    const block = Number.isSafeInteger(requested) && requested >= 0 && requested * RAIL_BLOCK < ordered.length ? requested : 0;
    const displayRows = ordered.slice(block * RAIL_BLOCK, (block + 1) * RAIL_BLOCK);
    const viewCounts = await readLifetimeListingViews(env, displayRows.map(({ id }) => id));
    return json({
      ok: true,
      items: displayRows.map((row) => toRailItem(row, viewCounts)),
      total: ordered.length,
      block,
      generated_at: new Date().toISOString(),
    }, { headers });
  } catch (error) {
    console.warn("DZN SERVER RAIL FALLBACK", error instanceof Error ? error.message : "unknown error");
    return json({ ok: true, items: [], generated_at: new Date().toISOString(), stale: true }, { headers });
  }
};

// Keep map eligibility, listing identity and player counts in sync with the public rail.
// Return every canonical listing, independent of the rail's current page.
export async function readMapListings(env: Env) {
  const rows = await queryServerRail(env, true);
  return dedupeRailRows(await hydrateDuplicateCanonicalEvidence(env, rows));
}

async function queryServerRail(env: Env, forMap = false) {
  const db = requireDb(env);
  const lifecycleStatusSql = serverLifecycleSqlExpression("linked_servers");
  const result = await db.prepare(
    `SELECT
       linked_servers.id,
       linked_servers.nitrado_service_id,
       linked_servers.public_slug,
       ${forMap ? `linked_servers.geo_source, linked_servers.geo_city, linked_servers.geo_country,
       linked_servers.platform, linked_servers.map_name, linked_servers.server_status,
       dzn_server_status_evidence.server_status_confirmed_at, adm_sync_state.last_processed_file,
       ${PUBLIC_PLAYER_COUNT_CHECKED_AT_SQL} AS player_count_last_checked_at,` : ""}
       COALESCE(NULLIF(linked_servers.display_name, ''), NULLIF(linked_servers.hostname, ''), linked_servers.server_name, linked_servers.nitrado_service_name) AS server_name,
       COALESCE(NULLIF(linked_servers.server_category, ''), NULLIF(linked_servers.server_type, ''), linked_servers.server_mode) AS server_type,
       ${forMap ? "" : "discord_guilds.icon_url AS guild_icon_url,"}
       ${PUBLIC_CURRENT_PLAYERS_SQL} AS current_players,
       COALESCE(${PUBLIC_MAX_PLAYERS_SQL}, linked_servers.max_players, linked_servers.player_slots) AS max_players,
       ${PUBLIC_PLAYER_COUNT_STATUS_SQL} AS player_count_status,
       ${forMap ? "" : `review_summary.average_rating,
       COALESCE(review_summary.review_count, 0) AS review_count,`}
       COALESCE(server_subscriptions.plan_key, 'free') AS plan_key,
       server_subscriptions.status AS subscription_status,
       server_advertising_state.last_bumped_at,
       COALESCE(server_advertising_state.last_bumped_at, linked_servers.public_listing_updated_at, linked_servers.updated_at, linked_servers.created_at) AS rail_priority_at,
       linked_servers.updated_at,
       linked_servers.created_at,
       onboarding_checks.adm_logs_found,
       adm_sync_state.last_sync_status AS adm_sync_status,
       COALESCE(server_stats.total_kills, 0) AS total_kills,
       COALESCE(server_stats.unique_players, 0) AS unique_players,
       (
           SELECT status
           FROM sync_runs
           WHERE sync_runs.linked_server_id = linked_servers.id
             AND lower(sync_runs.status) IN ('completed', 'idle', 'no_new_lines', 'no_supported_events')
           ${forMap ? "" : "ORDER BY COALESCE(sync_runs.finished_at, sync_runs.started_at, sync_runs.created_at) DESC"}
           LIMIT 1
         ) AS latest_success_sync_status
     FROM linked_servers
     ${forMap ? "LEFT JOIN dzn_server_status_evidence ON dzn_server_status_evidence.server_id = linked_servers.id" : ""}
     ${forMap ? "" : "LEFT JOIN discord_guilds ON discord_guilds.id = linked_servers.discord_guild_id"}
     LEFT JOIN server_public_cache ON server_public_cache.guild_id = linked_servers.guild_id
     LEFT JOIN server_subscriptions ON server_subscriptions.guild_id = linked_servers.guild_id
     LEFT JOIN server_advertising_state ON server_advertising_state.linked_server_id = linked_servers.id
     LEFT JOIN onboarding_checks ON onboarding_checks.linked_server_id = linked_servers.id
     LEFT JOIN adm_sync_state ON adm_sync_state.linked_server_id = linked_servers.id
     LEFT JOIN server_stats ON server_stats.linked_server_id = linked_servers.id
     ${forMap ? "" : `LEFT JOIN (
       SELECT linked_server_id,
              ROUND(AVG(rating), 1) AS average_rating,
              COUNT(*) AS review_count
         FROM server_reviews
        WHERE status = 'approved'
        GROUP BY linked_server_id
     ) AS review_summary ON review_summary.linked_server_id = linked_servers.id`}
     WHERE lower(COALESCE(linked_servers.status, '')) = 'live'
       AND ${lifecycleStatusSql} IN (${serverLifecycleInSql(SERVER_LIFECYCLE_PUBLIC_LIVE_STATUSES)})
       AND lower(COALESCE(linked_servers.listing_visibility, 'public')) != 'hidden'
       AND linked_servers.public_slug IS NOT NULL
       AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
     ORDER BY
       CASE
         WHEN lower(COALESCE(server_subscriptions.status, '')) IN ('active', 'trialing')
          AND lower(COALESCE(server_subscriptions.plan_key, 'free')) NOT IN ('', 'free')
         THEN 0 ELSE 1
       END,
       datetime(COALESCE(server_advertising_state.last_bumped_at, linked_servers.public_listing_updated_at, linked_servers.updated_at, linked_servers.created_at)) DESC,
       linked_servers.id ASC`,
  ).all<RailRow>();
  return result.results ?? [];
}

async function hydrateDuplicateCanonicalEvidence(env: Env, rows: RailRow[]) {
  const serviceCounts = new Map<string, number>();
  for (const row of rows) {
    const serviceId = row.nitrado_service_id?.trim().toLowerCase();
    if (serviceId) serviceCounts.set(serviceId, (serviceCounts.get(serviceId) ?? 0) + 1);
  }

  const duplicateIds = rows
    .filter((row) => {
      const serviceId = row.nitrado_service_id?.trim().toLowerCase();
      return serviceId && (serviceCounts.get(serviceId) ?? 0) > 1;
    })
    .map((row) => row.id);
  if (duplicateIds.length === 0) return rows;

  const evidence = await readPublicServerCanonicalEvidence(requireDb(env), duplicateIds);
  return rows.map((row) => {
    const authoritative = evidence.get(row.id);
    return authoritative
      ? { ...row, total_kills: authoritative.totalKills, unique_players: authoritative.uniquePlayers }
      : row;
  });
}

function dedupeRailRows(rows: RailRow[]) {
  const unique = new Map<string, RailRow>();
  for (const row of rows) {
    const identity = railIdentity(row);
    const existing = unique.get(identity);
    if (!existing || compareCanonicalRows(row, existing) > 0) unique.set(identity, row);
  }
  return [...unique.values()].sort(compareRailPriority);
}

function railIdentity(row: RailRow) {
  return row.nitrado_service_id?.trim()
    ? `service:${row.nitrado_service_id.trim().toLowerCase()}`
    : row.public_slug?.trim()
      ? `slug:${row.public_slug.trim().toLowerCase()}`
      : `id:${row.id.trim().toLowerCase()}`;
}

function compareCanonicalRows(left: RailRow, right: RailRow) {
  const scoreDifference = railCanonicalScore(left) - railCanonicalScore(right);
  if (scoreDifference !== 0) return scoreDifference;
  const updatedDifference = timestampOrZero(left.updated_at) - timestampOrZero(right.updated_at);
  if (updatedDifference !== 0) return updatedDifference;
  return timestampOrZero(left.created_at) - timestampOrZero(right.created_at);
}

function compareRailPriority(left: RailRow, right: RailRow) {
  const paidDifference = Number(isActivePaidRailRow(left)) - Number(isActivePaidRailRow(right));
  if (paidDifference !== 0) return -paidDifference;

  const timeDifference = timestampOrZero(right.rail_priority_at) - timestampOrZero(left.rail_priority_at);
  if (timeDifference !== 0) return timeDifference;
  return left.id.localeCompare(right.id);
}

function isActivePaidRailRow(row: RailRow) {
  const status = String(row.subscription_status ?? "").trim().toLowerCase();
  const plan = String(row.plan_key ?? "free").trim().toLowerCase();
  return ["active", "trialing"].includes(status) && !["", "free"].includes(plan);
}

function timestampOrZero(value: string | null) {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function railCanonicalScore(row: RailRow) {
  return numberOrZero(row.total_kills) * 1000
    + numberOrZero(row.unique_players) * 100
    + (row.public_slug ? 20 : 0)
    + (isSuccessfulAdmSyncStatus(row.latest_success_sync_status) || isSuccessfulAdmSyncStatus(row.adm_sync_status) ? 10 : 0)
    + (Number(row.adm_logs_found) === 1 ? 5 : 0);
}

function isSuccessfulAdmSyncStatus(value: string | null) {
  return ["completed", "idle", "no_new_lines", "no_supported_events"].includes(String(value ?? "").toLowerCase());
}

function numberOrZero(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function toRailItem(row: RailRow, viewCounts: Map<string, number>) {
  const listingPlanKey = normalizeListingPlanKey(row.plan_key, row.subscription_status);
  const playerCountStatus = row.player_count_status ?? "unknown";
  return {
    id: row.id,
    slug: row.public_slug,
    name: formatPublicServerName(row.server_name),
    logoUrl: row.guild_icon_url,
    category: row.server_type ?? "DayZ",
    // A last-seen number is not a live player count. Keep it out of the public
    // response unless the shared status contract confirms it is fresh.
    currentPlayers: playerCountStatus === "fresh" ? numberOrNull(row.current_players) : null,
    maxPlayers: numberOrNull(row.max_players),
    playerCountStatus,
    ratingAverage: numberOrNull(row.average_rating),
    reviewCount: Number(row.review_count ?? 0),
    viewsAllTime: viewCounts.get(row.id) ?? null,
    listingPlanKey,
    isPro: listingPlanKey === "pro",
    lastBumpedAt: row.last_bumped_at,
  };
}

function numberOrNull(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
