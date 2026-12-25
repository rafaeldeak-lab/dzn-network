import { nitradoStatusLabel } from "../../lib/public-server-status";
import { decryptToken, sha256 } from "./crypto";
import {
  type AutomationSyncServer,
  claimAutomationServerExecution,
  clearStatusCheckLock,
  getAutomationContextForLinkedServer,
  getDueStatusAutomationServers,
  isAutomationServerAccessCurrent,
  markStatusCheckStarted,
  queueDiscordPostUpdatesForGuild,
  recordStatusCheckResult,
  upsertServerPublicCache,
} from "./automation";
import { ensureLinkedServerMetadataColumns, requireDb } from "./db";
import { geolocateServerIp, shouldRefreshServerGeo } from "./geoip";
import { isMockNitrado } from "./mock";
import { parseAdmLine } from "./adm-parser";
import { patchHomeStatsPlayerCountsFromFreshMetadata } from "./player-counts";
import { normalizePlanKey } from "./plans";
import {
  automationBillingEligibilitySql,
  isMissingShowcaseSchema,
  showcaseAutomationEntitlementBindings,
  showcaseAutomationEntitlementCteSql,
} from "./server-showcase-access";
import type { Env } from "./types";
import {
  SERVER_LIFECYCLE_ACTIVE_METADATA_STATUSES,
  serverLifecycleInSql,
  serverLifecycleSqlExpression,
} from "../../lib/server-lifecycle";

const NITRADO_API = "https://api.nitrado.net";
const METADATA_STALE_MS = 2 * 60 * 1000;
const ADM_PLAYERLIST_FALLBACK_FRESH_MS = 30 * 60 * 1000;
export type PlayerCountStatus = "fresh" | "stale" | "unavailable" | "unknown";
export type PlayerCountSource = "nitrado" | "mock_nitrado" | "adm_playerlist";

export type ScheduledMetadataSyncServerResult = {
  linked_server_id: string;
  service_id: string | null;
  server_name: string | null;
  status: "succeeded" | "failed" | "skipped";
  changed: boolean;
  current_players: number | null;
  max_players: number | null;
  player_count_status: PlayerCountStatus;
  player_count_source?: string | null;
  player_count_last_checked_at: string | null;
  metadata_last_checked_at: string | null;
  message: string;
  phase?: string;
};

export type ScheduledMetadataSyncResult = {
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  updated_player_counts: number;
  budget_exhausted?: boolean;
  results: ScheduledMetadataSyncServerResult[];
};

type NitradoLivePlayerCountProbe = {
  currentPlayers: number;
  source: "gameservers_games_players";
  sampledAt: string;
};

type NitradoCurrentPlayerResolution = {
  currentPlayers: number | null;
  source: "gameservers_games_players" | "gameservers_metadata" | "none";
  conflict: boolean;
  liveCurrentPlayers: number | null;
  metadataCurrentPlayers: number | null;
};

export type LinkedServerMetadata = {
  hostname: string | null;
  description: string | null;
  max_players: number | null;
  current_players: number | null;
  ip_address: string | null;
  game_port: number | null;
  query_port: number | null;
  map_name: string | null;
  mission: string | null;
  server_status: string | null;
  is_online: boolean;
  game: string | null;
  platform: string | null;
  server_mode: string;
  server_mode_source: "auto" | "manual";
  raw_metadata: Record<string, unknown>;
  metadata_hash: string;
  metadata_last_checked_at: string;
  player_count_last_checked_at: string;
  player_count_source: PlayerCountSource;
  player_count_status: PlayerCountStatus;
};

type LinkedServerMetadataRow = {
  id: string;
  user_id: string;
  nitrado_service_id: string | null;
  nitrado_service_name: string | null;
  server_name: string | null;
  server_type: string | null;
  tags_json: string | null;
  region: string | null;
  platform: string | null;
  display_name: string | null;
  hostname: string | null;
  max_players: number | null;
  current_players: number | null;
  ip_address: string | null;
  server_status: string | null;
  server_mode: string | null;
  server_mode_source: string | null;
  metadata_hash: string | null;
  metadata_last_checked_at: string | null;
  metadata_last_changed_at: string | null;
  player_count_last_checked_at: string | null;
  player_count_source: string | null;
  player_count_status: string | null;
  geo_latitude: number | null;
  geo_longitude: number | null;
  geo_country: string | null;
  geo_region: string | null;
  geo_city: string | null;
  geo_timezone: string | null;
  geo_source: string | null;
  geo_last_checked_at: string | null;
};

export async function refreshNitradoServerMetadata(
  env: Env,
  options: { linkedServerId: string; userId?: string | null; force?: boolean; softFail?: boolean; skipPublicCacheSideEffects?: boolean },
) {
  const db = requireDb(env);
  await ensureLinkedServerMetadataColumns(env);
  await ensureServerMetadataVersionsTable(env);

  const linkedServer = await getLinkedServerMetadataRow(env, options.linkedServerId, options.userId);
  if (!linkedServer) throw new Error("Linked server not found");
  if (!linkedServer.nitrado_service_id) throw new Error("No Nitrado service selected");

  const now = new Date().toISOString();
  if (!options.force && !isMetadataStale(linkedServer.metadata_last_checked_at)) {
    const geo = await resolveGeoUpdate(linkedServer, linkedServer.ip_address, now);
    if (geo) await updateLinkedServerGeo(db, linkedServer.id, geo, now);
    return {
      ok: true,
      changed: false,
      skipped: true,
      message: "Server metadata is fresh",
      metadata_last_checked_at: linkedServer.metadata_last_checked_at,
      metadata_last_changed_at: linkedServer.metadata_last_changed_at,
      metadata_source: "nitrado",
      player_count_last_checked_at: linkedServer.player_count_last_checked_at,
      player_count_source: linkedServer.player_count_source ?? "nitrado",
      player_count_status: normalizePlayerCountStatus(linkedServer.player_count_status),
      metadata: rowToMetadata(linkedServer),
    };
  }

  let metadata: LinkedServerMetadata;
  try {
    metadata = isMockNitrado(env.MOCK_NITRADO)
      ? await mockMetadata(linkedServer, now)
      : await fetchNitradoServerMetadata(env, linkedServer, now);
  } catch (error) {
    await updatePlayerCountFreshness(db, linkedServer.id, {
      checkedAt: now,
      source: "nitrado",
      status: "unavailable",
    });
    console.log("DZN LIVE PLAYER COUNT AUTO REFRESH READY", {
      linkedServerId: linkedServer.id,
      current_players: linkedServer.current_players,
      max_players: linkedServer.max_players,
      status: "unavailable",
    });
    if (options.softFail) {
      return {
        ok: false,
        changed: false,
        skipped: false,
        message: "Nitrado metadata unavailable; keeping previous live player count",
        metadata_last_checked_at: now,
        metadata_last_changed_at: linkedServer.metadata_last_changed_at,
        metadata_source: "nitrado",
        player_count_last_checked_at: now,
        player_count_source: "nitrado",
        player_count_status: "unavailable" as const,
        metadata: {
          ...rowToMetadata(linkedServer),
          metadata_last_checked_at: now,
          player_count_last_checked_at: now,
          player_count_source: "nitrado",
          player_count_status: "unavailable" as const,
        },
      };
    }
    throw error;
  }
  const metadataSource = isMockNitrado(env.MOCK_NITRADO) ? "mock_nitrado" : "nitrado";
  const geo = await resolveGeoUpdate(linkedServer, metadata.ip_address, now);
  const displayName = firstString(metadata.hostname, linkedServer.nitrado_service_name, linkedServer.server_name) ?? "DayZ Server";
  const changes = buildMetadataChanges(linkedServer, metadata, displayName);
  const changed = changes.length > 0 || linkedServer.metadata_hash !== metadata.metadata_hash;
  const previousHash = linkedServer.metadata_hash;

  const refreshLinkedServer = db
    .prepare(
      `UPDATE linked_servers SET
        display_name = ?,
        hostname = ?,
        description = ?,
        max_players = ?,
        current_players = ?,
        ip_address = ?,
        game_port = ?,
        query_port = ?,
        map_name = ?,
        mission = ?,
        server_status = ?,
        is_online = ?,
        server_mode = ?,
        server_mode_source = ?,
        metadata_hash = ?,
        metadata_last_checked_at = ?,
        metadata_last_changed_at = CASE WHEN ? THEN ? ELSE metadata_last_changed_at END,
        player_count_last_checked_at = ?,
        player_count_source = ?,
        player_count_status = ?,
        raw_metadata_json = ?,
        server_name = CASE WHEN ? IS NOT NULL AND ? != '' THEN ? ELSE server_name END,
        nitrado_service_name = CASE WHEN ? IS NOT NULL AND ? != '' THEN ? ELSE nitrado_service_name END,
        region = COALESCE(?, region),
        player_slots = COALESCE(?, player_slots),
        game = COALESCE(?, game),
        platform = COALESCE(?, platform),
        geo_latitude = CASE WHEN ? THEN ? ELSE geo_latitude END,
        geo_longitude = CASE WHEN ? THEN ? ELSE geo_longitude END,
        geo_country = CASE WHEN ? THEN ? ELSE geo_country END,
        geo_region = CASE WHEN ? THEN ? ELSE geo_region END,
        geo_city = CASE WHEN ? THEN ? ELSE geo_city END,
        geo_timezone = CASE WHEN ? THEN ? ELSE geo_timezone END,
        geo_source = CASE WHEN ? THEN ? ELSE geo_source END,
        geo_last_checked_at = CASE WHEN ? THEN ? ELSE geo_last_checked_at END,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      displayName,
      metadata.hostname,
      metadata.description,
      metadata.max_players,
      metadata.current_players,
      metadata.ip_address,
      metadata.game_port,
      metadata.query_port,
      metadata.map_name,
      metadata.mission,
      metadata.server_status,
      metadata.is_online ? 1 : 0,
      metadata.server_mode,
      metadata.server_mode_source,
      metadata.metadata_hash,
      metadata.metadata_last_checked_at,
      changed ? 1 : 0,
      changed ? metadata.metadata_last_checked_at : null,
      metadata.player_count_last_checked_at,
      metadata.player_count_source,
      metadata.player_count_status,
      JSON.stringify(metadata.raw_metadata),
      displayName,
      displayName,
      displayName,
      displayName,
      displayName,
      displayName,
      metadata.ip_address,
      metadata.max_players,
      metadata.game,
      metadata.platform,
      geo ? 1 : 0,
      geo?.latitude ?? null,
      geo ? 1 : 0,
      geo?.longitude ?? null,
      geo ? 1 : 0,
      geo?.country ?? null,
      geo ? 1 : 0,
      geo?.region ?? null,
      geo ? 1 : 0,
      geo?.city ?? null,
      geo ? 1 : 0,
      geo?.timezone ?? null,
      geo ? 1 : 0,
      geo?.source ?? null,
      geo ? 1 : 0,
      geo ? now : null,
      linkedServer.id,
    );
  // Keep the provider status and the proof that permits its public display in
  // one D1 transaction. A public read cannot combine a later status with an
  // earlier confirmation timestamp, even when an incomplete response arrives.
  const refreshStatusEvidence = metadata.server_status
    ? db
        .prepare(
          `INSERT INTO dzn_server_status_evidence (server_id, server_status_confirmed_at)
           VALUES (?, ?)
           ON CONFLICT(server_id) DO UPDATE SET server_status_confirmed_at = excluded.server_status_confirmed_at`,
        )
        .bind(linkedServer.id, metadata.metadata_last_checked_at)
    : db.prepare("DELETE FROM dzn_server_status_evidence WHERE server_id = ?").bind(linkedServer.id);
  await db.batch([refreshLinkedServer, refreshStatusEvidence]);

  if (geo) {
    console.log("DZN SERVER GEO LOCATION UPDATED", {
      linkedServerId: linkedServer.id,
      serviceId: linkedServer.nitrado_service_id,
      source: geo.source,
      approximate: geo.approximate,
      hasCoordinates: geo.latitude !== null && geo.longitude !== null,
    });
  }

  console.log("DZN LIVE PLAYER COUNT FIXED", {
    linkedServerId: linkedServer.id,
    current_players: metadata.current_players,
    max_players: metadata.max_players,
  });
  console.log("DZN LIVE PLAYER COUNT AUTO REFRESH READY", {
    linkedServerId: linkedServer.id,
    current_players: metadata.current_players,
    max_players: metadata.max_players,
    status: metadata.player_count_status,
  });

  if (changed && metadata.metadata_hash !== previousHash) {
    await db
      .prepare(
        `INSERT INTO server_metadata_versions (id, linked_server_id, metadata_hash, changes_json, created_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      )
      .bind(crypto.randomUUID(), linkedServer.id, metadata.metadata_hash, JSON.stringify(changes.slice(0, 12)))
      .run();
  }

  console.log("DZN SERVER METADATA AUTO SYNC COMPLETE");
  if (options.skipPublicCacheSideEffects !== true) {
    await syncPublicCacheFromMetadataRefresh(env, linkedServer.id, displayName, metadata).catch((error) => {
      console.warn("DZN SERVER PUBLIC CACHE METADATA REFRESH SKIPPED", error instanceof Error ? error.message : "public cache update failed");
    });
  }

  return {
    ok: true,
    changed,
    skipped: false,
    message: changed ? "Server info updated from Nitrado" : "Server info checked; no changes found",
    metadata_last_checked_at: metadata.metadata_last_checked_at,
    metadata_last_changed_at: changed ? metadata.metadata_last_checked_at : linkedServer.metadata_last_changed_at,
    metadata_source: metadataSource,
    player_count_last_checked_at: metadata.player_count_last_checked_at,
    player_count_source: metadata.player_count_source,
    player_count_status: metadata.player_count_status,
    metadata: {
      hostname: metadata.hostname,
      display_name: displayName,
      current_players: metadata.current_players,
      max_players: metadata.max_players,
      server_mode: metadata.server_mode,
      server_mode_source: metadata.server_mode_source,
      server_status: metadata.server_status,
      server_status_confirmed_at: metadata.server_status ? metadata.metadata_last_checked_at : null,
      game: metadata.game,
      platform: metadata.platform,
      map_name: metadata.map_name,
      mission: metadata.mission,
      is_online: metadata.is_online,
      metadata_last_checked_at: metadata.metadata_last_checked_at,
      metadata_last_changed_at: changed ? metadata.metadata_last_checked_at : linkedServer.metadata_last_changed_at,
      metadata_source: metadataSource,
      player_count_last_checked_at: metadata.player_count_last_checked_at,
      player_count_source: metadata.player_count_source,
      player_count_status: metadata.player_count_status,
      changed_fields: changes.map((change) => change.field),
    },
  };
}

