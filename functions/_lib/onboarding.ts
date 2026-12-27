import { onboardingLocation } from "./geoip";
import { SERVER_MODES } from "../../lib/server-modes";
import { decryptToken, encryptToken } from "./crypto";
import { ensureLinkedServerMetadataColumns, requireDb } from "./db";
import { getOwnerEntitlements } from "./plans";
import type { Env, NitradoService, ServerType } from "./types";

export const LINKED_SERVER_ALLOWANCE_RESERVATION_TTL_MS = 30 * 60 * 1000;

export const LINKED_SERVER_ALLOWANCE_RESERVATIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS linked_server_allowance_reservations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  discord_user_id TEXT,
  linked_server_id TEXT,
  purpose TEXT NOT NULL DEFAULT 'onboarding',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'completed', 'released', 'expired')),
  expires_at TEXT NOT NULL,
  completed_at TEXT,
  released_at TEXT,
  expired_at TEXT,
  release_reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`;

export const LINKED_SERVER_ALLOWANCE_RESERVATIONS_INDEX_SQL = [
  "CREATE INDEX IF NOT EXISTS idx_lsar_user_status_expires ON linked_server_allowance_reservations(user_id, status, expires_at)",
  "CREATE INDEX IF NOT EXISTS idx_lsar_linked_server_status ON linked_server_allowance_reservations(linked_server_id, status)",
  "CREATE INDEX IF NOT EXISTS idx_lsar_discord_user_status ON linked_server_allowance_reservations(discord_user_id, status)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_lsar_active_linked_server ON linked_server_allowance_reservations(linked_server_id) WHERE status = 'active' AND linked_server_id IS NOT NULL",
] as const;

type ReservationStatus = "active" | "completed" | "released" | "expired";

type LinkedServerAllowanceReservationRow = {
  id: string;
  user_id: string;
  discord_user_id: string | null;
  linked_server_id: string | null;
  status: ReservationStatus;
  expires_at: string;
};

export type LinkedServerAllowanceUsage = {
  limit: number;
  used: number;
  remaining: number;
  canLinkMore: boolean;
};

export class LinkedServerAllowanceExceededError extends Error {
  readonly limit: number;
  readonly currentCount: number;

  constructor(limit: number, currentCount: number) {
    super(linkedServerAllowanceLimitMessage(limit));
    this.name = "LinkedServerAllowanceExceededError";
    this.limit = limit;
    this.currentCount = currentCount;
  }
}

export class LinkedServerOwnershipConflictError extends Error {
  readonly code = "nitrado_service_already_linked";

  constructor() {
    super("This Nitrado service is already linked to another DZN owner.");
    this.name = "LinkedServerOwnershipConflictError";
  }
}

export class LinkedServerIntegrityConflictError extends Error {
  readonly code = "linked_server_integrity_conflict";

  constructor(message = "Linked server state changed while saving. Refresh and try again.") {
    super(message);
    this.name = "LinkedServerIntegrityConflictError";
  }
}

export class NitradoTokenAssociationError extends Error {
  readonly code: "missing_nitrado_token" | "ambiguous_nitrado_token";

  constructor(code: "missing_nitrado_token" | "ambiguous_nitrado_token", message: string) {
    super(message);
    this.name = "NitradoTokenAssociationError";
    this.code = code;
  }
}

export type ActiveNitradoServiceLinkedServerRow = {
  id: string;
  user_id: string;
  guild_id: string | null;
  discord_guild_id: string | null;
  status: string | null;
};

type NitradoConnectionTokenRow = {
  id: string;
  encrypted_token: string;
  token_iv: string;
  token_auth_tag: string;
};

export const serverTypes: ServerType[] = SERVER_MODES.map((mode) => mode.type);
export const allowedTags = [
  "Raid Focused",
  "Factions",
  "Base Building",
  "Trader / Economy",
  "Events",
  "Survival",
  "Hardcore",
  "No Base Decay",
  "Custom Maps",
  "Weekend Raids",
  "KOS",
  "Active Admins",
  "New Player Friendly",
  "Roleplay",
  "Modded",
];

export function validateServerType(value: string): value is ServerType {
  return serverTypes.includes(value as ServerType);
}

export function normalizeTags(tags: unknown) {
  if (!Array.isArray(tags)) return [];
  return tags
    .filter((tag): tag is string => typeof tag === "string" && allowedTags.includes(tag))
    .slice(0, 5);
}

export function publicSlug(name: string) {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return slug || `server-${Date.now()}`;
}

export async function uniquePublicSlug(env: Env, name: string, linkedServerId?: string) {
  const db = requireDb(env);
  const base = publicSlug(name);
  for (let index = 0; index < 50; index += 1) {
    const candidate = index === 0 ? base : `${base}-${index + 1}`;
    const existing = await db
      .prepare("SELECT id FROM linked_servers WHERE public_slug = ? LIMIT 1")
      .bind(candidate)
      .first<{ id: string }>();
    if (!existing || existing.id === linkedServerId) return candidate;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function ensureDraftLinkedServer(
  env: Env,
  userId: string,
  discordGuildId: string,
  serverType: ServerType,
  tags: string[],
  serverCategory?: string | null,
) {
  const db = requireDb(env);
  await ensureLinkedServerMetadataColumns(env);
  await ensureLinkedServerAllowanceReservationSchema(env);
  const guild = await db
    .prepare("SELECT id, guild_id FROM discord_guilds WHERE guild_id = ? AND owner_user_id = ? LIMIT 1")
    .bind(discordGuildId, userId)
    .first<{ id: string; guild_id: string }>();

  if (!guild) throw new Error("Discord guild not found");
  const owner = await db
    .prepare("SELECT discord_id FROM users WHERE id = ? LIMIT 1")
    .bind(userId)
    .first<{ discord_id: string }>();

  const existingDraft = await db
    .prepare(
      `SELECT id
       FROM linked_servers
       WHERE user_id = ?
         AND lower(COALESCE(status, 'pending')) = 'pending'
         AND (nitrado_service_id IS NULL OR nitrado_service_id = '')
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`,
    )
    .bind(userId)
    .first<{ id: string }>();
  const linkedServerId = existingDraft?.id ?? crypto.randomUUID();
  const reservation = await reserveLinkedServerAllowance(env, {
    userId,
    discordUserId: owner?.discord_id ?? null,
    linkedServerId,
  });
  if (!reservation.ok) {
    throw new LinkedServerAllowanceExceededError(reservation.limit, reservation.currentCount);
  }

  try {
    if (existingDraft) {
      await db
        .prepare(
          `UPDATE linked_servers SET
            guild_id = ?,
            discord_guild_id = ?,
            server_name = ?,
            server_type = ?,
            server_category = COALESCE(?, server_category),
            tags_json = ?,
            status = 'pending',
            updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        )
        .bind(guild.guild_id, guild.id, "Pending Nitrado Service", serverType, serverCategory ?? null, JSON.stringify(tags), linkedServerId)
        .run();
      return linkedServerId;
    }

    await db
      .prepare(
        `INSERT INTO linked_servers (
          id, user_id, guild_id, discord_guild_id, server_name, server_type, server_category, tags_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      )
      .bind(
        linkedServerId,
        userId,
        guild.guild_id,
        guild.id,
        "Pending Nitrado Service",
        serverType,
        serverCategory ?? null,
        JSON.stringify(tags),
      )
      .run();
  } catch (error) {
    await releaseLinkedServerAllowanceReservation(env, {
      reservationId: reservation.reservationId,
      reason: "draft_write_failed",
    }).catch(() => null);
    throw error;
  }

  return linkedServerId;
}

export async function getServerLinkLimitForUser(env: Env, userId: string, discordUserId?: string | null) {
  if (!discordUserId) return 1;
  const entitlements = await getOwnerEntitlements(env, discordUserId);
  return entitlements.max_linked_servers;
}

export async function countLinkedServersForUser(env: Env, userId: string, options: { now?: Date | string } = {}) {
  const db = requireDb(env);
  await ensureLinkedServerAllowanceReservationSchema(env);
  const nowIso = toIsoString(options.now);
  await expireLinkedServerAllowanceReservations(env, { userId, now: nowIso });
  const [linkedServerCount, reservationCount] = await Promise.all([
    countCommittedLinkedServersForUser(db, userId),
    countActiveLinkedServerAllowanceReservationsForUser(db, userId, nowIso),
  ]);
  return linkedServerCount + reservationCount;
}

export async function getLinkedServerAllowanceUsageForUser(
  env: Env,
  input: {
    userId: string;
    discordUserId?: string | null;
    limit?: number;
    now?: Date | string;
  },
): Promise<LinkedServerAllowanceUsage> {
  const limit = clampAllowanceLimit(
    typeof input.limit === "number" ? input.limit : await getServerLinkLimitForUser(env, input.userId, input.discordUserId),
  );
  const used = await countLinkedServersForUser(env, input.userId, { now: input.now });
  const remaining = Math.max(0, limit - used);
  return {
    limit,
    used,
    remaining,
    canLinkMore: remaining > 0,
  };
}

export async function storePendingNitradoToken(env: Env, userId: string, linkedServerId: string, token: string) {
  if (!env.TOKEN_ENCRYPTION_KEY) {
    await releaseLinkedServerAllowanceReservation(env, {
      userId,
      linkedServerId,
      reason: "missing_token_encryption_key",
    }).catch(() => null);
    throw new Error("TOKEN_ENCRYPTION_KEY is not configured");
  }
  const encrypted = await encryptToken(token, env.TOKEN_ENCRYPTION_KEY);
  const db = requireDb(env);
  try {
    const existingConnection = await getLatestNitradoConnectionForLinkedServer(env, userId, linkedServerId);
    if (existingConnection) {
      // D1 timestamps have second-level precision, so a timestamp comparison cannot
      // reliably distinguish a pre-save check from a token saved in the same second.
      // Invalidate those checks in the same transaction as the credential change.
      await db.batch([
        db.prepare(
          `UPDATE nitrado_connections
           SET encrypted_token = ?,
               token_iv = ?,
               token_auth_tag = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?
             AND user_id = ?
             AND linked_server_id = ?`,
        )
          .bind(encrypted.encryptedToken, encrypted.iv, encrypted.authTag, existingConnection.id, userId, linkedServerId),
        db.prepare(
          `DELETE FROM onboarding_checks
           WHERE linked_server_id = ?
             AND EXISTS (
               SELECT 1
               FROM nitrado_connections
               WHERE id = ?
                 AND user_id = ?
                 AND linked_server_id = ?
                 AND encrypted_token = ?
             )`,
        ).bind(linkedServerId, existingConnection.id, userId, linkedServerId, encrypted.encryptedToken),
      ]);
      return existingConnection.id;
    }

    const connectionId = crypto.randomUUID();
    await db.batch([
      db.prepare(
        `INSERT INTO nitrado_connections (
          id, user_id, linked_server_id, encrypted_token, token_iv, token_auth_tag, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      )
        .bind(connectionId, userId, linkedServerId, encrypted.encryptedToken, encrypted.iv, encrypted.authTag),
      db.prepare(
        `DELETE FROM onboarding_checks
         WHERE linked_server_id = ?
           AND EXISTS (
             SELECT 1
             FROM nitrado_connections
             WHERE id = ?
               AND user_id = ?
               AND linked_server_id = ?
               AND encrypted_token = ?
           )`,
      ).bind(linkedServerId, connectionId, userId, linkedServerId, encrypted.encryptedToken),
    ]);
    return connectionId;
  } catch (error) {
    await releaseLinkedServerAllowanceReservation(env, {
      userId,
      linkedServerId,
      reason: "nitrado_token_write_failed",
    }).catch(() => null);
    throw error;
  }
}

