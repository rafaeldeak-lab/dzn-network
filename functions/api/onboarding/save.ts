import { trackingBlock } from "../../_lib/tracking-platform";
import { isPrivateRental } from "../../_lib/private-xbox";
import { ensureLinkedServerMetadataColumns, getSessionUser, requireDb } from "../../_lib/db";
import { geolocateServerIp, normalizeIp } from "../../_lib/geoip";
import { json, methodNotAllowed, readJson } from "../../_lib/http";
import { isMockAuth, isMockNitrado } from "../../_lib/mock";
import { fetchMockNitradoServices, fetchNitradoServices } from "../../_lib/nitrado";
import {
  completeLinkedServerAllowanceReservation,
  findActiveLinkedServerByNitradoService,
  findService,
  getActiveLinkedServerAllowanceReservation,
  getNitradoTokenForLinkedServer,
  isLocalDatabaseIntegrityConflict,
  linkNitradoConnectionToLinkedServer,
  LinkedServerIntegrityConflictError,
  LinkedServerOwnershipConflictError,
  NitradoTokenAssociationError,
  linkedServerAllowanceLimitMessage,
  normalizeTags,
  releaseLinkedServerAllowanceReservation,
  reserveLinkedServerAllowance,
  uniquePublicSlug,
  validateServerType,
} from "../../_lib/onboarding";
import { validatePublicListingInput, type PublicListingInput } from "../../_lib/review-moderation";
import { recordDiscordServerAnnouncementEvent } from "../../_lib/discord-server-announcements";
import { ensureAutomationRowsForLinkedServers } from "../../_lib/automation";
import { saveBotOnboardingConfig } from "../../_lib/ctf-tournaments";
import { onboardingCategory } from "../../_lib/server-categories";
import { canAccessOwnerOnboarding, OWNER_ONBOARDING_PLAN_REQUIRED } from "../../_lib/owner-onboarding-access";
import type { Env, PagesFunction } from "../../_lib/types";

type SaveBody = {
  discordGuildId?: string;
  serverType?: string;
  server_category?: string | null;
  tags?: string[];
  nitradoServiceId?: string;
  linkedServerId?: string;
  tournamentChannelId?: string;
  botAccessToken?: string;
} & PublicListingInput;