async function syncPublicCacheFromMetadataRefresh(
  env: Env,
  linkedServerId: string,
  displayName: string,
  metadata: LinkedServerMetadata,
  options: { patchHomeStats?: boolean } = {},
) {
  if (metadata.player_count_status !== "fresh") return;
  const context = await getAutomationContextForLinkedServer(env, linkedServerId);
  if (!context) return;
  await upsertServerPublicCache(env, {
    guildId: context.guildId,
    planKey: context.planKey,
    publicServerName: displayName,
    currentPlayers: metadata.current_players,
    maxPlayers: metadata.max_players,
    serverOnline: metadataOnlineValue(metadata),
    serverStatus: metadata.server_status,
    lastStatusUpdateAt: metadata.player_count_last_checked_at,
  });
  await requireDb(env)
    .prepare(
      `UPDATE server_public_cache SET
        current_player_count = ?,
        max_player_count = ?,
        server_online = ?,
        server_status = COALESCE(?, server_status),
        last_status_update_at = ?,
        updated_at = ?
       WHERE guild_id = ?`,
    )
    .bind(
      metadata.current_players,
      metadata.max_players,
      metadataOnlineValue(metadata),
      metadata.server_status ?? null,
      metadata.player_count_last_checked_at,
      metadata.player_count_last_checked_at,
      context.guildId,
    )
    .run();
  if (options.patchHomeStats !== false) {
    await patchHomeStatsPlayerCountsFromFreshMetadata(env).catch((error) => {
      console.warn("DZN HOME STATS PLAYER COUNT SNAPSHOT PATCH SKIPPED", error instanceof Error ? error.message : "home-stats player count patch failed");
    });
  }
}

async function updatePlayerCountFreshness(
  db: D1Database,
  linkedServerId: string,
  values: { checkedAt: string; source: string; status: PlayerCountStatus },
) {
  await db
    .prepare(
      `UPDATE linked_servers SET
        player_count_last_checked_at = ?,
        player_count_source = ?,
        player_count_status = ?,
        metadata_last_checked_at = ?,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(values.checkedAt, values.source, values.status, values.checkedAt, linkedServerId)
    .run();
}

async function updateLinkedServerGeo(db: D1Database, linkedServerId: string, geo: Awaited<ReturnType<typeof geolocateServerIp>>, now: string) {
  await db
    .prepare(
      `UPDATE linked_servers SET
        geo_latitude = ?,
        geo_longitude = ?,
        geo_country = ?,
        geo_region = ?,
        geo_city = ?,
        geo_timezone = ?,
        geo_source = ?,
        geo_last_checked_at = ?,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      geo.latitude,
      geo.longitude,
      geo.country,
      geo.region,
      geo.city,
      geo.timezone,
      geo.source,
      now,
      linkedServerId,
    )
    .run();

  console.log("DZN SERVER GEO LOCATION UPDATED", {
    linkedServerId,
    source: geo.source,
    approximate: geo.approximate,
    hasCoordinates: geo.latitude !== null && geo.longitude !== null,
  });
}

export async function refreshMetadataIfStale(env: Env, linkedServerId: string, userId?: string | null) {
  return refreshNitradoServerMetadata(env, { linkedServerId, userId, force: false, softFail: true }).catch(() => null);
}

type AdmPlayerListFallbackRow = {
  raw_line: string | null;
  adm_file: string | null;
  source_line_number: number | null;
  created_at: string | null;
};

export type AdmPlayerListFallback = {
  currentPlayers: number;
  occurredAt: string;
  admFile: string | null;
  sourceLineNumber: number | null;
  ageMs: number;
};

function extractAdmDateFromFilename(filename: string | null | undefined): string | undefined {
  const match = String(filename ?? "").match(/DayZServer_[^_]+_[^_]+_(\d{4}-\d{2}-\d{2})_/i);
  return match?.[1];
}

export function resolveAdmPlayerListFallback(
  rows: AdmPlayerListFallbackRow[],
  nowMs = Date.now(),
  maxAgeMs = ADM_PLAYERLIST_FALLBACK_FRESH_MS,
): AdmPlayerListFallback | null {
  let selected: AdmPlayerListFallback | null = null;
  for (const row of rows) {
    if (!row.raw_line) continue;
    const parsed = parseAdmLine(row.raw_line, { admDate: extractAdmDateFromFilename(row.adm_file) });
    if (parsed.eventType !== "playerlist_snapshot" || parsed.playerCount === null) continue;
    if (!parsed.occurredAt) continue;
    const occurredMs = Date.parse(parsed.occurredAt);
    if (!Number.isFinite(occurredMs)) continue;
    const ageMs = nowMs - occurredMs;
    if (ageMs < 0 || ageMs > maxAgeMs) continue;
    const candidate: AdmPlayerListFallback = {
      currentPlayers: parsed.playerCount,
      occurredAt: parsed.occurredAt,
      admFile: row.adm_file,
      sourceLineNumber: row.source_line_number,
      ageMs,
    };
    if (!selected || Date.parse(candidate.occurredAt) > Date.parse(selected.occurredAt)) {
      selected = candidate;
    }
  }
  return selected;
}