export async function getNitradoTokenForLinkedServer(env: Env, userId: string, linkedServerId: string) {
  if (!env.TOKEN_ENCRYPTION_KEY) throw new Error("TOKEN_ENCRYPTION_KEY is not configured");
  const row = await getLatestNitradoConnectionForLinkedServer(env, userId, linkedServerId);
  if (!row) return null;
  return decryptToken(row.encrypted_token, row.token_iv, row.token_auth_tag, env.TOKEN_ENCRYPTION_KEY);
}

export async function getLatestNitradoConnectionForLinkedServer(env: Env, userId: string, linkedServerId: string) {
  return requireDb(env)
    .prepare(
      `SELECT id, encrypted_token, token_iv, token_auth_tag
       FROM nitrado_connections
       WHERE user_id = ?
         AND linked_server_id = ?
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`,
    )
    .bind(userId, linkedServerId)
    .first<NitradoConnectionTokenRow>();
}

export async function getLatestNitradoToken(env: Env, userId: string) {
  if (!env.TOKEN_ENCRYPTION_KEY) throw new Error("TOKEN_ENCRYPTION_KEY is not configured");
  const db = requireDb(env);
  const row = await db
    .prepare(
      `SELECT encrypted_token, token_iv, token_auth_tag
       FROM nitrado_connections
       WHERE user_id = ?
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`,
    )
    .bind(userId)
    .first<{ encrypted_token: string; token_iv: string; token_auth_tag: string }>();

  if (!row) return null;
  return decryptToken(row.encrypted_token, row.token_iv, row.token_auth_tag, env.TOKEN_ENCRYPTION_KEY);
}