export const onRequest: PagesFunction = async ({ request, env, waitUntil }) => {
  if (request.method !== "POST") return methodNotAllowed();

  const user = await getSessionUser(env, request);
  if (!user && !isMockAuth(env.MOCK_AUTH)) return json({ error: "Unauthorized" }, { status: 401 });
  if (!user) return json({ error: "Authenticated user is required" }, { status: 401 });
  if (!await canAccessOwnerOnboarding(env, user)) {
    return json({ error: OWNER_ONBOARDING_PLAN_REQUIRED.message, error_code: OWNER_ONBOARDING_PLAN_REQUIRED.code }, { status: 403 });
  }

  const body = await readJson<SaveBody>(request);
  if (!body.discordGuildId || !body.nitradoServiceId || !body.serverType) {
    return json({ error: "Missing onboarding fields" }, { status: 400 });
  }
  if (!validateServerType(body.serverType)) {
    return json({ error: "Invalid server type" }, { status: 400 });
  }
  const { category: serverCategory, valid } = onboardingCategory(body.serverType, body.server_category);
  if (!valid) {
    return json({ error: "Invalid server category" }, { status: 400 });
  }

  const userId = user.id;
  const db = requireDb(env);
  await ensureLinkedServerMetadataColumns(env);
  const guild = await db
    .prepare("SELECT id, guild_id, name FROM discord_guilds WHERE guild_id = ? AND owner_user_id = ? LIMIT 1")
    .bind(body.discordGuildId, userId)
    .first<{ id: string; guild_id: string; name: string }>();
  if (!guild) return json({ error: "Discord guild not found" }, { status: 400 });

  const requestedLinkedServerId = sanitizeLinkedServerId(body.linkedServerId);
  let tokenContext: SaveTokenContext | null = null;
  if (isMockNitrado(env.MOCK_NITRADO)) {
    tokenContext = { linkedServerId: requestedLinkedServerId, token: "" };
  } else {
    try {
      tokenContext = await resolveNitradoTokenForOnboardingSave(env, userId, requestedLinkedServerId);
    } catch (error) {
      if (error instanceof NitradoTokenAssociationError) {
        return json({ error: error.message, error_code: error.code }, { status: 409 });
      }
      const tokenReadError = classifyNitradoTokenReadError(error);
      if (tokenReadError) {
        return json({ error: tokenReadError.message, error_code: tokenReadError.code }, { status: 500 });
      }
      throw error;
    }
  }

  const services = isMockNitrado(env.MOCK_NITRADO)
    ? await fetchMockNitradoServices()
    : await fetchNitradoServices(tokenContext.token);
  const service = findService(services, body.nitradoServiceId);
  if (!service) return json({ error: "DayZ Nitrado service not found" }, { status: 400 });
  const blocked = !isMockNitrado(env.MOCK_NITRADO) && trackingBlock(service);
  if (blocked) return json({error:blocked}, {status:400});
  if (await isPrivateRental(service.id)) return json({ error: "Private Xbox tests use direct setup only." }, { status: 403 });

  const tags = normalizeTags(body.tags);
  const publicListing = validatePublicListingInput(body);
  if (!publicListing.ok) return json({ error: publicListing.error }, { status: 400 });
  const publicListingUpdatedAt = hasPublicListingValue(publicListing.value) ? new Date().toISOString() : null;
  const serviceRegion = publicRegionForService(service.region, service.ipAddress);
  const geo = await geolocateServerIp(service.ipAddress ?? null, { regionHint: serviceRegion }).catch((error) => {
    console.warn("DZN server GeoIP lookup skipped", error instanceof Error ? error.message : "unknown error");
    return null;
  });
  const existingSameService = await findActiveLinkedServerByNitradoService(env, service.id);
  if (existingSameService && existingSameService.user_id !== userId) {
    if (tokenContext?.linkedServerId) {
      await releaseLinkedServerAllowanceReservation(env, {
        userId,
        linkedServerId: tokenContext.linkedServerId,
        reason: "cross_owner_service_conflict",
      }).catch(() => null);
    }
    return json({
      error: new LinkedServerOwnershipConflictError().message,
      error_code: "nitrado_service_already_linked",
    }, { status: 409 });
  }
  const exactDraft = tokenContext?.linkedServerId
    ? await findReusableDraftById(env, userId, tokenContext.linkedServerId)
    : null;
  let fallbackDraft: { id: string } | null = null;
  if (!tokenContext?.linkedServerId) {
    try {
      fallbackDraft = await findSingleReusableDraftForUser(env, userId);
    } catch (error) {
      if (error instanceof NitradoTokenAssociationError) {
        return json({ error: error.message, error_code: error.code }, { status: 409 });
      }
      throw error;
    }
  }
  const reusableDraft = exactDraft ?? fallbackDraft;
  if (tokenContext?.linkedServerId && !exactDraft && !existingSameService) {
    return json({
      error: "The saved Nitrado token is not associated with this onboarding server. Re-validate the intended service and try again.",
      error_code: "missing_nitrado_token",
    }, { status: 409 });
  }
  const existingDraft = existingSameService ? null : reusableDraft;
  const draftToCleanupAfterSameOwnerReuse = existingSameService ? reusableDraft : null;

  let linkedServerId: string;
  let createdNewLinkedServer = false;
  let allowanceReservationId: string | null = null;
  let allowanceReservationSuccessAction: "complete" | "release" | null = null;

  try {
    if (existingSameService || existingDraft) {
      linkedServerId = (existingSameService ?? existingDraft)?.id ?? "";
      if (existingDraft) {
        const reservation = await reserveLinkedServerAllowance(env, {
          userId,
          discordUserId: user.discord_id,
          linkedServerId: existingDraft.id,
        });
        if (!reservation.ok) {
          return json({ error: linkedServerAllowanceLimitMessage(reservation.limit) }, { status: 402 });
        }
        allowanceReservationId = reservation.reservationId;
        allowanceReservationSuccessAction = "complete";
      } else if (reusableDraft) {
        allowanceReservationId = (await getActiveLinkedServerAllowanceReservation(env, userId, reusableDraft.id))?.id ?? null;
        allowanceReservationSuccessAction = allowanceReservationId ? "release" : null;
      }
      const slug = await uniquePublicSlug(env, service.name, linkedServerId);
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
            geo_latitude = ?,
            geo_longitude = ?,
            geo_country = ?,
            geo_region = ?,
            geo_city = ?,
            geo_timezone = ?,
            geo_source = ?,
            geo_last_checked_at = ?,
            public_short_description = ?,
            public_description = ?,
            public_discord_invite = ?,
            public_website_url = ?,
            public_rules = ?,
            public_language = ?,
            public_region_label = ?,
            public_listing_updated_at = ?,
            status = CASE WHEN lower(COALESCE(status, 'pending')) = 'live' THEN status ELSE 'pending' END,
            public_slug = ?,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
        )
        .bind(
          userId,
          guild.guild_id,
          guild.id,
          service.id,
          service.name,
          service.name,
          body.serverType,
          serverCategory,
          JSON.stringify(tags),
          serviceRegion,
          service.game ?? null,
          service.platform ?? null,
          service.ipAddress ?? null,
          service.playerSlots ?? null,
          geo?.latitude ?? null,
          geo?.longitude ?? null,
          geo?.country ?? null,
          geo?.region ?? null,
          geo?.city ?? null,
          geo?.timezone ?? null,
          geo?.source ?? null,
          geo ? new Date().toISOString() : null,
          publicListing.value.public_short_description,
          publicListing.value.public_description,
          publicListing.value.public_discord_invite,
          publicListing.value.public_website_url,
          publicListing.value.public_rules,
          publicListing.value.public_language,
          publicListing.value.public_region_label,
          publicListingUpdatedAt,
          slug,
          linkedServerId,
        )
        .run();
      if (geo) console.log("DZN SERVER GEO LOCATION UPDATED", { linkedServerId, source: geo.source, approximate: geo.approximate });
    } else {
      linkedServerId = crypto.randomUUID();
      const reservation = await reserveLinkedServerAllowance(env, {
        userId,
        discordUserId: user.discord_id,
        linkedServerId,
      });
      if (!reservation.ok) {
        return json({ error: linkedServerAllowanceLimitMessage(reservation.limit) }, { status: 402 });
      }
      allowanceReservationId = reservation.reservationId;
      allowanceReservationSuccessAction = "complete";
      createdNewLinkedServer = true;
      const slug = await uniquePublicSlug(env, service.name, linkedServerId);
      await db
        .prepare(
          `INSERT INTO linked_servers (
            id, user_id, guild_id, discord_guild_id, nitrado_service_id, nitrado_service_name,
            server_name, server_type, server_category, tags_json, region, game, platform, ip_address, player_slots,
            geo_latitude, geo_longitude, geo_country, geo_region, geo_city, geo_timezone, geo_source, geo_last_checked_at,
            public_short_description, public_description, public_discord_invite, public_website_url, public_rules,
            public_language, public_region_label, public_listing_updated_at,
            status, public_slug, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        )
        .bind(
          linkedServerId,
          userId,
          guild.guild_id,
          guild.id,
          service.id,
          service.name,
          service.name,
          body.serverType,
          serverCategory,
          JSON.stringify(tags),
          serviceRegion,
          service.game ?? null,
          service.platform ?? null,
          service.ipAddress ?? null,
          service.playerSlots ?? null,
          geo?.latitude ?? null,
          geo?.longitude ?? null,
          geo?.country ?? null,
          geo?.region ?? null,
          geo?.city ?? null,
          geo?.timezone ?? null,
          geo?.source ?? null,
          geo ? new Date().toISOString() : null,
          publicListing.value.public_short_description,
          publicListing.value.public_description,
          publicListing.value.public_discord_invite,
          publicListing.value.public_website_url,
          publicListing.value.public_rules,
          publicListing.value.public_language,
          publicListing.value.public_region_label,
          publicListingUpdatedAt,
          slug,
        )
        .run();
      if (geo) console.log("DZN SERVER GEO LOCATION UPDATED", { linkedServerId, source: geo.source, approximate: geo.approximate });
    }

    if (tokenContext?.linkedServerId) {
      await linkNitradoConnectionToLinkedServer(env, userId, tokenContext.linkedServerId, linkedServerId);
    }
    if (draftToCleanupAfterSameOwnerReuse) {
      await db
        .prepare(
          `DELETE FROM linked_servers
           WHERE id = ?
             AND user_id = ?
             AND lower(COALESCE(status, 'pending')) = 'pending'
             AND (nitrado_service_id IS NULL OR nitrado_service_id = '')`,
        )
        .bind(draftToCleanupAfterSameOwnerReuse.id, userId)
        .run();
    }
    await saveBotOnboardingConfig(env, {
      linkedServerId,
      discordGuildId: guild.guild_id,
      tournamentChannelId: body.tournamentChannelId,
      botAccessToken: body.botAccessToken,
    });
    await ensureAutomationRowsForLinkedServers(env);

    if (allowanceReservationId && allowanceReservationSuccessAction === "complete") {
      await completeLinkedServerAllowanceReservation(env, allowanceReservationId, linkedServerId);
    } else if (allowanceReservationId && allowanceReservationSuccessAction === "release") {
      await releaseLinkedServerAllowanceReservation(env, {
        reservationId: allowanceReservationId,
        reason: "service_already_attached",
      });
    }

    if (createdNewLinkedServer) {
      waitUntil(
        recordDiscordServerAnnouncementEvent(env, {
          eventType: "new_server",
          serverId: linkedServerId,
          reason: "onboarding_server_created",
        }).catch((error) => {
          console.warn("DZN Discord server announcement skipped", {
            linkedServerId,
            reason: error instanceof Error ? error.message : "unknown error",
          });
        }),
      );
    }
  } catch (error) {
    if (allowanceReservationId) {
      await releaseLinkedServerAllowanceReservation(env, {
        reservationId: allowanceReservationId,
        reason: "onboarding_save_failed",
      }).catch(() => null);
    }
    if (error instanceof LinkedServerIntegrityConflictError || error instanceof NitradoTokenAssociationError) {
      return json({ error: error.message, error_code: error.code }, { status: 409 });
    }
    if (error instanceof LinkedServerOwnershipConflictError) {
      return json({ error: error.message, error_code: error.code }, { status: 409 });
    }
    if (isLocalDatabaseIntegrityConflict(error)) {
      const canonical = await findActiveLinkedServerByNitradoService(env, service.id).catch(() => null);
      if (canonical && canonical.user_id !== userId) {
        return json({
          error: new LinkedServerOwnershipConflictError().message,
          error_code: "nitrado_service_already_linked",
        }, { status: 409 });
      }
      if (canonical?.id) {
        return json({ ok: true, linkedServerId: canonical.id });
      }
      return json({
        error: "Linked server state changed while saving. Refresh and try again.",
        error_code: "linked_server_integrity_conflict",
      }, { status: 409 });
    }
    throw error;
  }
  return json({ ok: true, linkedServerId });
};

type SaveTokenContext = {
  linkedServerId: string | null;
  token: string;
};

async function resolveNitradoTokenForOnboardingSave(env: Env, userId: string, requestedLinkedServerId: string | null): Promise<SaveTokenContext> {
  if (requestedLinkedServerId) {
    const token = await getNitradoTokenForLinkedServer(env, userId, requestedLinkedServerId);
    if (!token) {
      throw new NitradoTokenAssociationError(
        "missing_nitrado_token",
        "No saved Nitrado token was found for this onboarding server. Re-validate your Nitrado token and try again.",
      );
    }
    return { linkedServerId: requestedLinkedServerId, token };
  }

  const candidates = await requireDb(env)
    .prepare(
      `SELECT nitrado_connections.linked_server_id
       FROM nitrado_connections
       INNER JOIN linked_servers ON linked_servers.id = nitrado_connections.linked_server_id
       WHERE nitrado_connections.user_id = ?
         AND linked_servers.user_id = ?
         AND lower(COALESCE(linked_servers.status, 'pending')) NOT IN ('deleted', 'merged')
         AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')
       GROUP BY nitrado_connections.linked_server_id
       ORDER BY MAX(nitrado_connections.updated_at) DESC, nitrado_connections.linked_server_id DESC
       LIMIT 2`,
    )
    .bind(userId, userId)
    .all<{ linked_server_id: string }>();
  const linkedServerIds = (candidates.results ?? [])
    .map((row) => sanitizeLinkedServerId(row.linked_server_id))
    .filter((value): value is string => Boolean(value));
  if (linkedServerIds.length === 0) {
    throw new NitradoTokenAssociationError(
      "missing_nitrado_token",
      "No saved Nitrado token was found. Paste your Nitrado long-life token and validate this service again.",
    );
  }
  if (linkedServerIds.length > 1) {
    throw new NitradoTokenAssociationError(
      "ambiguous_nitrado_token",
      "Multiple onboarding tokens are active. Re-validate the intended service and try again.",
    );
  }
  const token = await getNitradoTokenForLinkedServer(env, userId, linkedServerIds[0]);
  if (!token) {
    throw new NitradoTokenAssociationError(
      "missing_nitrado_token",
      "No saved Nitrado token was found for this onboarding server. Re-validate your Nitrado token and try again.",
    );
  }
  return { linkedServerId: linkedServerIds[0], token };
}

async function findReusableDraftById(env: Env, userId: string, linkedServerId: string) {
  return requireDb(env)
    .prepare(
      `SELECT id
       FROM linked_servers
       WHERE id = ?
         AND user_id = ?
         AND lower(COALESCE(status, 'pending')) = 'pending'
         AND (nitrado_service_id IS NULL OR nitrado_service_id = '')
       LIMIT 1`,
    )
    .bind(linkedServerId, userId)
    .first<{ id: string }>();
}

async function findSingleReusableDraftForUser(env: Env, userId: string) {
  const rows = await requireDb(env)
    .prepare(
      `SELECT id
       FROM linked_servers
       WHERE user_id = ?
         AND lower(COALESCE(status, 'pending')) = 'pending'
         AND (nitrado_service_id IS NULL OR nitrado_service_id = '')
       ORDER BY updated_at DESC, id DESC
       LIMIT 2`,
    )
    .bind(userId)
    .all<{ id: string }>();
  const drafts = rows.results ?? [];
  if (drafts.length > 1) {
    throw new NitradoTokenAssociationError(
      "ambiguous_nitrado_token",
      "Multiple onboarding drafts are active. Re-validate the intended service and try again.",
    );
  }
  return drafts[0] ?? null;
}

function sanitizeLinkedServerId(value: unknown) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/[\u0000-\u001f]/g, "");
  return trimmed && trimmed.length <= 128 ? trimmed : null;
}

function classifyNitradoTokenReadError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/TOKEN_ENCRYPTION_KEY is not configured/i.test(message)) {
    return {
      code: "missing_token_encryption_key",
      message: "Token encryption key is missing in production. Add TOKEN_ENCRYPTION_KEY in Cloudflare Pages and redeploy.",
    };
  }
  if (/decrypt|operation|authentication|tag|cipher|iv|key/i.test(message)) {
    return {
      code: "token_decrypt_failed",
      message: "Your saved Nitrado token cannot be decrypted. Re-save your Nitrado long-life token.",
    };
  }
  return null;
}

function publicRegionForService(region: string | null | undefined, ipAddress: string | null | undefined) {
  const trimmed = typeof region === "string" ? region.trim() : "";
  if (!trimmed) return null;
  return normalizeIp(trimmed) === normalizeIp(ipAddress) ? null : trimmed;
}

function hasPublicListingValue(value: {
  public_short_description: string | null;
  public_description: string | null;
  public_discord_invite: string | null;
  public_website_url: string | null;
  public_rules: string | null;
  public_language: string | null;
  public_region_label: string | null;
}) {
  return Object.values(value).some((item) => typeof item === "string" && item.trim());
}