async function readLatestAdmPlayerListFallback(
  db: D1Database,
  linkedServerId: string,
  nowMs: number,
): Promise<AdmPlayerListFallback | null> {
  try {
    const result = await db
      .prepare(
        `SELECT raw_line, source_adm_file AS adm_file, source_line_number, created_at
         FROM adm_raw_events
         WHERE linked_server_id = ?
           AND event_type = 'playerlist_snapshot'
         ORDER BY occurred_at DESC, source_line_number DESC
         LIMIT 20`,
      )
      .bind(linkedServerId)
      .all<AdmPlayerListFallbackRow>();
    return resolveAdmPlayerListFallback(result.results ?? [], nowMs);
  } catch (error) {
    console.warn("DZN ADM PLAYERLIST FALLBACK UNAVAILABLE", {
      linkedServerId,
      message: error instanceof Error ? error.message : "latest ADM PlayerList query failed",
    });
    return null;
  }
}

async function applyAdmPlayerListPlayerCountFallback(
  db: D1Database,
  row: AutomationSyncServer,
  linkedServer: LinkedServerMetadataRow,
  now: string,
  message: string,
) {
  const fallback = await readLatestAdmPlayerListFallback(db, row.id, Date.parse(now));
  if (!fallback) return null;

  const previousCurrent = cleanNumber(row.current_players);
  const previousMax = cleanNumber(row.max_players);
  await db
    .prepare(
      `UPDATE linked_servers SET
        current_players = ?,
        max_players = COALESCE(?, max_players),
        player_count_last_checked_at = ?,
        player_count_source = 'adm_playerlist',
        player_count_status = 'fresh',
        metadata_last_checked_at = ?,
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(fallback.currentPlayers, previousMax, now, now, row.id)
    .run();

  console.log("DZN PLAYER COUNT ADM PLAYERLIST FALLBACK", {
    linkedServerId: row.id,
    serviceId: row.nitrado_service_id,
    selectedSource: "adm_playerlist",
    parsedCurrentPlayers: fallback.currentPlayers,
    parsedAt: fallback.occurredAt,
    admFile: fallback.admFile,
    previousStoredCurrentPlayers: previousCurrent,
    previousStoredMaxPlayers: previousMax,
  });

  return {
    ok: true,
    changed: fallback.currentPlayers !== previousCurrent,
    skipped: false,
    message,
    metadata_last_checked_at: now,
    metadata_last_changed_at: null,
    metadata_source: "adm_playerlist",
    player_count_last_checked_at: now,
    player_count_source: "adm_playerlist" as const,
    player_count_status: "fresh" as const,
    metadata: {
      ...rowToMetadata(linkedServer),
      current_players: fallback.currentPlayers,
      max_players: previousMax,
      metadata_last_checked_at: now,
      player_count_last_checked_at: now,
      player_count_source: "adm_playerlist" as const,
      player_count_status: "fresh" as const,
    },
  };
}

// Count-only replies, ADM fallback and transport failures must never advance
// status evidence. Scope both writes to the same live service, including when
// a relink or a newer manual refresh finishes while the request is in flight.
async function saveScheduledStatus(
  db: D1Database,
  row: AutomationSyncServer,
  snapshot: LinkedServerMetadata,
) {
  const { server_status: state, metadata_last_checked_at: checkedAt } = snapshot;
  if (!state || !nitradoStatusLabel(state)) return null;
  const service = row.nitrado_service_id;
  const [saved] = await db.batch([
    db.prepare(`UPDATE linked_servers SET server_status = ?, is_online = ?
      WHERE id = ? AND nitrado_service_id = ? AND lower(status) = 'live'
        AND NOT EXISTS (SELECT 1 FROM dzn_server_status_evidence
          WHERE server_id = linked_servers.id AND server_status_confirmed_at > ?)`)
      .bind(state, snapshot.is_online ? 1 : 0, row.id, service, checkedAt),
    db.prepare(`INSERT INTO dzn_server_status_evidence (server_id, server_status_confirmed_at)
      SELECT id, ? FROM linked_servers
      WHERE id = ? AND nitrado_service_id = ? AND lower(status) = 'live' AND server_status = ?
      ON CONFLICT(server_id) DO UPDATE SET server_status_confirmed_at = excluded.server_status_confirmed_at
      WHERE server_status_confirmed_at <= excluded.server_status_confirmed_at`)
      .bind(checkedAt, row.id, service, state),
  ]);
  return saved.meta.changes === 1 ? state : null;
}

async function refreshNitradoServerLiveSnapshot(
  env: Env,
  row: AutomationSyncServer,
  now: string,
  options: { timeoutMs?: number } = {},
) {
  const db = requireDb(env);
  const linkedServer: LinkedServerMetadataRow = {
    id: row.id,
    user_id: row.user_id,
    nitrado_service_id: row.nitrado_service_id,
    nitrado_service_name: row.nitrado_service_name,
    server_name: row.server_name,
    server_type: null,
    tags_json: null,
    region: null,
    platform: null,
    display_name: row.display_name,
    hostname: row.hostname,
    max_players: cleanNumber(row.max_players),
    current_players: cleanNumber(row.current_players),
    ip_address: null,
    server_status: null,
    server_mode: null,
    server_mode_source: null,
    metadata_hash: null,
    metadata_last_checked_at: row.metadata_last_checked_at,
    metadata_last_changed_at: null,
    player_count_last_checked_at: row.player_count_last_checked_at,
    player_count_source: (row.player_count_source as PlayerCountSource | null) ?? "nitrado",
    player_count_status: row.player_count_status,
    geo_latitude: null,
    geo_longitude: null,
    geo_country: null,
    geo_region: null,
    geo_city: null,
    geo_timezone: null,
    geo_source: null,
    geo_last_checked_at: null,
  };
  try {
    const nitradoToken = isMockNitrado(env.MOCK_NITRADO)
      ? null
      : await getNitradoTokenForLinkedServer(env, linkedServer);
    const executionClaim = await claimAutomationServerExecution(env, row);
    if (!executionClaim.ok) {
      return {
        ok: false,
        changed: false,
        skipped: true,
        accessChanged: true,
        message: "Server automation access changed before the Nitrado player-count request",
        metadata_last_checked_at: row.metadata_last_checked_at,
        metadata_last_changed_at: null,
        metadata_source: row.player_count_source ?? "nitrado",
        player_count_last_checked_at: row.player_count_last_checked_at,
        player_count_source: row.player_count_source ?? "nitrado",
        player_count_status: normalizePlayerCountStatus(row.player_count_status),
        metadata: rowToMetadata(linkedServer),
      };
    }
    // Start both reads immediately under the same execution claim and deadline.
    // Keep either result usable when the other endpoint times out (e.g. during a restart).
    const [livePlayerCount, snapshot]: readonly [NitradoLivePlayerCountProbe | null, LinkedServerMetadata | null] = nitradoToken === null
      ? [{ currentPlayers: cleanNumber(row.current_players) ?? 0, source: "gameservers_games_players" as const, sampledAt: now }, null] as const
      : await Promise.all([
          fetchNitradoOnlinePlayerCount(nitradoToken, row.nitrado_service_id ?? "", now, options.timeoutMs).catch(() => null),
          fetchNitradoMetadataSnapshot(nitradoToken, linkedServer, now, options.timeoutMs).catch(() => null),
        ]);
    if (snapshot?.server_status) {
      linkedServer.server_status = await saveScheduledStatus(db, row, snapshot).catch(() => {
        console.warn("DZN scheduled status confirmation failed");
        return null;
      });
    }
    // Normalization may carry forward a previous count. Only use a fresh
    // gameserver count as corroboration, never as proof of uptime.
    const metadataFallback = snapshot?.player_count_status === "fresh" ? snapshot : null;
    if (!livePlayerCount) {
      const admFallback = await applyAdmPlayerListPlayerCountFallback(
        db,
        row,
        linkedServer,
        now,
        "Nitrado live player count endpoint unavailable; using latest ADM PlayerList snapshot",
      );
      if (admFallback) return admFallback;

      await updatePlayerCountFreshness(db, row.id, {
        checkedAt: now,
        source: "nitrado",
        status: "unavailable",
      });
      return {
        ok: false,
        changed: false,
        skipped: false,
        message: "Nitrado live player count endpoint unavailable; keeping previous count",
        metadata_last_checked_at: now,
        metadata_last_changed_at: null,
        metadata_source: "nitrado",
        player_count_last_checked_at: now,
        player_count_source: "nitrado",
        player_count_status: "unavailable" as const,
        metadata: {
          ...rowToMetadata(linkedServer),
          current_players: cleanNumber(row.current_players),
          max_players: cleanNumber(row.max_players),
          metadata_last_checked_at: now,
          player_count_last_checked_at: now,
          player_count_source: "nitrado",
          player_count_status: "unavailable" as const,
        },
      };
    }

    const resolvedPlayerCount = resolveNitradoCurrentPlayerCount({
      livePlayerCount,
      gameserverCurrentPlayers: metadataFallback?.current_players ?? null,
    });
    if (resolvedPlayerCount.conflict) {
      console.warn("DZN PLAYER COUNT SOURCE CONFLICT RESOLVED", {
        linkedServerId: row.id,
        serviceId: row.nitrado_service_id,
        gamePort: metadataFallback?.game_port ?? null,
        queryPort: metadataFallback?.query_port ?? null,
        selectedSource: resolvedPlayerCount.source,
        liveCurrentPlayers: resolvedPlayerCount.liveCurrentPlayers,
        metadataCurrentPlayers: resolvedPlayerCount.metadataCurrentPlayers,
        previousStoredCurrentPlayers: cleanNumber(row.current_players),
        previousStoredMaxPlayers: cleanNumber(row.max_players),
      });
    }
    const currentPlayers = resolvedPlayerCount.currentPlayers;
    const maxPlayers = cleanNumber(metadataFallback?.max_players) ?? cleanNumber(row.max_players);
    await db
      .prepare(
        `UPDATE linked_servers SET
          current_players = ?,
          max_players = COALESCE(?, max_players),
          player_count_last_checked_at = ?,
          player_count_source = ?,
          player_count_status = 'fresh',
          metadata_last_checked_at = ?,
          updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(currentPlayers, maxPlayers, now, "nitrado", now, row.id)
      .run();
    return {
      ok: true,
      changed: currentPlayers !== cleanNumber(row.current_players) || maxPlayers !== cleanNumber(row.max_players),
      skipped: false,
      message: "Live player count refreshed from Nitrado",
      metadata_last_checked_at: now,
      metadata_last_changed_at: null,
      metadata_source: "nitrado",
      player_count_last_checked_at: now,
      player_count_source: "nitrado",
      player_count_status: "fresh" as const,
      metadata: {
        ...rowToMetadata(linkedServer),
        current_players: currentPlayers,
        max_players: maxPlayers,
        metadata_last_checked_at: now,
        player_count_last_checked_at: now,
        player_count_source: "nitrado",
        player_count_status: "fresh" as const,
      },
    };
  } catch (error) {
    const admFallback = await applyAdmPlayerListPlayerCountFallback(
      db,
      row,
      linkedServer,
      now,
      "Nitrado live player count refresh failed; using latest ADM PlayerList snapshot",
    ).catch(() => null);
    if (admFallback) return admFallback;

    await updatePlayerCountFreshness(db, row.id, {
      checkedAt: now,
      source: "nitrado",
      status: "unavailable",
    }).catch(() => null);
    return {
      ok: false,
      changed: false,
      skipped: false,
      message: error instanceof Error ? error.message : "Nitrado live player count refresh failed",
      metadata_last_checked_at: now,
      metadata_last_changed_at: null,
      metadata_source: "nitrado",
      player_count_last_checked_at: now,
      player_count_source: "nitrado",
      player_count_status: "unavailable" as const,
      metadata: {
        ...rowToMetadata(linkedServer),
        current_players: cleanNumber(row.current_players),
        max_players: cleanNumber(row.max_players),
        metadata_last_checked_at: now,
        player_count_last_checked_at: now,
        player_count_source: "nitrado",
        player_count_status: "unavailable" as const,
      },
    };
  }
}