export async function linkNitradoConnectionToLinkedServer(env: Env, userId: string, fromLinkedServerId: string, toLinkedServerId: string) {
  const connection = await getLatestNitradoConnectionForLinkedServer(env, userId, fromLinkedServerId);
  if (!connection) {
    throw new NitradoTokenAssociationError(
      "missing_nitrado_token",
      "No saved Nitrado token was found for this onboarding draft. Re-validate your Nitrado token and try again.",
    );
  }
  if (fromLinkedServerId === toLinkedServerId) return connection.id;
  await requireDb(env)
    .prepare(
      `UPDATE nitrado_connections
       SET linked_server_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?
         AND user_id = ?
         AND linked_server_id = ?`,
    )
    .bind(toLinkedServerId, connection.id, userId, fromLinkedServerId)
    .run();
  return connection.id;
}

export async function linkLatestNitradoConnection(env: Env, userId: string, linkedServerId: string) {
  const db = requireDb(env);
  await db
    .prepare(
      `UPDATE nitrado_connections
       SET linked_server_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = (
         SELECT id FROM nitrado_connections
         WHERE user_id = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT 1
       )`,
    )
    .bind(linkedServerId, userId)
    .run();
}

export function findService(services: NitradoService[], id: string) {
  return services.find((service) => service.id === id) ?? null;
}