export async function refreshLivePlayerCountsForActiveServers(
  env: Env,
  options: { maxServers?: number; skipFreshWithinMs?: number; includeResults?: boolean; deadlineMs?: number; livePlayerCountStaleMs?: number; queueDiscordUpdates?: boolean; skipAutomationMaintenance?: boolean; debugServiceId?: string | null; patchHomeStats?: boolean } = {},
): Promise<ScheduledMetadataSyncResult> {
  const skipScheduledMaintenance = options.skipAutomationMaintenance === true;
  if (!skipScheduledMaintenance) {
    await ensureLinkedServerMetadataColumns(env);
  }
  const maxServers = Math.max(1, Math.min(Math.trunc(Number(options.maxServers ?? 25)) || 25, 100));
  const candidateLimit = skipScheduledMaintenance
    ? Math.max(maxServers, Math.min(maxServers + 5, 10))
    : maxServers;
  const deadlineAtMs = Date.now() + Math.max(500, Math.min(Math.trunc(Number(options.deadlineMs ?? 20_000)) || 20_000, 30_000));
  const shouldQueueDiscordUpdates = options.queueDiscordUpdates !== false;
  const shouldPatchHomeStats = options.patchHomeStats !== false && !skipScheduledMaintenance;
  const skipFreshWithinMs = typeof options.skipFreshWithinMs === "number" && Number.isFinite(options.skipFreshWithinMs)
    ? Math.max(0, options.skipFreshWithinMs)
    : null;
  const livePlayerCountStaleMs = typeof options.livePlayerCountStaleMs === "number" && Number.isFinite(options.livePlayerCountStaleMs)
    ? Math.max(30_000, Math.min(Math.trunc(options.livePlayerCountStaleMs), 30 * 60 * 1000))
    : METADATA_STALE_MS;
  const rows = options.skipAutomationMaintenance === true
    ? await getDueMetadataRefreshServersFast(env, candidateLimit, livePlayerCountStaleMs, options.debugServiceId)
    : await getDueStatusAutomationServers(env, maxServers);

  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  let budgetExhausted = false;
  let updatedPlayerCounts = 0;
  const results: ScheduledMetadataSyncServerResult[] = [];
  if (rows.length === 0) {
    return {
      processed: 0,
      succeeded: 0,
      failed: 0,
      skipped: 1,
      updated_player_counts: 0,
      budget_exhausted: false,
      results,
    };
  }
  for (const row of rows) {
    if (processed >= maxServers) break;
    if (Date.now() >= deadlineAtMs - 750) {
      budgetExhausted = true;
      skipped += 1;
      results.push({
        linked_server_id: row.id,
        service_id: row.nitrado_service_id,
        server_name: firstString(row.display_name, row.hostname, row.server_name, row.nitrado_service_name),
        status: "skipped",
        changed: false,
        current_players: cleanNumber(row.current_players),
        max_players: cleanNumber(row.max_players),
        player_count_status: normalizePlayerCountStatus(row.player_count_status),
        player_count_source: row.player_count_source ?? null,
        player_count_last_checked_at: row.player_count_last_checked_at,
        metadata_last_checked_at: row.metadata_last_checked_at,
        message: "Metadata refresh budget exhausted before this server",
        phase: "budget_guard",
      });
      break;
    }
    const serverName = firstString(row.display_name, row.hostname, row.server_name, row.nitrado_service_name);
    const previousCheckedAt = row.player_count_last_checked_at ?? row.metadata_last_checked_at;
    if (skipFreshWithinMs !== null && !isMetadataStale(previousCheckedAt, skipFreshWithinMs)) {
      skipped += 1;
      results.push({
        linked_server_id: row.id,
        service_id: row.nitrado_service_id,
        server_name: serverName,
        status: "skipped",
        changed: false,
        current_players: cleanNumber(row.current_players),
        max_players: cleanNumber(row.max_players),
        player_count_status: normalizePlayerCountStatus(row.player_count_status),
        player_count_source: row.player_count_source ?? null,
        player_count_last_checked_at: row.player_count_last_checked_at,
        metadata_last_checked_at: row.metadata_last_checked_at,
        message: "Live player count checked recently; skipped fallback refresh",
        phase: "fresh_skip",
      });
      continue;
    }

    if (!await isAutomationServerAccessCurrent(env, row)) {
      skipped += 1;
      results.push({
        linked_server_id: row.id,
        service_id: row.nitrado_service_id,
        server_name: serverName,
        status: "skipped",
        changed: false,
        current_players: cleanNumber(row.current_players),
        max_players: cleanNumber(row.max_players),
        player_count_status: normalizePlayerCountStatus(row.player_count_status),
        player_count_source: row.player_count_source ?? null,
        player_count_last_checked_at: row.player_count_last_checked_at,
        metadata_last_checked_at: row.metadata_last_checked_at,
        message: "Server automation access changed before metadata refresh",
        phase: "access_recheck",
      });
      continue;
    }

    const stalePlayerCountRefresh = skipScheduledMaintenance && normalizePlanKey(row.plan_key) !== "free"
      ? {
        linkedServerId: row.id,
        before: new Date(Date.now() - livePlayerCountStaleMs).toISOString(),
      }
      : null;
    const lock = await markStatusCheckStarted(env, row.guild_id, {
      leaseMs: Math.max(3 * 60 * 1000, Math.min(livePlayerCountStaleMs, 5 * 60 * 1000)),
      stalePlayerCountRefresh,
    });
    if (!lock.acquired) {
      skipped += 1;
      results.push({
        linked_server_id: row.id,
        service_id: row.nitrado_service_id,
        server_name: serverName,
        status: "skipped",
        changed: false,
        current_players: cleanNumber(row.current_players),
        max_players: cleanNumber(row.max_players),
        player_count_status: normalizePlayerCountStatus(row.player_count_status),
        player_count_source: row.player_count_source ?? null,
        player_count_last_checked_at: row.player_count_last_checked_at,
        metadata_last_checked_at: row.metadata_last_checked_at,
        message: "Active metadata lock is still within lease; skipped this server",
        phase: "lock_active",
      });
      continue;
    }

    processed += 1;
    let lockClearedByResult = false;
    try {
      const beforeCurrent = cleanNumber(row.current_players);
      const beforeMax = cleanNumber(row.max_players);
      const attemptTimeoutMs = Math.max(500, Math.min(1500, deadlineAtMs - Date.now() - 700));
      const result = await refreshNitradoServerLiveSnapshot(env, row, new Date().toISOString(), { timeoutMs: attemptTimeoutMs });
      if (result.accessChanged) {
        skipped += 1;
        results.push({
          linked_server_id: row.id,
          service_id: row.nitrado_service_id,
          server_name: serverName,
          status: "skipped",
          changed: false,
          current_players: cleanNumber(row.current_players),
          max_players: cleanNumber(row.max_players),
          player_count_status: normalizePlayerCountStatus(row.player_count_status),
          player_count_source: row.player_count_source ?? null,
          player_count_last_checked_at: row.player_count_last_checked_at,
          metadata_last_checked_at: row.metadata_last_checked_at,
          message: result.message,
          phase: "execution_claim",
        });
        continue;
      }
      if (result.ok) succeeded += 1;
      else failed += 1;
      const resultCurrent = cleanNumber(result.metadata?.current_players);
      const resultMax = cleanNumber(result.metadata?.max_players);
      const nextCurrent = result.ok ? resultCurrent : null;
      const nextMax = result.ok ? resultMax : null;
      const changed = result.ok && (nextCurrent !== beforeCurrent || nextMax !== beforeMax);
      if (changed) updatedPlayerCounts += 1;
      const serverStatus = result.metadata?.server_status ?? null;
      const serverOnline = serverStatus ? nitradoStatusLabel(serverStatus) === "Online" : null;
      // A confirmed stop/restart can legitimately have no player endpoint.
      // Keep player diagnostics separate from server access and retry health.
      const checkSucceeded = result.ok || serverStatus !== null;
      await recordStatusCheckResult(env, {
        guildId: row.guild_id,
        planKey: row.plan_key,
        ok: checkSucceeded,
        currentPlayers: nextCurrent,
        maxPlayers: nextMax,
        serverOnline,
        serverStatus,
        error: checkSucceeded ? null : result.message,
      }, { skipSchemaEnsure: skipScheduledMaintenance });
      lockClearedByResult = true;
      if (result.ok && result.player_count_status === "fresh") {
        await upsertServerPublicCache(env, {
          guildId: row.guild_id,
          planKey: row.plan_key,
          publicServerName: serverName,
          currentPlayers: nextCurrent,
          maxPlayers: nextMax,
          serverOnline,
          serverStatus,
          lastStatusUpdateAt: result.player_count_last_checked_at ?? result.metadata_last_checked_at ?? null,
        }, { skipSchemaEnsure: skipScheduledMaintenance });
        if (shouldPatchHomeStats) {
          await patchHomeStatsPlayerCountsFromFreshMetadata(env).catch((error) => {
            console.warn("DZN HOME STATS PLAYER COUNT SNAPSHOT PATCH SKIPPED", error instanceof Error ? error.message : "home-stats player count patch failed");
          });
        }
      }
      if (result.ok && shouldQueueDiscordUpdates) {
        await queueDiscordPostUpdatesForGuild(env, row.guild_id, row.plan_key, ["basic_status_embed", "priority_status_embed"], changed ? "status-change" : "status-check", {
          linkedServerId: row.id,
        });
      }
      results.push({
        linked_server_id: row.id,
        service_id: row.nitrado_service_id,
        server_name: serverName,
        status: result.ok ? "succeeded" : "failed",
        changed,
        current_players: resultCurrent,
        max_players: resultMax,
        player_count_status: normalizePlayerCountStatus(result.player_count_status),
        player_count_source: result.player_count_source ?? result.metadata?.player_count_source ?? null,
        player_count_last_checked_at: result.player_count_last_checked_at ?? null,
        metadata_last_checked_at: result.metadata_last_checked_at ?? null,
        message: result.message,
        phase: result.ok && (result.player_count_source ?? result.metadata?.player_count_source) === "adm_playerlist"
          ? "adm_playerlist_fallback"
          : result.ok
            ? "nitrado_live_count_success"
            : "nitrado_live_count_unavailable",
      });
    } catch (error) {
      failed += 1;
      await recordStatusCheckResult(env, {
        guildId: row.guild_id,
        planKey: row.plan_key,
        ok: false,
        error: error instanceof Error ? error.message : "Nitrado metadata refresh failed",
      }, { skipSchemaEnsure: skipScheduledMaintenance }).then(() => {
        lockClearedByResult = true;
      }).catch(() => null);
      results.push({
        linked_server_id: row.id,
        service_id: row.nitrado_service_id,
        server_name: serverName,
        status: "failed",
        changed: false,
        current_players: cleanNumber(row.current_players),
        max_players: cleanNumber(row.max_players),
        player_count_status: "unavailable",
        player_count_source: row.player_count_source ?? null,
        player_count_last_checked_at: row.player_count_last_checked_at,
        metadata_last_checked_at: row.metadata_last_checked_at,
        message: error instanceof Error ? error.message : "Nitrado metadata refresh failed",
        phase: "nitrado_live_count_error",
      });
    } finally {
      if (!lockClearedByResult) {
        await clearStatusCheckLock(env, row.guild_id, lock.startedAt, "metadata_lock_cleanup_after_incomplete_run").catch(() => null);
      }
    }
  }

  const summary = {
    processed,
    succeeded,
    failed,
    skipped,
    updated_player_counts: updatedPlayerCounts,
    budget_exhausted: budgetExhausted,
  };

  console.log("DZN LIVE PLAYER COUNT AUTO SYNC READY", summary);
  console.log("DZN METADATA SYNC INDEPENDENT OF ADM READY", summary);
  console.log("DZN LIVE NITRADO PLAYER COUNT SYNC FIXED", summary);
  console.log("DZN PLAYER COUNT REFRESH INDEPENDENT OF ADM", summary);

  return {
    processed,
    succeeded,
    failed,
    skipped,
    updated_player_counts: updatedPlayerCounts,
    budget_exhausted: budgetExhausted,
    results,
  };
}

export async function getDueMetadataRefreshServersFast(
  env: Env,
  maxServers: number,
  livePlayerCountStaleMs = METADATA_STALE_MS,
  debugServiceId?: string | null,
): Promise<AutomationSyncServer[]> {
  const now = new Date().toISOString();
  const staleStatusLockCutoff = new Date(Date.now() - Math.max(Math.min(livePlayerCountStaleMs, 90_000), 60_000)).toISOString();
  const livePlayerCountCutoff = new Date(Date.now() - livePlayerCountStaleMs).toISOString();
  const unavailableRetryCutoff = new Date(Date.now() - Math.max(2 * 60 * 1000, Math.min(livePlayerCountStaleMs * 3, 5 * 60 * 1000))).toISOString();
  const db = requireDb(env);
  const lifecycleStatusSql = serverLifecycleSqlExpression("linked_servers");
  const selectDueServersSql = (includeShowcase: boolean) =>
      `${includeShowcase ? `${showcaseAutomationEntitlementCteSql()}\n` : ""}SELECT linked_servers.id, linked_servers.user_id, linked_servers.guild_id,
              linked_servers.nitrado_service_id, linked_servers.display_name, linked_servers.hostname,
              linked_servers.server_name, linked_servers.nitrado_service_name,
              linked_servers.current_players, linked_servers.max_players,
              linked_servers.player_count_last_checked_at, linked_servers.metadata_last_checked_at,
              linked_servers.player_count_source, linked_servers.player_count_status, automation_entitlements.plan_key,
              automation_entitlements.status AS subscription_status,
              ${includeShowcase ? "automation_entitlements.access_source" : "'billing'"} AS access_source,
              server_sync_state.next_status_check_due_at, server_sync_state.next_adm_discovery_due_at,
              server_sync_state.next_adm_pull_due_at, server_sync_state.next_retry_after,
              ${lifecycleStatusSql} AS lifecycle_status,
              linked_servers.lifecycle_reason,
              linked_servers.owner_action_required,
              linked_servers.owner_action_reason
       FROM linked_servers
       JOIN ${includeShowcase ? "automation_entitlements" : "server_subscriptions AS automation_entitlements"}
         ON ${includeShowcase ? "automation_entitlements.linked_server_id = linked_servers.id" : "automation_entitlements.guild_id = linked_servers.guild_id"}
       LEFT JOIN server_sync_state ON server_sync_state.guild_id = linked_servers.guild_id
       WHERE lower(COALESCE(linked_servers.status, 'pending')) = 'live'
         AND linked_servers.nitrado_service_id IS NOT NULL
         AND linked_servers.nitrado_service_id != ''
         ${includeShowcase ? "" : `AND ${automationBillingEligibilitySql("automation_entitlements")}`}
         AND ${lifecycleStatusSql} IN (${serverLifecycleInSql(SERVER_LIFECYCLE_ACTIVE_METADATA_STATUSES)})
         AND (
           ${lifecycleStatusSql} = 'active_live'
           OR COALESCE(server_sync_state.next_retry_after, '1970-01-01T00:00:00.000Z') <= ?
         )
         AND (
           COALESCE(server_sync_state.next_status_check_due_at, '1970-01-01T00:00:00.000Z') <= ?
           OR (
             lower(COALESCE(automation_entitlements.plan_key, 'free')) != 'free'
             AND (
               linked_servers.player_count_last_checked_at IS NULL
               OR linked_servers.player_count_last_checked_at <= ?
               OR COALESCE(server_sync_state.status_sync_started_at, server_sync_state.updated_at, '1970-01-01T00:00:00.000Z') <= ?
             )
           )
         )
         AND (
           lower(COALESCE(linked_servers.player_count_status, 'unknown')) != 'unavailable'
           OR linked_servers.player_count_last_checked_at IS NULL
           OR linked_servers.player_count_last_checked_at <= ?
           OR COALESCE(server_sync_state.status_sync_started_at, server_sync_state.updated_at, '1970-01-01T00:00:00.000Z') <= ?
         )
         AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
       ORDER BY
         CASE lower(COALESCE(linked_servers.listing_visibility, 'public'))
           WHEN 'public' THEN 0
           WHEN 'listed' THEN 0
           ELSE 1
         END ASC,
         CASE WHEN linked_servers.player_count_last_checked_at IS NULL THEN 0 ELSE 1 END ASC,
         COALESCE(linked_servers.player_count_last_checked_at, linked_servers.metadata_last_checked_at, '1970-01-01T00:00:00.000Z') ASC,
         CASE lower(COALESCE(linked_servers.player_count_status, 'unknown'))
           WHEN 'unavailable' THEN 1
           ELSE 0
         END ASC,
         CASE lower(COALESCE(automation_entitlements.plan_key, 'free'))
           WHEN 'premium' THEN 4
           WHEN 'network' THEN 4
           WHEN 'partner' THEN 4
           WHEN 'pro' THEN 3
           WHEN 'starter' THEN 2
           ELSE 1
         END DESC,
         COALESCE(server_sync_state.next_status_check_due_at, '1970-01-01T00:00:00.000Z') ASC,
         linked_servers.updated_at DESC
       LIMIT ?`;
  const selectRows = (includeShowcase: boolean) => db
    .prepare(selectDueServersSql(includeShowcase))
    .bind(...(includeShowcase ? showcaseAutomationEntitlementBindings() : []), now, now, livePlayerCountCutoff, staleStatusLockCutoff, unavailableRetryCutoff, staleStatusLockCutoff, maxServers)
    .all<AutomationSyncServer>();
  let rows;
  try {
    rows = await selectRows(true);
  } catch (error) {
    if (!isMissingShowcaseSchema(error)) throw error;
    rows = await selectRows(false);
  }
  const dueRows = rows.results ?? [];
  const sanitizedDebugServiceId = cleanServiceId(debugServiceId);
  if (!sanitizedDebugServiceId) return dueRows;
  if (dueRows.some((row) => row.nitrado_service_id === sanitizedDebugServiceId)) return dueRows;
  const selectDebugRow = (includeShowcase: boolean) => db
    .prepare(
      `${includeShowcase ? `${showcaseAutomationEntitlementCteSql()}\n` : ""}SELECT linked_servers.id, linked_servers.user_id, linked_servers.guild_id,
              linked_servers.nitrado_service_id, linked_servers.display_name, linked_servers.hostname,
              linked_servers.server_name, linked_servers.nitrado_service_name,
              linked_servers.current_players, linked_servers.max_players,
              linked_servers.player_count_last_checked_at, linked_servers.metadata_last_checked_at,
              linked_servers.player_count_source, linked_servers.player_count_status, automation_entitlements.plan_key,
              automation_entitlements.status AS subscription_status,
              ${includeShowcase ? "automation_entitlements.access_source" : "'billing'"} AS access_source,
              server_sync_state.next_status_check_due_at, server_sync_state.next_adm_discovery_due_at,
              server_sync_state.next_adm_pull_due_at, server_sync_state.next_retry_after,
              ${lifecycleStatusSql} AS lifecycle_status,
              linked_servers.lifecycle_reason,
              linked_servers.owner_action_required,
              linked_servers.owner_action_reason
       FROM linked_servers
       JOIN ${includeShowcase ? "automation_entitlements" : "server_subscriptions AS automation_entitlements"}
         ON ${includeShowcase ? "automation_entitlements.linked_server_id = linked_servers.id" : "automation_entitlements.guild_id = linked_servers.guild_id"}
       LEFT JOIN server_sync_state ON server_sync_state.guild_id = linked_servers.guild_id
       WHERE lower(COALESCE(linked_servers.status, 'pending')) = 'live'
         AND linked_servers.nitrado_service_id = ?
         ${includeShowcase ? "" : `AND ${automationBillingEligibilitySql("automation_entitlements")}`}
         AND ${lifecycleStatusSql} IN (${serverLifecycleInSql(SERVER_LIFECYCLE_ACTIVE_METADATA_STATUSES)})
         AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
       LIMIT 1`,
    )
    .bind(...(includeShowcase ? showcaseAutomationEntitlementBindings() : []), sanitizedDebugServiceId)
    .first<AutomationSyncServer>();
  let debugRow;
  try {
    debugRow = await selectDebugRow(true);
  } catch (error) {
    if (!isMissingShowcaseSchema(error)) throw error;
    debugRow = await selectDebugRow(false);
  }
  return debugRow ? [debugRow, ...dueRows].slice(0, maxServers) : dueRows;
}