export async function findActiveLinkedServerByNitradoService(
  env: Env,
  serviceId: string,
  options: { excludeLinkedServerId?: string | null } = {},
): Promise<ActiveNitradoServiceLinkedServerRow | null> {
  const db = requireDb(env);
  const exclude = options.excludeLinkedServerId ?? null;
  return db
    .prepare(
      `SELECT id, user_id, guild_id, discord_guild_id, status
       FROM linked_servers
       WHERE nitrado_service_id = ?
         AND (? IS NULL OR id != ?)
         AND lower(COALESCE(status, 'pending')) != 'merged'
         AND lower(COALESCE(status, 'pending')) != 'deleted'
         AND (merged_into_server_id IS NULL OR merged_into_server_id = '')
       ORDER BY
         CASE WHEN lower(COALESCE(status, 'pending')) = 'live' THEN 0 ELSE 1 END,
         updated_at DESC,
         created_at DESC,
         id DESC
       LIMIT 1`,
    )
    .bind(serviceId, exclude, exclude)
    .first<ActiveNitradoServiceLinkedServerRow>();
}

export async function saveLinkedServerNitradoService(
  env: Env,
  linkedServerId: string,
  service: NitradoService,
  serverType: ServerType,
  tags: string[],
  serverCategory?: string | null,
) {
  const db = requireDb(env);
  await ensureLinkedServerMetadataColumns(env);
  await ensureLinkedServerAllowanceReservationSchema(env);
  const draft = await db
    .prepare(
      `SELECT linked_servers.id,
              linked_servers.user_id,
              linked_servers.guild_id,
              linked_servers.discord_guild_id,
              users.discord_id
       FROM linked_servers
       LEFT JOIN users ON users.id = linked_servers.user_id
       WHERE linked_servers.id = ?
       LIMIT 1`,
    )
    .bind(linkedServerId)
    .first<{ id: string; user_id: string; guild_id: string; discord_guild_id: string; discord_id: string | null }>();
  if (!draft) throw new Error("Linked server draft not found");

  const existingService = await findActiveLinkedServerByNitradoService(env, service.id, {
    excludeLinkedServerId: linkedServerId,
  });
  if (existingService && existingService.user_id !== draft.user_id) {
    await releaseLinkedServerAllowanceReservation(env, {
      userId: draft.user_id,
      linkedServerId,
      reason: "cross_owner_service_conflict",
    }).catch(() => null);
    throw new LinkedServerOwnershipConflictError();
  }

  const targetLinkedServerId = existingService?.id ?? linkedServerId;
  const geo = await onboardingLocation(db, service, existingService?.id);
  const slug = await uniquePublicSlug(env, service.name, targetLinkedServerId);
  let reservationId: string | null = null;
  if (existingService) {
    reservationId = (await getActiveLinkedServerAllowanceReservation(env, draft.user_id, linkedServerId))?.id ?? null;
  } else {
    const reservation = await reserveLinkedServerAllowance(env, {
      userId: draft.user_id,
      discordUserId: draft.discord_id,
      linkedServerId,
    });
    if (!reservation.ok) {
      throw new LinkedServerAllowanceExceededError(reservation.limit, reservation.currentCount);
    }
    reservationId = reservation.reservationId;
  }

  try {
    await db
      .prepare(
        `UPDATE linked_servers SET
          user_id = ?,
          guild_id = ?,
          discord_guild_id = ?,
          nitrado_service_id = ?,
          nitrado_service_name = ?,
          server_name = ?,
          server_type = CASE WHEN lower(status) = 'live' THEN server_type ELSE ? END,
          server_category = CASE WHEN lower(status) = 'live' THEN server_category ELSE COALESCE(?, server_category) END,
          tags_json = ?,
          region = ?,
          game = ?,
          platform = ?,
          ip_address = ?,
          player_slots = ?,
          geo_latitude = ?, geo_longitude = ?, geo_country = ?, geo_region = ?,
          geo_city = ?, geo_timezone = ?, geo_source = ?, geo_last_checked_at = ?,
          status = CASE WHEN lower(COALESCE(status, 'pending')) = 'live' THEN status ELSE 'pending' END,
          public_slug = ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      )
      .bind(
        draft.user_id,
        draft.guild_id,
        draft.discord_guild_id,
        service.id,
        service.name,
        service.name,
        serverType,
        serverCategory ?? null,
        JSON.stringify(tags),
        service.ipAddress ?? service.region ?? null,
        service.game ?? null,
        service.platform ?? null,
        service.ipAddress ?? null,
        service.playerSlots ?? null,
        geo.latitude, geo.longitude, geo.country, geo.region,
        geo.city, geo.timezone, geo.source, geo.checkedAt,
        slug,
        targetLinkedServerId,
      )
      .run();

    if (existingService) {
      await db
        .prepare(
          `DELETE FROM linked_servers
           WHERE id = ?
             AND user_id = ?
             AND lower(COALESCE(status, 'pending')) = 'pending'
             AND (nitrado_service_id IS NULL OR nitrado_service_id = '')`,
        )
        .bind(linkedServerId, draft.user_id)
        .run();
    }

    if (reservationId) {
      if (existingService) {
        await releaseLinkedServerAllowanceReservation(env, {
          reservationId,
          reason: "service_already_attached",
        });
      } else {
        await completeLinkedServerAllowanceReservation(env, reservationId, targetLinkedServerId);
      }
    }
  } catch (error) {
    if (reservationId) {
      await releaseLinkedServerAllowanceReservation(env, {
        reservationId,
        reason: "service_attachment_failed",
      }).catch(() => null);
    }
    if (isLocalDatabaseIntegrityConflict(error)) {
      const canonical = await findActiveLinkedServerByNitradoService(env, service.id).catch(() => null);
      if (canonical && canonical.user_id !== draft.user_id) throw new LinkedServerOwnershipConflictError();
      if (canonical?.id) return canonical.id;
      throw new LinkedServerIntegrityConflictError();
    }
    throw error;
  }

  return targetLinkedServerId;
}

export function isLocalDatabaseIntegrityConflict(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /unique constraint|constraint failed|sqlite_constraint|d1_error/i.test(message)
    && /linked_servers|nitrado_service_id|idx_linked_servers_active_service_id|nitrado_connections|linked_server_allowance_reservations|idx_lsar_active_linked_server/i.test(message);
}

export async function ensureLinkedServerAllowanceReservationSchema(env: Env) {
  const db = requireDb(env);
  await db.prepare(LINKED_SERVER_ALLOWANCE_RESERVATIONS_TABLE_SQL).run();
  for (const statement of LINKED_SERVER_ALLOWANCE_RESERVATIONS_INDEX_SQL) {
    await db.prepare(statement).run();
  }
}

export async function reserveLinkedServerAllowance(
  env: Env,
  input: {
    userId: string;
    discordUserId?: string | null;
    linkedServerId?: string | null;
    now?: Date | string;
    ttlMs?: number;
  },
): Promise<
  | { ok: true; reservationId: string; expiresAt: string; reused: boolean }
  | { ok: false; limit: number; currentCount: number }
> {
  await ensureLinkedServerAllowanceReservationSchema(env);
  const db = requireDb(env);
  const nowIso = toIsoString(input.now);
  await expireLinkedServerAllowanceReservations(env, { userId: input.userId, now: nowIso });

  if (input.linkedServerId) {
    const existing = await getActiveLinkedServerAllowanceReservation(env, input.userId, input.linkedServerId, nowIso);
    if (existing) {
      return { ok: true, reservationId: existing.id, expiresAt: existing.expires_at, reused: true };
    }
  }

  const limit = clampAllowanceLimit(await getServerLinkLimitForUser(env, input.userId, input.discordUserId));
  const reservationId = crypto.randomUUID();
  const expiresAt = new Date(new Date(nowIso).getTime() + (input.ttlMs ?? LINKED_SERVER_ALLOWANCE_RESERVATION_TTL_MS)).toISOString();
  let insertResult: D1Result;
  try {
    insertResult = await db
      .prepare(
        `INSERT INTO linked_server_allowance_reservations (
          id, user_id, discord_user_id, linked_server_id, purpose, status, expires_at, created_at, updated_at
        )
        SELECT ?, ?, ?, ?, 'onboarding', 'active', ?, ?, ?
        WHERE ? > (
          SELECT
            (SELECT COUNT(*)
             FROM linked_servers
             WHERE user_id = ?
               AND lower(COALESCE(status, 'pending')) NOT IN ('deleted', 'merged')
               AND (merged_into_server_id IS NULL OR merged_into_server_id = '')
               AND nitrado_service_id IS NOT NULL
               AND nitrado_service_id != '')
            +
            (SELECT COUNT(*)
             FROM linked_server_allowance_reservations reservations
             WHERE reservations.user_id = ?
               AND reservations.status = 'active'
               AND reservations.expires_at > ?
               AND NOT EXISTS (
                 SELECT 1
                 FROM linked_servers
                 WHERE linked_servers.id = reservations.linked_server_id
                   AND linked_servers.user_id = reservations.user_id
                   AND lower(COALESCE(linked_servers.status, 'pending')) NOT IN ('deleted', 'merged')
                   AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
                   AND linked_servers.nitrado_service_id IS NOT NULL
                   AND linked_servers.nitrado_service_id != ''
               ))
        )`,
      )
      .bind(
        reservationId,
        input.userId,
        input.discordUserId ?? null,
        input.linkedServerId ?? null,
        expiresAt,
        nowIso,
        nowIso,
        limit,
        input.userId,
        input.userId,
        nowIso,
      )
      .run();
  } catch (error) {
    if (input.linkedServerId && isLocalDatabaseIntegrityConflict(error)) {
      const existing = await getActiveLinkedServerAllowanceReservation(env, input.userId, input.linkedServerId, nowIso);
      if (existing) return { ok: true, reservationId: existing.id, expiresAt: existing.expires_at, reused: true };
    }
    throw error;
  }
  if (Number(insertResult.meta?.changes ?? 0) > 0) {
    return { ok: true, reservationId, expiresAt, reused: false };
  }

  const currentCount = await countLinkedServersForUser(env, input.userId, { now: nowIso });
  return { ok: false, limit, currentCount };
}

export async function completeLinkedServerAllowanceReservation(
  env: Env,
  reservationId: string,
  linkedServerId: string,
  now: Date | string = new Date(),
) {
  await ensureLinkedServerAllowanceReservationSchema(env);
  const nowIso = toIsoString(now);
  await requireDb(env)
    .prepare(
      `UPDATE linked_server_allowance_reservations
       SET status = 'completed',
           linked_server_id = COALESCE(linked_server_id, ?),
           completed_at = COALESCE(completed_at, ?),
           updated_at = ?
       WHERE id = ?
         AND status = 'active'`,
    )
    .bind(linkedServerId, nowIso, nowIso, reservationId)
    .run();
}

export async function releaseLinkedServerAllowanceReservation(
  env: Env,
  input: {
    reservationId?: string | null;
    userId?: string | null;
    linkedServerId?: string | null;
    reason?: string | null;
    now?: Date | string;
  },
) {
  if (!input.reservationId && (!input.userId || !input.linkedServerId)) return;
  await ensureLinkedServerAllowanceReservationSchema(env);
  const nowIso = toIsoString(input.now);
  if (input.userId) await expireLinkedServerAllowanceReservations(env, { userId: input.userId, now: nowIso });
  const reason = input.reason ?? "released";
  const db = requireDb(env);
  if (input.reservationId) {
    await db
      .prepare(
        `UPDATE linked_server_allowance_reservations
         SET status = 'released',
             released_at = COALESCE(released_at, ?),
             release_reason = COALESCE(release_reason, ?),
             updated_at = ?
         WHERE id = ?
           AND status = 'active'`,
      )
      .bind(nowIso, reason, nowIso, input.reservationId)
      .run();
    return;
  }

  await db
    .prepare(
      `UPDATE linked_server_allowance_reservations
       SET status = 'released',
           released_at = COALESCE(released_at, ?),
           release_reason = COALESCE(release_reason, ?),
           updated_at = ?
       WHERE user_id = ?
         AND linked_server_id = ?
         AND status = 'active'`,
    )
    .bind(nowIso, reason, nowIso, input.userId, input.linkedServerId)
    .run();
}

export async function expireLinkedServerAllowanceReservations(
  env: Env,
  input: { userId?: string | null; now?: Date | string } = {},
) {
  const db = requireDb(env);
  const nowIso = toIsoString(input.now);
  const statement = input.userId
    ? db
        .prepare(
          `UPDATE linked_server_allowance_reservations
           SET status = 'expired',
               expired_at = COALESCE(expired_at, ?),
               updated_at = ?
           WHERE user_id = ?
             AND status = 'active'
             AND expires_at <= ?`,
        )
        .bind(nowIso, nowIso, input.userId, nowIso)
    : db
        .prepare(
          `UPDATE linked_server_allowance_reservations
           SET status = 'expired',
               expired_at = COALESCE(expired_at, ?),
               updated_at = ?
           WHERE status = 'active'
             AND expires_at <= ?`,
        )
        .bind(nowIso, nowIso, nowIso);
  await statement.run();
}

export async function getActiveLinkedServerAllowanceReservation(
  env: Env,
  userId: string,
  linkedServerId: string,
  now: Date | string = new Date(),
) {
  await ensureLinkedServerAllowanceReservationSchema(env);
  const nowIso = toIsoString(now);
  await expireLinkedServerAllowanceReservations(env, { userId, now: nowIso });
  return requireDb(env)
    .prepare(
      `SELECT id, user_id, discord_user_id, linked_server_id, status, expires_at
       FROM linked_server_allowance_reservations
       WHERE user_id = ?
         AND linked_server_id = ?
         AND status = 'active'
         AND expires_at > ?
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
    )
    .bind(userId, linkedServerId, nowIso)
    .first<LinkedServerAllowanceReservationRow>();
}

export function linkedServerAllowanceLimitMessage(limit: number) {
  return `Your current plan allows ${limit} linked server${limit === 1 ? "" : "s"}. Upgrade to add more.`;
}

async function countCommittedLinkedServersForUser(db: D1Database, userId: string) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM linked_servers
       WHERE user_id = ?
         AND lower(COALESCE(status, 'pending')) NOT IN ('deleted', 'merged')
         AND (merged_into_server_id IS NULL OR merged_into_server_id = '')
         AND nitrado_service_id IS NOT NULL
         AND nitrado_service_id != ''`,
    )
    .bind(userId)
    .first<{ count: number }>();
  return Number(row?.count ?? 0);
}

async function countActiveLinkedServerAllowanceReservationsForUser(db: D1Database, userId: string, nowIso: string) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM linked_server_allowance_reservations reservations
       WHERE reservations.user_id = ?
         AND reservations.status = 'active'
         AND reservations.expires_at > ?
         AND NOT EXISTS (
           SELECT 1
           FROM linked_servers
           WHERE linked_servers.id = reservations.linked_server_id
             AND linked_servers.user_id = reservations.user_id
             AND lower(COALESCE(linked_servers.status, 'pending')) NOT IN ('deleted', 'merged')
             AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
             AND linked_servers.nitrado_service_id IS NOT NULL
             AND linked_servers.nitrado_service_id != ''
         )`,
    )
    .bind(userId, nowIso)
    .first<{ count: number }>();
  return Number(row?.count ?? 0);
}

function toIsoString(value: Date | string | undefined) {
  if (typeof value === "string") return value;
  return (value ?? new Date()).toISOString();
}

function clampAllowanceLimit(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}