export function detectServerModeFromText(values: Array<string | null | undefined>) {
  const text = values.filter(Boolean).join(" ").toLowerCase();
  if (/\bofficial[\s/-]+survival\b|\bsurvival[\s/-]+official\b/.test(text)) return "SURVIVAL";
  const hasPve = /\b(pve|no\s*kos|roleplay|\brp\b)\b/.test(text);
  const pvpText = text.replace(/\bno\s*kos\b/g, "");
  const hasPvp = /\b(pvp|kos|raid|raids|faction wars?)\b/.test(pvpText);
  if (hasPvp && hasPve) return "PVP / PVE";
  if (/\b(deathmatch|dm|nuketown|arena|instant action)\b/.test(text)) return "DEATHMATCH";
  if (hasPvp) return "PVP";
  if (hasPve) return "PVE";
  return "SURVIVAL";
}

export function isMetadataStale(value: string | null | undefined, staleMs = METADATA_STALE_MS) {
  if (!value) return true;
  const checkedAt = Date.parse(value);
  return !Number.isFinite(checkedAt) || Date.now() - checkedAt > staleMs;
}

async function getLinkedServerMetadataRow(env: Env, linkedServerId: string, userId?: string | null) {
  const db = requireDb(env);
  const where = userId ? "id = ? AND user_id = ?" : "id = ?";
  const values = userId ? [linkedServerId, userId] : [linkedServerId];
  return db
    .prepare(
      `SELECT id, user_id, nitrado_service_id, nitrado_service_name, server_name, server_type,
              tags_json, region, platform, display_name, hostname, max_players, current_players, ip_address,
              server_status, server_mode, server_mode_source, metadata_hash, metadata_last_checked_at,
              metadata_last_changed_at, player_count_last_checked_at, player_count_source, player_count_status,
              geo_latitude, geo_longitude, geo_country, geo_region, geo_city, geo_timezone,
              geo_source, geo_last_checked_at
       FROM linked_servers
       WHERE ${where}
       LIMIT 1`,
    )
    .bind(...values)
    .first<LinkedServerMetadataRow>();
}

async function resolveGeoUpdate(linkedServer: LinkedServerMetadataRow, ipAddress: string | null, now: string) {
  if (!shouldRefreshServerGeo(linkedServer, ipAddress, Date.parse(now))) return null;
  try {
    return await geolocateServerIp(ipAddress, {
      regionHint: firstString(linkedServer.region, linkedServer.platform, linkedServer.server_name, linkedServer.nitrado_service_name),
    });
  } catch (error) {
    console.warn("DZN server GeoIP lookup skipped", error instanceof Error ? error.message : "unknown error");
    return null;
  }
}

async function fetchNitradoServerMetadata(env: Env, linkedServer: LinkedServerMetadataRow, now: string) {
  const token = await getNitradoTokenForLinkedServer(env, linkedServer);
  const serviceId = linkedServer.nitrado_service_id ?? "";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(
      `${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers`,
      {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        signal: controller.signal,
      },
    );
    if (response.status === 401 || response.status === 403) throw new Error("Nitrado token cannot access this service");
    if (!response.ok) throw new Error("Nitrado metadata fetch failed");
    const payload = await response.json().catch(() => null);
    const livePlayerCount = await fetchNitradoOnlinePlayerCount(token, serviceId, now).catch((error) => {
      console.warn("DZN LIVE NITRADO PLAYER COUNT ENDPOINT SKIPPED", {
        linkedServerId: linkedServer.id,
        serviceId,
        message: error instanceof Error ? error.message : "live player endpoint unavailable",
      });
      return null;
    });
    return normalizeNitradoMetadata(payload, linkedServer, now, livePlayerCount);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchNitradoOnlinePlayerCount(
  token: string,
  serviceId: string,
  now: string,
  timeoutMs = 2500,
): Promise<NitradoLivePlayerCountProbe | null> {
  if (!serviceId) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(500, Math.min(Math.trunc(timeoutMs) || 2500, 2500)));
  try {
    const response = await fetch(
      `${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers/games/players`,
      {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        signal: controller.signal,
      },
    );
    if (response.status === 404 || response.status === 405) return null;
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const currentPlayers = extractNitradoOnlinePlayerCount(payload);
    return currentPlayers === null ? null : {
      currentPlayers,
      source: "gameservers_games_players",
      sampledAt: now,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchNitradoMetadataSnapshot(
  token: string,
  linkedServer: LinkedServerMetadataRow,
  now: string,
  timeoutMs = 2500,
): Promise<LinkedServerMetadata | null> {
  const serviceId = linkedServer.nitrado_service_id ?? "";
  if (!serviceId) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(500, Math.min(Math.trunc(timeoutMs) || 2500, 2500)));
  try {
    const response = await fetch(
      `${NITRADO_API}/services/${encodeURIComponent(serviceId)}/gameservers`,
      {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        signal: controller.signal,
      },
    );
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    return await normalizeNitradoMetadata(payload, linkedServer, now, null);
  } finally {
    clearTimeout(timeout);
  }
}

async function mockMetadata(linkedServer: LinkedServerMetadataRow, now: string) {
  const name = linkedServer.nitrado_service_id === "18765761"
    ? "NukeTown DEATHMATCH"
    : linkedServer.nitrado_service_name ?? linkedServer.server_name ?? "Pandora DayZ";
  return normalizeMetadataValues({
    linkedServer,
    now,
    hostname: name,
    description: "Mock DayZ server metadata from MOCK_NITRADO mode",
    maxPlayers: linkedServer.nitrado_service_id === "18765761" ? 10 : 60,
    currentPlayers: 0,
    ipAddress: linkedServer.ip_address ?? "203.0.113.10",
    gamePort: 2302,
    queryPort: 27016,
    mapName: "Chernarusplus",
    mission: "dayzps",
    serverStatus: "online",
    isOnline: true,
    game: "dayzps",
    platform: "PlayStation",
    rawMetadata: { source: "MOCK_NITRADO", hostname: name },
  });
}

function normalizeNitradoMetadata(
  payload: unknown,
  linkedServer: LinkedServerMetadataRow,
  now: string,
  livePlayerCount: NitradoLivePlayerCountProbe | null = null,
): Promise<LinkedServerMetadata> | LinkedServerMetadata {
  const gameserver = findRecordByKey(payload, "gameserver");
  const responseStatus = record(payload).status;
  if (!gameserver || (responseStatus != null && responseStatus !== "success")
    || (gameserver.service_id != null && String(gameserver.service_id) !== linkedServer.nitrado_service_id)) {
    throw new Error("Invalid Nitrado gameserver response");
  }
  const details = record(gameserver.details);
  const settings = record(gameserver.settings);
  const config = record(settings.config);
  const query = record(gameserver.query);
  const gameSpecific = record(gameserver.game_specific);
  const portList = record(gameserver.portlist);
  const status = record(gameserver.status);
  const statusQuery = record(status.query);

  const hostname = firstString(config.hostname, gameserver.hostname, gameserver.name, query.name, details.name, details.server_name);
  const description = firstString(config.description, gameserver.description, details.description, gameSpecific.description);
  const playerCountPair = parseNitradoPlayerCountPair(
    query.players,
    query.player_count,
    query.players_online,
    query.current_players,
    gameserver.players,
    gameserver.player_count,
    gameserver.players_online,
    gameserver.current_players,
    details.players,
    details.player_count,
    status.players,
    statusQuery.players,
  );
  const maxPlayers = firstNumber(
    gameserver.slots,
    gameserver.max_players,
    gameserver.maxplayers,
    gameserver.player_slots,
    gameserver.player_slots_max,
    config.slots,
    config.maxplayers,
    config.max_players,
    query.slots,
    query.maxplayers,
    query.max_players,
    query.max_players_count,
    query.player_slots,
    details.slots,
    details.maxplayers,
    details.max_players,
    details.player_slots,
    gameSpecific.max_players,
    status.slots,
    status.maxplayers,
    status.max_players,
    statusQuery.maxplayers,
    statusQuery.max_players,
    playerCountPair?.max,
  );
  const gameserverCurrentPlayers = firstNumber(
    query.player_current,
    query.current_players,
    query.players_current,
    query.player_count,
    query.players_online,
    query.online_players,
    query.numplayers,
    query.num_players,
    gameserver.player_current,
    gameserver.current_players,
    gameserver.players_current,
    gameserver.player_count,
    gameserver.players_online,
    query.players,
    gameserver.players,
    details.player_current,
    details.current_players,
    details.players_current,
    details.player_count,
    details.players_online,
    details.players,
    gameSpecific.current_players,
    gameSpecific.players_online,
    status.player_current,
    status.current_players,
    status.players_current,
    status.player_count,
    status.players_online,
    status.players,
    statusQuery.player_current,
    statusQuery.current_players,
    statusQuery.players_current,
    statusQuery.player_count,
    statusQuery.players_online,
    statusQuery.players,
    playerCountPair?.current,
  );
  const ipAddress = normalizeIpAddress(firstString(gameserver.ip, gameserver.address, query.ip, query.address, details.address));
  const gamePort = firstNumber(gameserver.port, config.port, query.port, details.port, portList.game, portList.port);
  const queryPort = firstNumber(gameserver.query_port, config.query_port, query.query_port, details.query_port, portList.query);
  const resolvedPlayerCount = resolveNitradoCurrentPlayerCount({ livePlayerCount, gameserverCurrentPlayers });
  if (resolvedPlayerCount.conflict) {
    console.warn("DZN PLAYER COUNT SOURCE CONFLICT RESOLVED", {
      linkedServerId: linkedServer.id,
      serviceId: linkedServer.nitrado_service_id,
      gamePort,
      queryPort,
      selectedSource: resolvedPlayerCount.source,
      liveCurrentPlayers: resolvedPlayerCount.liveCurrentPlayers,
      metadataCurrentPlayers: resolvedPlayerCount.metadataCurrentPlayers,
      previousStoredCurrentPlayers: cleanNumber(linkedServer.current_players),
      previousStoredMaxPlayers: cleanNumber(linkedServer.max_players),
    });
  }
  const currentPlayers = resolvedPlayerCount.currentPlayers;
  const mapName = firstString(config.map, config.map_name, gameSpecific.map, gameSpecific.map_name, gameserver.map, query.map);
  const mission = firstString(config.mission, gameSpecific.mission, gameSpecific.mission_name, gameserver.mission);
  const rawStatus = firstString(gameserver.status, status.status, gameserver.server_status, query.status, details.status);
  const state = nitradoStatusLabel(rawStatus);
  const serverStatus = state ? rawStatus?.toLowerCase() ?? null : null;
  const online = state === "Online";
  const game = firstString(gameserver.game, gameserver.game_human, gameserver.game_short, details.game, details.folder_short, details.portlist_short, gameSpecific.game);
  const platform = firstString(gameSpecific.platform, gameserver.platform, details.platform) ?? detectPlatform(`${game ?? ""} ${details.folder_short ?? ""} ${details.portlist_short ?? ""}`);

  return normalizeMetadataValues({
    linkedServer,
    now,
    hostname,
    description,
    maxPlayers,
    currentPlayers,
    ipAddress,
    gamePort,
    queryPort,
    mapName,
    mission,
    serverStatus,
    isOnline: online,
    game,
    platform,
    rawMetadata: safeRawMetadata({
      hostname,
      description,
      maxPlayers,
      currentPlayers,
      playerCountSource: resolvedPlayerCount.source === "none" ? "gameservers" : resolvedPlayerCount.source,
      livePlayerCountCurrentPlayers: resolvedPlayerCount.liveCurrentPlayers,
      metadataCurrentPlayers: resolvedPlayerCount.metadataCurrentPlayers,
      playerCountSourceConflict: resolvedPlayerCount.conflict,
      livePlayerCountObservedAt: livePlayerCount?.sampledAt ?? null,
      ipAddress,
      gamePort,
      queryPort,
      mapName,
      mission,
      serverStatus,
      isOnline: online,
      game,
      platform,
      gameSpecific,
    }),
  });
}

async function normalizeMetadataValues(values: {
  linkedServer: LinkedServerMetadataRow;
  now: string;
  hostname: string | null | undefined;
  description: string | null | undefined;
  maxPlayers: number | null | undefined;
  currentPlayers: number | null | undefined;
  ipAddress: string | null | undefined;
  gamePort: number | null | undefined;
  queryPort: number | null | undefined;
  mapName: string | null | undefined;
  mission: string | null | undefined;
  serverStatus: string | null | undefined;
  isOnline: boolean;
  game: string | null | undefined;
  platform: string | null | undefined;
  rawMetadata: Record<string, unknown>;
}): Promise<LinkedServerMetadata> {
  const tags = parseTags(values.linkedServer.tags_json).join(" ");
  const existingSource = values.linkedServer.server_mode_source;
  const manualMode = existingSource === "manual";
  const serverMode = manualMode
    ? firstString(values.linkedServer.server_mode, values.linkedServer.server_type) ?? "PVP"
    : values.linkedServer.server_type === "SURVIVAL"
      ? "SURVIVAL"
      : detectServerModeFromText([values.hostname, values.description, tags, values.mapName, values.mission]);
  const rawMetadata = safeRawMetadata(values.rawMetadata);
  const playerCounts = resolveLivePlayerCounts({
    currentPlayers: values.currentPlayers,
    maxPlayers: values.maxPlayers,
    existingCurrentPlayers: values.linkedServer.current_players,
    existingMaxPlayers: values.linkedServer.max_players,
  });
  if (playerCounts.currentMissing || playerCounts.maxMissing) {
    console.warn("DZN PLAYER COUNT METADATA MISSING", {
      linkedServerId: values.linkedServer.id,
      currentPlayersPresent: !playerCounts.currentMissing,
      maxPlayersPresent: !playerCounts.maxMissing,
    });
  }
  const playerCountStatus: PlayerCountStatus = playerCounts.currentMissing || playerCounts.maxMissing ? "stale" : "fresh";
  if (!playerCounts.currentMissing && playerCounts.current_players === 0) {
    console.log("DZN EXPLICIT ZERO PLAYER COUNT HANDLED", {
      linkedServerId: values.linkedServer.id,
      max_players: playerCounts.max_players,
    });
  }
  const hashInput = JSON.stringify({
    hostname: values.hostname ?? null,
    description: values.description ?? null,
    maxPlayers: playerCounts.max_players,
    currentPlayers: playerCounts.current_players,
    ipAddress: values.ipAddress ?? null,
    gamePort: values.gamePort ?? null,
    queryPort: values.queryPort ?? null,
    mapName: values.mapName ?? null,
    mission: values.mission ?? null,
    serverStatus: values.serverStatus ?? null,
    isOnline: values.isOnline,
    game: values.game ?? null,
    platform: values.platform ?? null,
    serverMode,
  });

  return {
    hostname: cleanString(values.hostname),
    description: cleanString(values.description),
    max_players: playerCounts.max_players,
    current_players: playerCounts.current_players,
    ip_address: cleanString(values.ipAddress),
    game_port: cleanNumber(values.gamePort),
    query_port: cleanNumber(values.queryPort),
    map_name: cleanString(values.mapName),
    mission: cleanString(values.mission),
    server_status: cleanString(values.serverStatus),
    is_online: values.isOnline,
    game: cleanString(values.game),
    platform: cleanString(values.platform),
    server_mode: serverMode,
    server_mode_source: manualMode ? "manual" : "auto",
    raw_metadata: rawMetadata,
    metadata_hash: await sha256(hashInput),
    metadata_last_checked_at: values.now,
    player_count_last_checked_at: values.now,
    player_count_source: rawMetadata.source === "MOCK_NITRADO" ? "mock_nitrado" : "nitrado",
    player_count_status: playerCountStatus,
  };
}

function buildMetadataChanges(linkedServer: LinkedServerMetadataRow, metadata: LinkedServerMetadata, displayName: string) {
  const comparisons: Array<[string, unknown, unknown]> = [
    ["display_name", linkedServer.display_name ?? linkedServer.server_name, displayName],
    ["hostname", linkedServer.hostname, metadata.hostname],
    ["max_players", linkedServer.max_players ?? null, metadata.max_players],
    ["current_players", linkedServer.current_players ?? null, metadata.current_players],
    ["ip_address", linkedServer.ip_address, metadata.ip_address],
    ["server_status", linkedServer.server_status, metadata.server_status],
    ["server_mode", linkedServer.server_mode, metadata.server_mode],
  ];
  return comparisons
    .filter(([, previous, next]) => normalizeCompare(previous) !== normalizeCompare(next))
    .map(([field, previous, next]) => ({ field, previous: previous ?? null, next: next ?? null }));
}

async function getNitradoTokenForLinkedServer(env: Env, linkedServer: LinkedServerMetadataRow) {
  if (!env.TOKEN_ENCRYPTION_KEY) throw new Error("TOKEN_ENCRYPTION_KEY is not configured");
  const db = requireDb(env);
  const row = await db
    .prepare(
      `SELECT encrypted_token, token_iv, token_auth_tag
       FROM nitrado_connections
       WHERE user_id = ? AND linked_server_id = ?
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`,
    )
    .bind(linkedServer.user_id, linkedServer.id)
    .first<{ encrypted_token: string; token_iv: string; token_auth_tag: string }>();
  if (!row) throw new Error("No Nitrado token found for this linked server");
  return decryptToken(row.encrypted_token, row.token_iv, row.token_auth_tag, env.TOKEN_ENCRYPTION_KEY);
}

async function ensureServerMetadataVersionsTable(env: Env) {
  const db = requireDb(env);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS server_metadata_versions (
        id TEXT PRIMARY KEY,
        linked_server_id TEXT NOT NULL,
        metadata_hash TEXT,
        changes_json TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(linked_server_id) REFERENCES linked_servers(id)
      )`,
    )
    .run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_server_metadata_versions_linked_server_id ON server_metadata_versions(linked_server_id)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_server_metadata_versions_created_at ON server_metadata_versions(created_at)").run();
}

function rowToMetadata(row: LinkedServerMetadataRow) {
  return {
    display_name: firstString(row.display_name, row.hostname, row.server_name, row.nitrado_service_name),
    hostname: row.hostname,
    max_players: row.max_players,
    current_players: row.current_players,
    ip_address: row.ip_address,
    server_status: row.server_status,
    server_mode: row.server_mode ?? row.server_type,
    server_mode_source: row.server_mode_source ?? null,
    metadata_last_checked_at: row.metadata_last_checked_at,
    metadata_last_changed_at: row.metadata_last_changed_at,
    metadata_source: "nitrado",
    player_count_last_checked_at: row.player_count_last_checked_at,
    player_count_source: row.player_count_source ?? "nitrado",
    player_count_status: normalizePlayerCountStatus(row.player_count_status),
  };
}

function findRecordByKey(value: unknown, key: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const direct = value[key];
  if (isRecord(direct)) return direct;
  for (const child of Object.values(value)) {
    const found = findRecordByKey(child, key);
    if (found) return found;
  }
  return null;
}

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function firstNumber(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

export function parseNitradoPlayerCountPair(...values: unknown[]): { current: number; max: number } | null {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const match = value.trim().match(/^(\d+)\s*\/\s*(\d+)$/);
    if (!match) continue;
    const current = Number(match[1]);
    const max = Number(match[2]);
    if (Number.isFinite(current) && Number.isFinite(max)) return { current, max };
  }
  return null;
}

export function extractNitradoOnlinePlayerCount(payload: unknown): number | null {
  const explicitListCount = countExplicitOnlinePlayerList(payload);
  if (explicitListCount !== null) return explicitListCount;
  const directNumber = firstNumberFromPlayerCountKeys(payload);
  if (directNumber !== null) return directNumber;
  return countPlayerList(payload);
}

export function resolveNitradoCurrentPlayerCount(values: {
  livePlayerCount?: { currentPlayers?: number | null; source?: string | null } | null;
  gameserverCurrentPlayers?: number | null | undefined;
}): NitradoCurrentPlayerResolution {
  const liveCurrentPlayers = cleanNumber(values.livePlayerCount?.currentPlayers);
  const metadataCurrentPlayers = cleanNumber(values.gameserverCurrentPlayers);

  if (liveCurrentPlayers !== null && metadataCurrentPlayers !== null) {
    if (liveCurrentPlayers === 0 && metadataCurrentPlayers > 0) {
      return {
        currentPlayers: metadataCurrentPlayers,
        source: "gameservers_metadata",
        conflict: true,
        liveCurrentPlayers,
        metadataCurrentPlayers,
      };
    }

    return {
      currentPlayers: liveCurrentPlayers,
      source: "gameservers_games_players",
      conflict: false,
      liveCurrentPlayers,
      metadataCurrentPlayers,
    };
  }

  if (liveCurrentPlayers !== null) {
    return {
      currentPlayers: liveCurrentPlayers,
      source: "gameservers_games_players",
      conflict: false,
      liveCurrentPlayers,
      metadataCurrentPlayers,
    };
  }

  if (metadataCurrentPlayers !== null) {
    return {
      currentPlayers: metadataCurrentPlayers,
      source: "gameservers_metadata",
      conflict: false,
      liveCurrentPlayers,
      metadataCurrentPlayers,
    };
  }

  return {
    currentPlayers: null,
    source: "none",
    conflict: false,
    liveCurrentPlayers,
    metadataCurrentPlayers,
  };
}

export function resolveLivePlayerCounts(values: {
  currentPlayers: number | null | undefined;
  maxPlayers: number | null | undefined;
  existingCurrentPlayers: number | null | undefined;
  existingMaxPlayers: number | null | undefined;
}) {
  const rawCurrent = cleanNumber(values.currentPlayers);
  const rawMax = cleanNumber(values.maxPlayers);
  const currentMissing = rawCurrent === null;
  const maxMissing = rawMax === null;

  return {
    current_players: rawCurrent ?? cleanNumber(values.existingCurrentPlayers),
    max_players: rawMax ?? cleanNumber(values.existingMaxPlayers),
    currentMissing,
    maxMissing,
    player_count_status: currentMissing || maxMissing ? "stale" as const : "fresh" as const,
  };
}

function normalizePlayerCountStatus(value: unknown): PlayerCountStatus {
  if (value === "fresh" || value === "stale" || value === "unavailable" || value === "unknown") return value;
  return "unknown";
}

function firstNumberFromPlayerCountKeys(value: unknown): number | null {
  if (!isRecord(value)) return null;
  const explicitPair = parseNitradoPlayerCountPair(
    value.players,
    value.player_count,
    value.playerCount,
    value.current,
    value.online,
  );
  if (explicitPair) return explicitPair.current;
  const direct = firstNumber(
    value.current_players,
    value.currentPlayers,
    value.players_online,
    value.playersOnline,
    value.online_players,
    value.onlinePlayers,
    value.player_current,
    value.playerCurrent,
    value.player_count,
    value.playerCount,
    value.current,
    value.online,
  );
  if (direct !== null) return direct;
  for (const [key, child] of Object.entries(value)) {
    if (!/^(data|gameserver|query|status|players|playerlist|player_list|online_players|current_players)$/i.test(key)) continue;
    const nested = firstNumberFromPlayerCountKeys(child);
    if (nested !== null) return nested;
  }
  return null;
}

function countExplicitOnlinePlayerList(value: unknown): number | null {
  if (Array.isArray(value)) return value.length;
  if (!isRecord(value)) return null;
  for (const [key, child] of Object.entries(value)) {
    if (!/^(players|playerlist|player_list|online_players)$/i.test(key)) continue;
    const count = countLikelyPlayerList(child);
    if (count !== null) return count;
  }
  for (const [key, child] of Object.entries(value)) {
    if (!/^(data|gameserver|players|playerlist|player_list|online_players)$/i.test(key)) continue;
    const nested = countExplicitOnlinePlayerList(child);
    if (nested !== null) return nested;
  }
  return null;
}

function countLikelyPlayerList(value: unknown): number | null {
  if (Array.isArray(value)) return value.length;
  if (!isRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0) return 0;
  const countLikeKeys = entries.filter(([key]) => /^(current|online|players?|player_count|current_players|players_online|max|max_players|maxplayers|slots|status)$/i.test(key));
  if (countLikeKeys.length === entries.length) return null;
  return entries.length;
}

function countPlayerList(value: unknown): number | null {
  if (Array.isArray(value)) return value.length;
  if (!isRecord(value)) return null;
  for (const [key, child] of Object.entries(value)) {
    if (!/^(players|playerlist|player_list|online_players)$/i.test(key)) continue;
    if (Array.isArray(child)) return child.length;
    if (isRecord(child)) return Object.keys(child).length;
  }
  for (const [key, child] of Object.entries(value)) {
    if (!/^(data|gameserver|players|playerlist|player_list|online_players)$/i.test(key)) continue;
    const nested = countPlayerList(child);
    if (nested !== null) return nested;
  }
  return null;
}

function metadataOnlineValue(value: unknown) {
  return value && typeof value === "object" && "is_online" in value
    ? (value as { is_online?: boolean | number | null }).is_online ?? null
    : null;
}

function normalizeIpAddress(value: string | null) {
  if (!value) return null;
  const withoutProtocol = value.replace(/^https?:\/\//i, "");
  const withoutPort = withoutProtocol.split(":")[0]?.trim();
  return withoutPort || null;
}

export function detectPlatform(value: string) {
  if (/ps4|ps5|playstation|\bdayzps\b/i.test(value)) return "PlayStation";
  if (/xbox|\bdayzxb\b|\bxb\b/i.test(value)) return "Xbox";
  if (/pc|steam|standalone/i.test(value)) return "PC";
  return null;
}

function parseTags(value: string | null) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function safeRawMetadata(value: unknown, depth = 0): Record<string, unknown> {
  if (depth > 4 || !isRecord(value)) return {};
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (isSensitiveKey(key)) continue;
    if (child === null || typeof child === "string" || typeof child === "number" || typeof child === "boolean") {
      result[key] = child;
    } else if (Array.isArray(child)) {
      result[key] = child.slice(0, 20).map((item) => (isRecord(item) ? safeRawMetadata(item, depth + 1) : item)).filter((item) => item !== undefined);
    } else if (isRecord(child)) {
      result[key] = safeRawMetadata(child, depth + 1);
    }
  }
  return result;
}

function isSensitiveKey(key: string) {
  return /(password|passwd|secret|token|credential|mysql|^ftp$|ftp_|_ftp|ftpuser|ftp_user|authorization|auth)/i.test(key);
}

function cleanString(value: string | null | undefined) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 500) : null;
}

function cleanServiceId(value: unknown) {
  return typeof value === "string" && /^\d{3,32}$/.test(value.trim()) ? value.trim() : null;
}

function cleanNumber(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null;
}

function normalizeCompare(value: unknown) {
  if (value === null || value === undefined) return "";
  return String(value).trim().toLowerCase();
}
