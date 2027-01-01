import { ensureAutomationSchema } from "./automation";
import { requireDb } from "./db";
import { getAdmPullInterval, getServerStatusInterval, hasListingAutoPost, normalizeListingPlanKey, normalizePlanKey } from "./plans";
import { readServerShowcaseAccess } from "./server-showcase-access";
import type { Env } from "./types";
import type { AutoPostType } from "../../lib/billing/plans";
import { serverLifecycleSqlExpression } from "../../lib/server-lifecycle";

type QueuedPostJob = {
  id: string;
  guild_id: string;
  post_type: AutoPostType;
  attempts: number;
  max_attempts: number;
};

type PostingDestination = {
  guild_id: string;
  post_type: AutoPostType;
  discord_channel_id: string;
  discord_webhook_url: string | null;
  enabled: number;
};

type DuePostingDestination = PostingDestination & {
  destination_id: string;
  last_edited_at: string | null;
};

type PostingState = {
  discord_message_id: string | null;
  last_payload_hash: string | null;
  last_edited_at?: string | null;
  last_dispatch_attempt_at?: string | null;
  last_dispatch_status?: string | null;
  last_dispatch_error?: string | null;
};

type PublicCache = {
  public_server_name: string | null;
  current_player_count: number | null;
  max_player_count: number | null;
  server_online: number | null;
  server_status: string | null;
  last_status_update_at: string | null;
  last_adm_update_at: string | null;
  network_rank: number | null;
};

type DiscordPayload = ReturnType<typeof renderDiscordPostPayload>;

export type DeliveryMode = "bot" | "webhook" | "not_configured";
export type PostingPermissionMode = DeliveryMode | "missing_permissions";
export type PostingPermissionCheck = {
  ok: boolean;
  mode: PostingPermissionMode;
  missing_permissions: string[];
  warning: string | null;
  checked_at: string | null;
};
export type DiscordDeliveryOperation = "edited" | "sent" | "none";
export type DiscordDeliveryResult = { mode: DeliveryMode; messageId: string | null; operation: DiscordDeliveryOperation };
export type DiscordPostDispatchStatus =
  | "success"
  | "sent"
  | "edited"
  | "skipped_unchanged"
  | "skipped_no_data"
  | "skipped_not_due"
  | "skipped_plan_locked"
  | "skipped_disabled"
  | "failed"
  | "no_message_id"
  | "queued";
export type DiscordPostDispatchDetail = {
  guild_id: string;
  post_type: AutoPostType;
  channel_id: string | null;
  status: DiscordPostDispatchStatus | "skipped";
  message_id: string | null;
  reason: string | null;
  old_payload_hash?: string | null;
  new_payload_hash?: string | null;
  last_edited_at?: string | null;
  message_state_found?: boolean;
};
export type DiscordPostingChannel = {
  channel_id: string;
  channel_name: string;
  channel_type: "text" | "announcement";
  category_name: string | null;
  position: number;
  category_position: number | null;
  can_view: boolean;
  can_send: boolean;
  can_embed: boolean;
  can_read_history: boolean;
  can_manage_messages: boolean;
  restricted_from_everyone: boolean;
  can_post: boolean;
  missing_permissions: string[];
  permission_source: DiscordPermissionSource;
  permission_diagnostics: DiscordPostingChannelPermissionDiagnostics;
};
export type DiscordPermissionSource =
  | "administrator"
  | "guild_roles"
  | "category_overwrite"
  | "channel_overwrite"
  | "member_overwrite"
  | "unknown";
export type DiscordPostingChannelPermissionDiagnostics = {
  selected_channel_id: string;
  selected_channel_name: string;
  bot_user_id: string | null;
  bot_role_ids: string[];
  bot_role_names: string[];
  bot_has_administrator: boolean;
  base_guild_permissions: string | null;
  effective_channel_permissions: string | null;
  permission_source: DiscordPermissionSource;
  missing_permissions: string[];
};
export type DiscordChannelFetchErrorCode =
  | "missing_bot_token"
  | "discord_api_403"
  | "bot_not_in_guild"
  | "discord_api_error"
  | "discord_api_invalid_response";

export class DiscordChannelFetchError extends Error {
  constructor(
    public readonly code: DiscordChannelFetchErrorCode,
    message: string,
    public readonly status: number | null = null,
  ) {
    super(message);
    this.name = "DiscordChannelFetchError";
  }
}

const DISCORD_CHANNEL_PERMISSION_WARNING =
  "DZN cannot auto-post here yet. Please give the bot permission to View Channel, Send Messages, Embed Links, and Read Message History.";
const DISCORD_PERMISSION_ONE = BigInt(1);
const DISCORD_ADMINISTRATOR_PERMISSION = DISCORD_PERMISSION_ONE << BigInt(3);
const DISCORD_MANAGE_CHANNELS_PERMISSION = DISCORD_PERMISSION_ONE << BigInt(4);
const DISCORD_MANAGE_GUILD_PERMISSION = DISCORD_PERMISSION_ONE << BigInt(5);
const REQUIRED_BOT_CHANNEL_PERMISSIONS = [
  ["View Channel", DISCORD_PERMISSION_ONE << BigInt(10)],
  ["Send Messages", DISCORD_PERMISSION_ONE << BigInt(11)],
  ["Embed Links", DISCORD_PERMISSION_ONE << BigInt(14)],
  ["Read Message History", DISCORD_PERMISSION_ONE << BigInt(16)],
] as const;
const OPTIONAL_BOT_CHANNEL_PERMISSIONS = [
  ["Manage Messages", DISCORD_PERMISSION_ONE << BigInt(13)],
] as const;
const DISCORD_REQUEST_TIMEOUT_MS = 1800;
export const REQUIRED_BOT_PERMISSION_LABELS = REQUIRED_BOT_CHANNEL_PERMISSIONS.map(([label]) => label);
export const OPTIONAL_BOT_PERMISSION_LABELS = OPTIONAL_BOT_CHANNEL_PERMISSIONS.map(([label]) => label);

class DiscordDeliveryError extends Error {
  constructor(message: string, public readonly status: number, public readonly operation: "post" | "edit", public readonly mode: "bot" | "webhook") {
    super(message);
    this.name = "DiscordDeliveryError";
  }
}

class DiscordRequestTimeoutError extends Error {
  constructor(public readonly operation: "post" | "edit", public readonly mode: "bot" | "webhook", reason = "discord_request_timeout") {
    super(reason);
    this.name = "DiscordRequestTimeoutError";
  }
}

type DiscordDispatchBudget = {
  startedAtMs: number;
  deadlineAtMs: number;
};

const DUE_POSTING_CURSOR = {
  id: "dzn-discord-due-scan-cursor",
  guildId: "__dzn_internal__",
  postType: "__due_posting_scan__",
  channelId: "__scheduler__",
} as const;

export async function dispatchQueuedDiscordPostUpdates(
  env: Env,
  options: { maxJobs?: number; deadlineMs?: number; ensureSchema?: boolean } = {},
) {
  if (options.ensureSchema !== false) await ensureAutomationSchema(env);
  const maxJobs = Math.max(1, Math.min(Math.trunc(Number(options.maxJobs ?? 2)) || 2, 10));
  const budget = createDiscordDispatchBudget(options.deadlineMs);
  const db = requireDb(env);
  const now = new Date().toISOString();
  const jobs = await db
    .prepare(
      `SELECT id, guild_id, post_type, attempts, max_attempts
       FROM automation_jobs
       WHERE status = 'queued'
         AND job_type = 'discord-post-update'
         AND post_type IS NOT NULL
         AND run_after <= ?
       ORDER BY run_after ASC, created_at ASC
       LIMIT ?`,
    )
    .bind(now, maxJobs)
    .all<QueuedPostJob>();

  let processed = 0;
  let edited = 0;
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  let budgetExhausted = false;
  const results: DiscordPostDispatchDetail[] = [];

  for (const job of jobs.results ?? []) {
    if (isDiscordDispatchBudgetLow(budget)) {
      budgetExhausted = true;
      break;
    }
    const claim = await db.prepare("UPDATE automation_jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'queued'").bind(now, job.id).run();
    if (claim.success !== true || claim.meta.changes !== 1) continue;
    processed += 1;
    try {
      const result = await processPostJob(env, job, budget);
      results.push(result);
      if (result.status === "edited") edited += 1;
      else if (result.status === "sent" || result.status === "success") sent += 1;
      else skipped += 1;
      await db.prepare("UPDATE automation_jobs SET status = 'completed', updated_at = ? WHERE id = ?").bind(new Date().toISOString(), job.id).run();
    } catch (error) {
      failed += 1;
      results.push({
        guild_id: job.guild_id,
        post_type: job.post_type,
        channel_id: null,
        status: "failed",
        message_id: null,
        reason: error instanceof Error ? error.message : "Discord post update failed",
      });
      const nextAttempt = job.attempts + 1;
      const finalStatus = nextAttempt >= job.max_attempts ? "failed" : "queued";
      const retryAt = new Date(Date.now() + Math.min(60, 2 ** nextAttempt) * 60 * 1000).toISOString();
      await db
        .prepare("UPDATE automation_jobs SET status = ?, last_error = ?, run_after = ?, updated_at = ? WHERE id = ?")
        .bind(finalStatus, error instanceof Error ? error.message : "Discord post update failed", retryAt, new Date().toISOString(), job.id)
        .run();
    }
  }

  if (processed < maxJobs) {
    if (!isDiscordDispatchBudgetLow(budget)) {
      const due = await processDuePostingDestinations(env, {
        maxJobs: Math.max(1, maxJobs - processed),
        budget,
      });
      processed += due.processed;
      edited += due.edited;
      sent += due.sent;
      skipped += due.skipped;
      failed += due.failed;
      budgetExhausted = budgetExhausted || due.budgetExhausted;
      results.push(...due.results);
    } else {
      budgetExhausted = true;
    }
  }

  const posted = edited + sent;
  console.log("DZN DISCORD AUTO POST DISPATCH READY", { processed, edited, sent, posted, skipped, failed, budgetExhausted });
  return { ok: failed === 0, processed, edited, sent, posted, skipped, failed, budgetExhausted, results };
}

async function processPostJob(env: Env, job: QueuedPostJob, budget?: DiscordDispatchBudget): Promise<DiscordPostDispatchDetail> {
  const db = requireDb(env);
  const publishingAccess = await resolveDiscordPublishingAccessForGuild(env, job.guild_id);
  if (!["active_live", "active_degraded"].includes(publishingAccess.lifecycleStatus)) {
    return {
      guild_id: job.guild_id,
      post_type: job.post_type,
      channel_id: null,
      status: "skipped_disabled",
      message_id: null,
      reason: "Server lifecycle is not eligible for Discord auto-posting.",
    };
  }
  const listingContext = { plan_key: publishingAccess.planKey, subscription_status: publishingAccess.subscriptionStatus };
  if (!hasListingAutoPost(listingContext, job.post_type)) {
    return {
      guild_id: job.guild_id,
      post_type: job.post_type,
      channel_id: null,
      status: "skipped_plan_locked",
      message_id: null,
      reason: "Listing package does not allow this auto-post type.",
    };
  }

  const destination = await db
    .prepare("SELECT guild_id, post_type, discord_channel_id, discord_webhook_url, enabled FROM server_posting_destinations WHERE guild_id = ? AND post_type = ? LIMIT 1")
    .bind(job.guild_id, job.post_type)
    .first<PostingDestination>();
  if (!destination) {
    return {
      guild_id: job.guild_id,
      post_type: job.post_type,
      channel_id: null,
      status: "skipped_disabled",
      message_id: null,
      reason: "No saved posting destination exists.",
    };
  }

  return processConfiguredPostingDestination(env, destination, listingContext, {
    force: false,
    revalidateAccessBeforeDelivery: requiresPublishingAccessRevalidation(publishingAccess),
    budget,
  });
}

type PostingListingContext = { plan_key?: unknown; planKey?: unknown; subscription_status?: unknown; subscriptionStatus?: unknown };
type PostingDispatchOptions = { force?: boolean; revalidateAccessBeforeDelivery?: boolean; budget?: DiscordDispatchBudget };

async function processConfiguredPostingDestination(
  env: Env,
  destination: PostingDestination,
  listingContext: PostingListingContext,
  options: PostingDispatchOptions = {},
): Promise<DiscordPostDispatchDetail> {
  const db = requireDb(env);
  // Separate from user-visible delivery state and scoped to this one channel/type.
  const scope = "dzn-discord-dispatch-lock:" + destination.guild_id;
  const id = scope + ":" + destination.post_type + ":" + destination.discord_channel_id;
  const token = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60_000).toISOString();
  const lock = await db.prepare(
    `INSERT INTO server_posting_state (id, guild_id, post_type, discord_channel_id, last_payload_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, post_type, discord_channel_id) DO UPDATE SET
         last_payload_hash = excluded.last_payload_hash, updated_at = excluded.updated_at
       WHERE server_posting_state.updated_at <= ?`,
  ).bind(id, scope, destination.post_type, destination.discord_channel_id, token, now.toISOString(), expiresAt, now.toISOString()).run();
  if (lock.success !== true) throw new Error("discord_destination_claim_failed");
  if (lock.meta.changes !== 1) {
    return {
      guild_id: destination.guild_id,
      post_type: destination.post_type,
      channel_id: destination.discord_channel_id,
      status: "skipped_not_due",
      message_id: null,
      reason: "Another dispatch is already processing this destination.",
    };
  }
  try {
    return await publishConfiguredPostingDestination(env, destination, listingContext, options);
  } finally {
    try {
      await db.prepare("DELETE FROM server_posting_state WHERE id = ? AND last_payload_hash = ?").bind(id, token).run();
    } catch {
      // A stale lease expires; never report a Discord send as failed for cleanup only.
      console.warn("DZN Discord destination lease cleanup deferred.");
    }
  }
}

async function publishConfiguredPostingDestination(
  env: Env,
  destination: PostingDestination,
  listingContext: PostingListingContext,
  options: PostingDispatchOptions,
): Promise<DiscordPostDispatchDetail> {
  if (Number(destination.enabled ?? 0) !== 1) {
    await recordPostingDispatchStatus(env, destination, "skipped_disabled", "Posting destination is disabled.");
    return {
      guild_id: destination.guild_id,
      post_type: destination.post_type,
      channel_id: destination.discord_channel_id,
      status: "skipped_disabled",
      message_id: null,
      reason: "Posting destination is disabled.",
    };
  }

  if (!hasListingAutoPost(listingContext, destination.post_type)) {
    await recordPostingDispatchStatus(env, destination, "skipped_plan_locked", "Current plan does not allow this auto-post type.");
    return {
      guild_id: destination.guild_id,
      post_type: destination.post_type,
      channel_id: destination.discord_channel_id,
      status: "skipped_plan_locked",
      message_id: null,
      reason: "Current plan does not allow this auto-post type.",
    };
  }

  const db = requireDb(env);
  const cache = await db
    .prepare("SELECT * FROM server_public_cache WHERE guild_id = ? LIMIT 1")
    .bind(destination.guild_id)
    .first<PublicCache>();
  const state = await db
    .prepare("SELECT discord_message_id, last_payload_hash, last_edited_at, last_dispatch_status FROM server_posting_state WHERE guild_id = ? AND post_type = ? AND discord_channel_id = ? LIMIT 1")
    .bind(destination.guild_id, destination.post_type, destination.discord_channel_id)
    .first<PostingState>();

  const digestInterval = getDigestIntervalMinutes(destination.post_type);
  let effectiveListingContext = listingContext;
  if (options.revalidateAccessBeforeDelivery || digestInterval !== null) {
    const currentAccess = await resolveDiscordPublishingAccessForGuild(env, destination.guild_id);
    const currentListingContext = { plan_key: currentAccess.planKey, subscription_status: currentAccess.subscriptionStatus };
    if (!["active_live", "active_degraded"].includes(currentAccess.lifecycleStatus)
      || !hasListingAutoPost(currentListingContext, destination.post_type)) {
      await recordPostingDispatchStatus(env, destination, "skipped_plan_locked", "Current access no longer allows this auto-post type.");
      return {
        guild_id: destination.guild_id,
        post_type: destination.post_type,
        channel_id: destination.discord_channel_id,
        status: "skipped_plan_locked",
        message_id: state?.discord_message_id ?? null,
        reason: "Current access no longer allows this auto-post type.",
        last_edited_at: state?.last_edited_at ?? null,
        message_state_found: Boolean(state),
      };
    }
    effectiveListingContext = currentListingContext;
  }

  const listingPlanKey = normalizeListingPlanKey(effectiveListingContext);
  // Digests refresh their stored Discord message only on their own rolling
  // schedule. Neither an ADM event nor a bulk refresh overrides the cadence.
  if ((digestInterval !== null || !options.force) &&
    !isAutoPostDue(destination.post_type, listingPlanKey, state?.last_edited_at)) {
    await recordPostingDispatchStatus(env, destination, "skipped_not_due", null);
    return {
      guild_id: destination.guild_id,
      post_type: destination.post_type,
      channel_id: destination.discord_channel_id,
      status: "skipped_not_due",
      message_id: state?.discord_message_id ?? null,
      reason: "Current access cadence is not due yet.",
      last_edited_at: state?.last_edited_at ?? null,
      message_state_found: Boolean(state),
    };
  }

  if (digestInterval !== null) {
    const currentDestination = await db
      .prepare(`SELECT enabled, discord_webhook_url FROM server_posting_destinations
        WHERE guild_id = ? AND post_type = ? AND discord_channel_id = ? LIMIT 1`)
      .bind(destination.guild_id, destination.post_type, destination.discord_channel_id)
      .first<Pick<PostingDestination, "enabled" | "discord_webhook_url">>();
    if (Number(currentDestination?.enabled ?? 0) !== 1
      || currentDestination?.discord_webhook_url !== destination.discord_webhook_url) {
      return {
        guild_id: destination.guild_id,
        post_type: destination.post_type,
        channel_id: destination.discord_channel_id,
        status: "skipped_disabled",
        message_id: state?.discord_message_id ?? null,
        reason: "Digest destination is no longer enabled or has changed.",
      };
    }
  }

  // These renderers do not have ADM event records. A forced dispatch must not
  // turn a placeholder into a claim that the admin feed is up to date.
  if ((destination.post_type === "admin_logs_embed" || destination.post_type === "admin_alerts_embed")
    || (!options.force && !hasMeaningfulAutoPostData(destination.post_type, cache))) {
    return {
      guild_id: destination.guild_id,
      post_type: destination.post_type,
      channel_id: destination.discord_channel_id,
      status: "skipped_no_data",
      message_id: state?.discord_message_id ?? null,
      reason: "No substantive data to publish.",
    };
  }
  const payload = renderDiscordPostPayload(destination.post_type, cache, listingPlanKey);
  const payloadHash = "v2:" + await hashPostingContent(payload);
  const deliveryIdentity = await createPostingDeliveryIdentity(destination, cache, listingPlanKey);
  const oldPayloadHash = state?.last_payload_hash ?? null;
  if (state && ["webhook_delivery_ambiguous", "bot_delivery_ambiguous", "bot_delivery_retry_pending"].includes(state.last_dispatch_status ?? "")) {
    return {
      guild_id: destination.guild_id,
      post_type: destination.post_type,
      channel_id: destination.discord_channel_id,
      status: "skipped_unchanged",
      message_id: state.discord_message_id ?? null,
      reason: "A previous Discord create has no confirmed receipt. No replacement is sent.",
      old_payload_hash: oldPayloadHash,
      new_payload_hash: deliveryIdentity,
      last_edited_at: state.last_edited_at ?? null,
      message_state_found: true,
    };
  }
  const legacyPublishedHash = state?.discord_message_id && oldPayloadHash && /^[a-f0-9]{64}$/.test(oldPayloadHash);
  if (!options.force && legacyPublishedHash) {
    // Older hashes covered render timestamps. Establish a new baseline without editing Discord.
    const baseline = await db.prepare(
      `UPDATE server_posting_state SET last_payload_hash = ?
       WHERE guild_id = ? AND post_type = ? AND discord_channel_id = ? AND last_payload_hash = ?`,
    ).bind(payloadHash, destination.guild_id, destination.post_type, destination.discord_channel_id, oldPayloadHash).run();
    if (baseline.success !== true || baseline.meta.changes !== 1) throw new Error("discord_content_baseline_not_saved");
    return {
      guild_id: destination.guild_id,
      post_type: destination.post_type,
      channel_id: destination.discord_channel_id,
      status: "skipped_unchanged",
      message_id: state?.discord_message_id ?? null,
      reason: "Established the changed-data baseline without editing Discord.",
    };
  }
  if (!options.force && state?.last_payload_hash === payloadHash) {
    await recordPostingDispatchStatus(env, destination, "skipped_unchanged", null);
    return {
      guild_id: destination.guild_id,
      post_type: destination.post_type,
      channel_id: destination.discord_channel_id,
      status: "skipped_unchanged",
      message_id: state.discord_message_id ?? null,
      reason: "Payload unchanged.",
      old_payload_hash: oldPayloadHash,
      new_payload_hash: payloadHash,
      last_edited_at: state.last_edited_at ?? null,
      message_state_found: true,
    };
  }

  try {
    const delivery = await deliverDiscordPayload(env, destination, payload, state?.discord_message_id ?? null, {
      deliveryNonce: deliveryIdentity.slice(0, 25),
      timeoutMs: getDiscordRequestTimeoutMs(options.budget),
    });
    if (delivery.mode === "not_configured") {
      await recordPostingStateError(env, destination, "Configure the DZN bot token/channel permission or add a webhook URL.");
      return {
        guild_id: destination.guild_id,
        post_type: destination.post_type,
        channel_id: destination.discord_channel_id,
        status: "no_message_id",
        message_id: state?.discord_message_id ?? null,
        reason: "Configure the DZN bot token/channel permission or add a webhook URL.",
        old_payload_hash: oldPayloadHash,
        new_payload_hash: payloadHash,
        last_edited_at: state?.last_edited_at ?? null,
        message_state_found: Boolean(state),
      };
    }

    const lastEditedAt = new Date().toISOString();
    await recordDiscordPostingDeliveryState(env, destination, delivery, payloadHash, delivery.operation === "edited" ? "edited" : "sent", lastEditedAt);
    return {
      guild_id: destination.guild_id,
      post_type: destination.post_type,
      channel_id: destination.discord_channel_id,
      status: delivery.operation === "edited" ? "edited" : "sent",
      message_id: delivery.messageId,
      reason: state ? null : "no_message_state_found_for_destination",
      old_payload_hash: oldPayloadHash,
      new_payload_hash: payloadHash,
      last_edited_at: lastEditedAt,
      message_state_found: Boolean(state),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Discord post update failed";
    if (error instanceof DiscordRequestTimeoutError && error.operation === "post") {
      await recordAmbiguousDiscordDelivery(env, destination, deliveryIdentity, message,
        error.mode === "bot" ? "bot_delivery_ambiguous" : "webhook_delivery_ambiguous");
    } else {
      await recordPostingStateError(env, destination, message);
    }
    throw error;
  }
}

async function processDuePostingDestinations(env: Env, options: { maxJobs: number; guildId?: string; force?: boolean; budget?: DiscordDispatchBudget }) {
  const db = requireDb(env);
  let processed = 0;
  let edited = 0;
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  let budgetExhausted = false;
  const results: DiscordPostDispatchDetail[] = [];
  const accessByGuild = new Map<string, Awaited<ReturnType<typeof resolveDiscordPublishingAccessForGuild>>>();
  const pageSize = Math.max(4, Math.min(options.maxJobs * 4, 100));
  const maxPages = Math.max(2, Math.min(options.maxJobs * 2, 8));
  const maxAccessLookups = Math.max(4, Math.min(options.maxJobs * 8, 24));
  const savedCursor = options.guildId ? null : await readDuePostingCursor(db);
  let cursorDestinationId = savedCursor?.destinationId ?? "";
  let reachedEnd = false;
  let scanLimitReached = false;
  let scannedPages = 0;

  while (!reachedEnd && !scanLimitReached && scannedPages < maxPages && processed < options.maxJobs) {
    if (options.budget && isDiscordDispatchBudgetLow(options.budget)) {
      budgetExhausted = true;
      break;
    }
    const pageResult: D1Result<DuePostingDestination> = await db
      .prepare(
        `SELECT destinations.id AS destination_id, destinations.guild_id, destinations.post_type,
                destinations.discord_channel_id, destinations.discord_webhook_url, destinations.enabled,
                state.last_edited_at
         FROM server_posting_destinations AS destinations
         LEFT JOIN server_posting_state AS state
           ON state.guild_id = destinations.guild_id
          AND state.post_type = destinations.post_type
          AND state.discord_channel_id = destinations.discord_channel_id
         WHERE (? IS NULL OR destinations.guild_id = ?)
           AND COALESCE(destinations.enabled, 0) = 1
           AND (? = '' OR destinations.id > ?)
         ORDER BY destinations.id ASC
         LIMIT ?`,
      )
      .bind(
        options.guildId ?? null,
        options.guildId ?? null,
        cursorDestinationId,
        cursorDestinationId,
        pageSize,
      )
      .all<DuePostingDestination>();
    scannedPages += 1;
    const page: DuePostingDestination[] = pageResult.results ?? [];
    if (page.length === 0) {
      reachedEnd = true;
      break;
    }

    for (const row of page) {
      if (options.budget && isDiscordDispatchBudgetLow(options.budget)) {
        budgetExhausted = true;
        break;
      }
      if (processed >= options.maxJobs) break;
      let publishingAccess = accessByGuild.get(row.guild_id);
      if (!publishingAccess) {
        if (accessByGuild.size >= maxAccessLookups) {
          scanLimitReached = true;
          break;
        }
        publishingAccess = await resolveDiscordPublishingAccessForGuild(env, row.guild_id);
        accessByGuild.set(row.guild_id, publishingAccess);
      }
      cursorDestinationId = row.destination_id;
      if (!["active_live", "active_degraded"].includes(publishingAccess.lifecycleStatus)) continue;
      const listingContext = { plan_key: publishingAccess.planKey, subscription_status: publishingAccess.subscriptionStatus };
      if (!hasListingAutoPost(listingContext, row.post_type)) continue;
      if (!options.force && !isAutoPostDue(row.post_type, normalizeListingPlanKey(listingContext), row.last_edited_at)) continue;
      processed += 1;
      try {
        const result = await processConfiguredPostingDestination(env, row, listingContext, {
          force: options.force,
          revalidateAccessBeforeDelivery: requiresPublishingAccessRevalidation(publishingAccess),
          budget: options.budget,
        });
        results.push(result);
        if (result.status === "edited") edited += 1;
        else if (result.status === "sent" || result.status === "success") sent += 1;
        else skipped += 1;
      } catch (error) {
        failed += 1;
        results.push({
          guild_id: row.guild_id,
          post_type: row.post_type,
          channel_id: row.discord_channel_id,
          status: "failed",
          message_id: null,
          reason: error instanceof Error ? error.message : "Discord post update failed",
        });
      }
    }
    if (budgetExhausted) break;
    if (!scanLimitReached && processed < options.maxJobs && page.length < pageSize) reachedEnd = true;
  }

  if (!options.guildId) {
    if (reachedEnd) {
      await clearDuePostingCursor(db);
    } else if (cursorDestinationId) {
      await saveDuePostingCursor(db, { destinationId: cursorDestinationId });
    }
  }

  return { processed, edited, sent, posted: edited + sent, skipped, failed, budgetExhausted, results };
}

async function resolveDiscordPublishingAccessForGuild(env: Env, guildId: string) {
  const lifecycleStatusSql = serverLifecycleSqlExpression("linked_servers");
  const result = await requireDb(env)
    .prepare(
      `SELECT linked_servers.id, server_subscriptions.plan_key, server_subscriptions.status,
              ${lifecycleStatusSql} AS lifecycle_status
       FROM linked_servers
       LEFT JOIN server_subscriptions ON server_subscriptions.guild_id = linked_servers.guild_id
       WHERE linked_servers.guild_id = ?
         AND lower(COALESCE(linked_servers.status, 'pending')) NOT IN ('deleted', 'merged', 'suspended')
         AND COALESCE(linked_servers.merged_into_server_id, '') = ''`,
    )
    .bind(guildId)
    .all<{ id: string; plan_key: string | null; status: string | null; lifecycle_status: string | null }>();
  const rows = result.results ?? [];
  const activeBillingRows = rows.filter((row) => ["active", "trialing"].includes(String(row.status ?? "").toLowerCase()));
  const activeProBilling = activeBillingRows.find((row) => normalizeListingPlanKey(row.plan_key, row.status) === "pro"
    && ["active_live", "active_degraded"].includes(String(row.lifecycle_status ?? "active_live")))
    ?? activeBillingRows.find((row) => normalizeListingPlanKey(row.plan_key, row.status) === "pro");
  if (activeProBilling) {
    return {
      planKey: normalizePlanKey(activeProBilling.plan_key),
      subscriptionStatus: activeProBilling.status ?? "inactive",
      lifecycleStatus: String(activeProBilling.lifecycle_status ?? "active_live"),
      accessSource: "billing" as const,
    };
  }

  const eligibleServerIds = [...new Set(rows
    .filter((row) => ["active_live", "active_degraded"].includes(String(row.lifecycle_status ?? "active_live")))
    .map((row) => row.id))];
  const baseline = eligibleServerIds.length === 1 ? rows.find((row) => row.id === eligibleServerIds[0]) : undefined;
  if (baseline) {
    const access = await readServerShowcaseAccess(env, baseline.id, {
      plan_key: baseline.plan_key,
      subscription_status: baseline.status,
    });
    if (access.source === "complimentary_showcase") {
      return { planKey: "pro" as const, subscriptionStatus: "active", lifecycleStatus: "active_live", accessSource: access.source };
    }
  }

  const activeBilling = activeBillingRows.find((row) => ["active_live", "active_degraded"].includes(String(row.lifecycle_status ?? "active_live")))
    ?? activeBillingRows[0];
  if (activeBilling) {
    return {
      planKey: normalizePlanKey(activeBilling.plan_key),
      subscriptionStatus: activeBilling.status ?? "inactive",
      lifecycleStatus: String(activeBilling.lifecycle_status ?? "active_live"),
      accessSource: "billing" as const,
    };
  }
  if (!baseline) {
    return { planKey: "free" as const, subscriptionStatus: "inactive", lifecycleStatus: "ineligible", accessSource: "billing" as const };
  }
  return {
    planKey: normalizePlanKey(baseline.plan_key),
    subscriptionStatus: baseline.status ?? "inactive",
    lifecycleStatus: String(baseline.lifecycle_status ?? "active_live"),
    accessSource: "billing" as const,
  };
}

function requiresPublishingAccessRevalidation(access: Awaited<ReturnType<typeof resolveDiscordPublishingAccessForGuild>>) {
  return access.accessSource === "complimentary_showcase"
    || !["active", "trialing"].includes(String(access.subscriptionStatus ?? "").toLowerCase());
}

export async function dispatchDiscordPostsForGuild(env: Env, guildId: string, options: { maxJobs?: number; force?: boolean } = {}) {
  await ensureAutomationSchema(env);
  const maxJobs = Math.max(1, Math.min(Math.trunc(Number(options.maxJobs ?? 25)) || 25, 100));
  const result = await processDuePostingDestinations(env, { guildId, maxJobs, force: options.force ?? false });
  return {
    ok: result.failed === 0,
    processed: result.processed,
    edited: result.edited,
    sent: result.sent,
    posted: result.posted,
    skipped: result.skipped,
    failed: result.failed,
    results: result.results,
  };
}

function createDiscordDispatchBudget(deadlineMs: unknown): DiscordDispatchBudget {
  const parsed = Math.trunc(Number(deadlineMs));
  const budgetMs = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 5000) : 2500;
  const startedAtMs = Date.now();
  return {
    startedAtMs,
    deadlineAtMs: startedAtMs + Math.max(500, budgetMs),
  };
}

function isDiscordDispatchBudgetLow(budget: DiscordDispatchBudget) {
  return Date.now() >= budget.deadlineAtMs - 350;
}

function getDiscordRequestTimeoutMs(budget?: DiscordDispatchBudget) {
  if (!budget) return DISCORD_REQUEST_TIMEOUT_MS;
  const remainingMs = budget.deadlineAtMs - Date.now() - 100;
  if (remainingMs < 100) throw new Error("discord_dispatch_budget_exhausted");
  return Math.min(DISCORD_REQUEST_TIMEOUT_MS, remainingMs);
}

async function readDuePostingCursor(db: D1Database) {
  const row = await db
    .prepare(
      `SELECT last_payload_hash
       FROM server_posting_state
       WHERE guild_id = ? AND post_type = ? AND discord_channel_id = ?
       LIMIT 1`,
    )
    .bind(DUE_POSTING_CURSOR.guildId, DUE_POSTING_CURSOR.postType, DUE_POSTING_CURSOR.channelId)
    .first<{ last_payload_hash: string | null }>();
  if (!row?.last_payload_hash) return null;
  try {
    const parsed = JSON.parse(row.last_payload_hash) as { destinationId?: unknown };
    if (typeof parsed.destinationId !== "string") return null;
    return { destinationId: parsed.destinationId };
  } catch {
    return null;
  }
}

async function saveDuePostingCursor(db: D1Database, cursor: { destinationId: string }) {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO server_posting_state (
         id, guild_id, post_type, discord_channel_id, last_payload_hash, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, post_type, discord_channel_id) DO UPDATE SET
         last_payload_hash = excluded.last_payload_hash,
         updated_at = excluded.updated_at`,
    )
    .bind(
      DUE_POSTING_CURSOR.id,
      DUE_POSTING_CURSOR.guildId,
      DUE_POSTING_CURSOR.postType,
      DUE_POSTING_CURSOR.channelId,
      JSON.stringify(cursor),
      now,
      now,
    )
    .run();
}

async function clearDuePostingCursor(db: D1Database) {
  await db
    .prepare("DELETE FROM server_posting_state WHERE guild_id = ? AND post_type = ? AND discord_channel_id = ?")
    .bind(DUE_POSTING_CURSOR.guildId, DUE_POSTING_CURSOR.postType, DUE_POSTING_CURSOR.channelId)
    .run();
}

export async function sendDiscordTestPost(env: Env, destination: {
  guild_id: string;
  post_type: AutoPostType;
  discord_channel_id: string;
  discord_webhook_url?: string | null;
}, existingMessageId: string | null = null) {
  const payload = {
    username: "DZN Network",
    embeds: [
      {
        title: `DZN Test - ${postTitle(destination.post_type)}`,
        description: "This channel is ready for DZN automatic updates.",
        color: 0x22d3ee,
        footer: { text: "DZN automation test post" },
        timestamp: new Date().toISOString(),
      },
    ],
  };
  const deliveryIdentity = await createTestPostDeliveryIdentity(destination);
  const result = await deliverDiscordPayload(env, {
    guild_id: destination.guild_id,
    post_type: destination.post_type,
    discord_channel_id: destination.discord_channel_id,
    discord_webhook_url: destination.discord_webhook_url ?? null,
    enabled: 1,
  }, payload, existingMessageId, { deliveryNonce: deliveryIdentity.slice(0, 25) });
  if (result.mode === "not_configured") throw new Error("Configure the DZN bot token/channel permission or add a webhook URL.");
  return result;
}

function createTestPostDeliveryIdentity(destination: Pick<PostingDestination, "guild_id" | "post_type" | "discord_channel_id">) {
  return hashPayload({
    purpose: "dzn-discord-test-post",
    guild_id: destination.guild_id,
    post_type: destination.post_type,
    channel_id: destination.discord_channel_id,
  });
}

export function createTestPostDeliveryIdentityForTest(destination: Pick<PostingDestination, "guild_id" | "post_type" | "discord_channel_id">) {
  return createTestPostDeliveryIdentity(destination);
}

export async function recordDiscordPostingDeliveryState(env: Env, destination: {
  guild_id: string;
  post_type: AutoPostType;
  discord_channel_id: string;
}, delivery: DiscordDeliveryResult, payloadHash: string | null = null, dispatchStatus: DiscordPostDispatchStatus = "success", checkedAt?: string) {
  if (delivery.mode === "not_configured") return;
  const now = checkedAt ?? new Date().toISOString();
  await requireDb(env)
    .prepare(
      `INSERT INTO server_posting_state (
        id, guild_id, post_type, discord_channel_id, discord_message_id, last_posted_at,
        last_edited_at, last_payload_hash, last_error, last_dispatch_attempt_at,
        last_dispatch_status, last_dispatch_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?)
      ON CONFLICT(guild_id, post_type, discord_channel_id) DO UPDATE SET
        discord_message_id = COALESCE(excluded.discord_message_id, server_posting_state.discord_message_id),
        last_posted_at = COALESCE(server_posting_state.last_posted_at, excluded.last_posted_at),
        last_edited_at = excluded.last_edited_at,
        last_payload_hash = excluded.last_payload_hash,
        last_error = NULL,
        last_dispatch_attempt_at = excluded.last_dispatch_attempt_at,
        last_dispatch_status = excluded.last_dispatch_status,
        last_dispatch_error = NULL,
        updated_at = excluded.updated_at`,
    )
    .bind(
      crypto.randomUUID(),
      destination.guild_id,
      destination.post_type,
      destination.discord_channel_id,
      delivery.messageId,
      now,
      now,
      payloadHash,
      now,
      dispatchStatus,
      now,
      now,
    )
    .run();
}

export function classifyDiscordPostingError(error: unknown): PostingPermissionCheck {
  const checkedAt = new Date().toISOString();
  if (error instanceof DiscordDeliveryError && error.mode === "bot") {
    if (error.status === 401) {
      return {
        ok: false,
        mode: "not_configured",
        missing_permissions: [],
        warning: "DZN bot posting is not configured correctly. Check the bot token or provide a webhook fallback.",
        checked_at: checkedAt,
      };
    }
    if (error.status === 403 || error.status === 404) {
      return {
        ok: false,
        mode: "missing_permissions",
        missing_permissions: [...REQUIRED_BOT_PERMISSION_LABELS],
        warning: permissionWarning(REQUIRED_BOT_PERMISSION_LABELS),
        checked_at: checkedAt,
      };
    }
  }

  return {
    ok: false,
    mode: "not_configured",
    missing_permissions: [],
    warning: error instanceof Error ? error.message : "Discord test post failed.",
    checked_at: checkedAt,
  };
}

export function getPostingDeliveryMode(env: Env, destination: {
  discord_channel_id?: string | null;
  discord_webhook_url?: string | null;
}): DeliveryMode {
  if (env.DISCORD_BOT_TOKEN && destination.discord_channel_id) return "bot";
  if (destination.discord_webhook_url) return "webhook";
  return "not_configured";
}

export async function fetchDiscordPostingChannels(env: Env, guildId: string, options: { allowedMemberIds?: string[] } = {}): Promise<DiscordPostingChannel[]> {
  const botToken = normalizeBotToken(env.DISCORD_BOT_TOKEN);
  if (!botToken) throw new DiscordChannelFetchError("missing_bot_token", "DISCORD_BOT_TOKEN is not configured in Cloudflare Pages.");
  const response = await fetchDiscordApi(botToken, `/guilds/${encodeURIComponent(guildId)}/channels`);
  if (!response.ok) {
    if (response.status === 403) throw new DiscordChannelFetchError("discord_api_403", "Discord returned 403 while fetching guild channels.", response.status);
    if (response.status === 404) throw new DiscordChannelFetchError("bot_not_in_guild", "DZN bot is not connected to this Discord server.", response.status);
    throw new DiscordChannelFetchError("discord_api_error", `Discord channel fetch failed with ${response.status}.`, response.status);
  }
  const channels = await response.json().catch(() => null) as DiscordChannel[] | null;
  if (!Array.isArray(channels)) {
    throw new DiscordChannelFetchError("discord_api_invalid_response", "Discord returned an unexpected channel response.");
  }
  const permissionContext = await getBotGuildPermissionContext(botToken, guildId);
  const categories = new Map<string, { name: string | null; position: number | null; channel: DiscordChannel }>(
    channels
      .filter((channel) => Number(channel.type) === 4 && typeof channel.name === "string")
      .map((channel) => [String(channel.id), { name: channel.name ?? null, position: numberOrNull(channel.position), channel }]),
  );

  return channels
    .filter((channel) => isPostableChannelType(channel.type) && typeof channel.id === "string")
    .map((channel) => {
      const category = typeof channel.parent_id === "string" ? categories.get(channel.parent_id) ?? null : null;
      const evaluation = permissionContext
        ? getChannelPermissionEvaluationFromContext(permissionContext, channel)
        : {
            permissions: parsePermissionBits(channel.permissions),
            source: "unknown" as const,
            botHasAdministrator: false,
          };
      const permissions = evaluation.permissions;
      const missing = getMissingRequiredBotPermissions(evaluation);
      const canManageMessages = permissions === null ? false : OPTIONAL_BOT_CHANNEL_PERMISSIONS.every(([, bit]) => (permissions & bit) === bit);
      const channelId = String(channel.id);
      const channelName = String(channel.name ?? "unknown-channel");
      return {
        channel_id: channelId,
        channel_name: channelName,
        channel_type: Number(channel.type) === 5 ? "announcement" as const : "text" as const,
        category_name: category?.name ?? null,
        position: numberOrNull(channel.position) ?? 0,
        category_position: category?.position ?? null,
        can_view: permissions === null ? true : !missing.includes("View Channel"),
        can_send: permissions === null ? true : !missing.includes("Send Messages"),
        can_embed: permissions === null ? true : !missing.includes("Embed Links"),
        can_read_history: permissions === null ? true : !missing.includes("Read Message History"),
        can_manage_messages: evaluation.botHasAdministrator || canManageMessages,
        restricted_from_everyone: permissionContext
          ? isRestrictedReviewChannel(permissionContext, channel, options.allowedMemberIds ?? [])
          : false,
        can_post: evaluation.botHasAdministrator || permissions === null ? true : missing.length === 0,
        missing_permissions: missing,
        permission_source: evaluation.source,
        permission_diagnostics: buildChannelPermissionDiagnostics(channelId, channelName, permissionContext ?? null, evaluation, missing),
      };
    })
    .sort((a, b) =>
      (a.category_position ?? Number.MAX_SAFE_INTEGER) - (b.category_position ?? Number.MAX_SAFE_INTEGER)
      || a.position - b.position
      || a.channel_name.localeCompare(b.channel_name)
    );
}

export async function verifyDiscordPostingChannel(env: Env, guildId: string, channelId: string, options: { allowedMemberIds?: string[] } = {}): Promise<DiscordPostingChannel | null> {
  const botToken = normalizeBotToken(env.DISCORD_BOT_TOKEN);
  if (!botToken) return null;
  const response = await fetchDiscordApi(botToken, `/channels/${encodeURIComponent(channelId)}`);
  if (!response.ok) {
    if (response.status === 429 || response.status >= 500) {
      throw new DiscordChannelFetchError("discord_api_error", `Discord channel verification failed with ${response.status}.`, response.status);
    }
    return null;
  }
  const channel = await response.json().catch(() => null) as DiscordChannel | null;
  if (!channel || channel.guild_id !== guildId || !isPostableChannelType(channel.type)) return null;
  const permissionContext = await getBotGuildPermissionContext(botToken, guildId);
  const category = await getChannelParentCategory(botToken, guildId, channel);
  const evaluation = permissionContext
    ? getChannelPermissionEvaluationFromContext(permissionContext, channel)
    : {
        permissions: await getBotChannelPermissionBits(botToken, channel),
        source: "unknown" as const,
        botHasAdministrator: false,
      };
  const permissions = evaluation.permissions;
  const missing = getMissingRequiredBotPermissions(evaluation);
  const canManageMessages = permissions === null ? false : OPTIONAL_BOT_CHANNEL_PERMISSIONS.every(([, bit]) => (permissions & bit) === bit);
  const channelName = String(channel.name ?? "unknown-channel");
  return {
    channel_id: channelId,
    channel_name: channelName,
    channel_type: Number(channel.type) === 5 ? "announcement" : "text",
    category_name: typeof category?.name === "string" ? category.name : null,
    position: numberOrNull(channel.position) ?? 0,
    category_position: numberOrNull(category?.position),
    can_view: permissions === null ? true : !missing.includes("View Channel"),
    can_send: permissions === null ? true : !missing.includes("Send Messages"),
    can_embed: permissions === null ? true : !missing.includes("Embed Links"),
    can_read_history: permissions === null ? true : !missing.includes("Read Message History"),
    can_manage_messages: evaluation.botHasAdministrator || canManageMessages,
    restricted_from_everyone: permissionContext
      ? isRestrictedReviewChannel(permissionContext, channel, options.allowedMemberIds ?? [])
      : false,
    can_post: evaluation.botHasAdministrator || permissions === null ? true : missing.length === 0,
    missing_permissions: missing,
    permission_source: evaluation.source,
    permission_diagnostics: buildChannelPermissionDiagnostics(channelId, channelName, permissionContext ?? null, evaluation, missing),
  };
}

export async function checkDiscordPostingPermissions(env: Env, destination: {
  discord_channel_id?: string | null;
  discord_webhook_url?: string | null;
}): Promise<PostingPermissionCheck> {
  const checkedAt = new Date().toISOString();
  const botToken = normalizeBotToken(env.DISCORD_BOT_TOKEN);
  if (botToken && destination.discord_channel_id) {
    try {
      const response = await fetchDiscordApi(botToken, `/channels/${encodeURIComponent(destination.discord_channel_id)}`);
      if (!response.ok) {
        if (response.status === 401) {
          return {
            ok: Boolean(destination.discord_webhook_url),
            mode: destination.discord_webhook_url ? "webhook" : "not_configured",
            missing_permissions: [],
            warning: destination.discord_webhook_url ? null : "DZN bot posting is not configured correctly. Check the bot token or provide a webhook fallback.",
            checked_at: checkedAt,
          };
        }
        if (destination.discord_webhook_url) {
          return {
            ok: true,
            mode: "webhook",
            missing_permissions: [],
            warning: null,
            checked_at: checkedAt,
          };
        }
        return {
          ok: false,
          mode: "missing_permissions",
          missing_permissions: ["View Channel"],
          warning: permissionWarning(["View Channel"]),
          checked_at: checkedAt,
        };
      }

      const channel = await response.json().catch(() => null) as DiscordChannel | null;
      const permissions = await getBotChannelPermissionBits(botToken, channel);
      if (permissions !== null) {
        const missing = REQUIRED_BOT_CHANNEL_PERMISSIONS
          .filter(([, bit]) => (permissions & bit) !== bit)
          .map(([label]) => label);
        if (missing.length > 0) {
          if (destination.discord_webhook_url) {
            return {
              ok: true,
              mode: "webhook",
              missing_permissions: [],
              warning: null,
              checked_at: checkedAt,
            };
          }
          return {
            ok: false,
            mode: "missing_permissions",
            missing_permissions: missing,
            warning: permissionWarning(missing),
            checked_at: checkedAt,
          };
        }
      }

      return {
        ok: true,
        mode: "bot",
        missing_permissions: [],
        warning: null,
        checked_at: checkedAt,
      };
    } catch {
      return {
        ok: Boolean(destination.discord_webhook_url),
        mode: destination.discord_webhook_url ? "webhook" : "missing_permissions",
        missing_permissions: destination.discord_webhook_url ? [] : ["View Channel"],
        warning: destination.discord_webhook_url ? null : permissionWarning(["View Channel"]),
        checked_at: checkedAt,
      };
    }
  }

  if (destination.discord_webhook_url) {
    return {
      ok: true,
      mode: "webhook",
      missing_permissions: [],
      warning: null,
      checked_at: checkedAt,
    };
  }

  return {
    ok: false,
    mode: "not_configured",
    missing_permissions: [],
    warning: "Add a Discord channel ID for bot mode or a webhook fallback before enabling automatic posts.",
    checked_at: checkedAt,
  };
}

async function deliverDiscordPayload(
  env: Env,
  destination: PostingDestination,
  payload: DiscordPayload,
  existingMessageId: string | null,
  options: { deliveryNonce?: string; timeoutMs?: number } = {},
): Promise<DiscordDeliveryResult> {
  const deliveryNonce = options.deliveryNonce ?? (await hashPayload({
    guild_id: destination.guild_id,
    post_type: destination.post_type,
    channel_id: destination.discord_channel_id,
    payload,
  })).slice(0, 25);
  const botToken = normalizeBotToken(env.DISCORD_BOT_TOKEN);
  if (botToken && destination.discord_channel_id) {
    try {
      const delivery = await sendOrEditWithBot(botToken, destination.discord_channel_id, payload, existingMessageId, deliveryNonce, options.timeoutMs);
      return { mode: "bot", ...delivery };
    } catch (error) {
      if (error instanceof DiscordRequestTimeoutError) throw error;
      if (!destination.discord_webhook_url || existingMessageId || !(error instanceof DiscordDeliveryError)
        || error.operation !== "post" || ![401, 403, 404].includes(error.status)) throw error;
      console.warn("DZN DISCORD BOT POST FAILED, WEBHOOK FALLBACK", {
        guildId: destination.guild_id,
        postType: destination.post_type,
        message: error instanceof Error ? error.message : "Discord bot post failed",
      });
    }
  }

  if (destination.discord_webhook_url) {
    const delivery = await sendOrEditWithWebhook(destination.discord_webhook_url, payload, existingMessageId, options.timeoutMs);
    return { mode: "webhook", ...delivery };
  }

  return { mode: "not_configured", messageId: null, operation: "none" };
}

async function sendOrEditWithBot(
  botToken: string,
  channelId: string,
  payload: DiscordPayload,
  existingMessageId: string | null,
  deliveryNonce: string,
  timeoutMs = DISCORD_REQUEST_TIMEOUT_MS,
) {
  const headers = {
    authorization: `Bot ${botToken}`,
    "content-type": "application/json",
  };
  let messageId = existingMessageId;
  if (messageId) {
    const editResponse = await fetchDiscordDeliveryRequest(
      `https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`,
      { method: "PATCH", headers, body: JSON.stringify(stripWebhookOnlyFields(payload)) },
      { mode: "bot", operation: "edit", timeoutMs },
    );
    if (editResponse.ok) return { messageId, operation: "edited" as const };
    if (editResponse.status !== 404) {
      throw new DiscordDeliveryError(`Discord bot edit failed with ${editResponse.status}`, editResponse.status, "edit", "bot");
    }
    messageId = null;
  }

  const sendResponse = await fetchDiscordDeliveryRequest(
    `https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ ...stripWebhookOnlyFields(payload), nonce: deliveryNonce, enforce_nonce: true }),
    },
    { mode: "bot", operation: "post", timeoutMs },
  );
  if (sendResponse.status >= 500 || sendResponse.status === 408) {
    throw new DiscordRequestTimeoutError("post", "bot", "discord_create_outcome_unknown");
  }
  if (!sendResponse.ok) {
    throw new DiscordDeliveryError(`Discord bot post failed with ${sendResponse.status}`, sendResponse.status, "post", "bot");
  }
  const message = await sendResponse.json().catch(() => null) as { id?: string } | null;
  if (typeof message?.id !== "string" || !message.id) throw new DiscordRequestTimeoutError("post", "bot", "discord_create_receipt_missing");
  return { messageId: message.id, operation: "sent" as const };
}

async function sendOrEditWithWebhook(webhookUrl: string, payload: DiscordPayload, existingMessageId: string | null, timeoutMs = DISCORD_REQUEST_TIMEOUT_MS) {
  let messageId = existingMessageId;
  if (messageId) {
    const editResponse = await fetchDiscordDeliveryRequest(
      `${webhookUrl}/messages/${encodeURIComponent(messageId)}`,
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) },
      { mode: "webhook", operation: "edit", timeoutMs },
    );
    if (editResponse.ok) return { messageId, operation: "edited" as const };
    if (editResponse.status !== 404) {
      throw new DiscordDeliveryError(`Discord webhook edit failed with ${editResponse.status}`, editResponse.status, "edit", "webhook");
    }
    messageId = null;
  }
  const sendResponse = await fetchDiscordDeliveryRequest(
    `${webhookUrl}?wait=true`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) },
    { mode: "webhook", operation: "post", timeoutMs },
  );
  if (sendResponse.status >= 500 || sendResponse.status === 408) {
    throw new DiscordRequestTimeoutError("post", "webhook", "discord_create_outcome_unknown");
  }
  if (!sendResponse.ok) {
    throw new DiscordDeliveryError(`Discord webhook post failed with ${sendResponse.status}`, sendResponse.status, "post", "webhook");
  }
  const message = await sendResponse.json().catch(() => null) as { id?: string } | null;
  if (typeof message?.id !== "string" || !message.id) throw new DiscordRequestTimeoutError("post", "webhook", "discord_create_receipt_missing");
  return { messageId: message.id, operation: "sent" as const };
}

function stripWebhookOnlyFields(payload: DiscordPayload) {
  const { username: _username, ...rest } = payload;
  void _username;
  return rest;
}

async function recordPostingStateError(env: Env, destination: PostingDestination, message: string) {
  const now = new Date().toISOString();
  await requireDb(env)
    .prepare(
      `INSERT INTO server_posting_state (
        id, guild_id, post_type, discord_channel_id, discord_message_id, last_posted_at,
        last_edited_at, last_payload_hash, last_error, last_dispatch_attempt_at,
        last_dispatch_status, last_dispatch_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, 'failed', ?, ?, ?)
      ON CONFLICT(guild_id, post_type, discord_channel_id) DO UPDATE SET
        last_error = excluded.last_error,
        last_dispatch_attempt_at = excluded.last_dispatch_attempt_at,
        last_dispatch_status = excluded.last_dispatch_status,
        last_dispatch_error = excluded.last_dispatch_error,
        updated_at = excluded.updated_at`,
    )
    .bind(crypto.randomUUID(), destination.guild_id, destination.post_type, destination.discord_channel_id, message, now, message, now, now)
    .run();
}

async function recordAmbiguousDiscordDelivery(
  env: Env,
  destination: PostingDestination,
  payloadHash: string,
  message: string,
  status: "webhook_delivery_ambiguous" | "bot_delivery_retry_pending" | "bot_delivery_ambiguous",
) {
  const now = new Date().toISOString();
  await requireDb(env)
    .prepare(
      `INSERT INTO server_posting_state (
        id, guild_id, post_type, discord_channel_id, discord_message_id, last_posted_at,
        last_edited_at, last_payload_hash, last_error, last_dispatch_attempt_at,
        last_dispatch_status, last_dispatch_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id, post_type, discord_channel_id) DO UPDATE SET
        last_payload_hash = excluded.last_payload_hash,
        last_error = excluded.last_error,
        last_dispatch_attempt_at = excluded.last_dispatch_attempt_at,
        last_dispatch_status = excluded.last_dispatch_status,
        last_dispatch_error = excluded.last_dispatch_error,
        updated_at = excluded.updated_at`,
    )
    .bind(crypto.randomUUID(), destination.guild_id, destination.post_type, destination.discord_channel_id, payloadHash, message, now, status, message, now, now)
    .run();
}

async function recordPostingDispatchStatus(
  env: Env,
  destination: PostingDestination,
  status: DiscordPostDispatchStatus,
  error: string | null,
) {
  const now = new Date().toISOString();
  await requireDb(env)
    .prepare(
      `INSERT INTO server_posting_state (
        id, guild_id, post_type, discord_channel_id, discord_message_id, last_posted_at,
        last_edited_at, last_payload_hash, last_error, last_dispatch_attempt_at,
        last_dispatch_status, last_dispatch_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id, post_type, discord_channel_id) DO UPDATE SET
        last_error = COALESCE(excluded.last_error, server_posting_state.last_error),
        last_dispatch_attempt_at = excluded.last_dispatch_attempt_at,
        last_dispatch_status = excluded.last_dispatch_status,
        last_dispatch_error = excluded.last_dispatch_error,
        updated_at = excluded.updated_at
      WHERE COALESCE(server_posting_state.last_dispatch_status, '') NOT IN
        ('webhook_delivery_ambiguous', 'bot_delivery_ambiguous', 'bot_delivery_retry_pending')`,
    )
    .bind(
      crypto.randomUUID(),
      destination.guild_id,
      destination.post_type,
      destination.discord_channel_id,
      error,
      now,
      status,
      error,
      now,
      now,
    )
    .run();
}

type DiscordChannel = {
  id?: string | null;
  name?: string | null;
  type?: number | string | null;
  guild_id?: string | null;
  parent_id?: string | null;
  position?: number | string | null;
  permissions?: string | number | null;
  permission_overwrites?: Array<{
    id: string;
    type: number | string;
    allow?: string | number | null;
    deny?: string | number | null;
  }>;
};

type BotPermissionContext = {
  botUserId: string;
  guildId: string;
  roleIds: Set<string>;
  botManagedRoleIds: Set<string>;
  roleNames: string[];
  rolePermissions: Map<string, bigint>;
  everyonePermissions: bigint;
  basePermissions: bigint;
};

type PermissionOverwrite = NonNullable<DiscordChannel["permission_overwrites"]>[number];

type PermissionEvaluation = {
  permissions: bigint | null;
  source: DiscordPermissionSource;
  botHasAdministrator: boolean;
};

async function fetchDiscordApi(botToken: string, path: string) {
  return fetchDiscordRequest(`https://discord.com/api/v10${path}`, {
    headers: { authorization: `Bot ${botToken}` },
  }, 5000);
}

async function fetchDiscordRequest(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = DISCORD_REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const boundedTimeoutMs = Math.max(100, Math.min(Math.trunc(timeoutMs) || DISCORD_REQUEST_TIMEOUT_MS, 5000));
  const timeout = setTimeout(() => controller.abort("DZN_DISCORD_REQUEST_TIMEOUT"), boundedTimeoutMs);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    const body = await response.arrayBuffer();
    return new Response(body.byteLength ? body : null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("discord_request_timeout");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchDiscordDeliveryRequest(
  input: RequestInfo | URL,
  init: RequestInit,
  options: { mode: "bot" | "webhook"; operation: "post" | "edit"; timeoutMs?: number },
) {
  try {
    return await fetchDiscordRequest(input, init, options.timeoutMs);
  } catch (error) {
    if (error instanceof Error && error.message === "discord_request_timeout") {
      throw new DiscordRequestTimeoutError(options.operation, options.mode);
    }
    if (options.operation === "post") throw new DiscordRequestTimeoutError("post", options.mode, "discord_create_outcome_unknown");
    throw error;
  }
}

export function fetchDiscordRequestForTest(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = DISCORD_REQUEST_TIMEOUT_MS) {
  return fetchDiscordRequest(input, init, timeoutMs);
}

export function sendDiscordBotMessageForTest(payload: DiscordPayload, deliveryNonce: string, timeoutMs: number) {
  return sendOrEditWithBot("test-token", "test-channel", payload, null, deliveryNonce, timeoutMs);
}

async function getBotChannelPermissionBits(botToken: string, channel: DiscordChannel | null): Promise<bigint | null> {
  const direct = parsePermissionBits(channel?.permissions);
  if (direct !== null) return direct;
  const guildId = typeof channel?.guild_id === "string" ? channel.guild_id : null;
  if (!guildId) return null;

  try {
    const context = await getBotGuildPermissionContext(botToken, guildId);
    return context ? getChannelPermissionEvaluationFromContext(context, channel).permissions : null;
  } catch {
    return null;
  }
}

async function getBotGuildPermissionContext(botToken: string, guildId: string): Promise<BotPermissionContext | null> {
  const meResponse = await fetchDiscordApi(botToken, "/users/@me");
  if (!meResponse.ok) {
    throwForRetryableDiscordResponse(meResponse, "bot identity");
    return null;
  }
  const me = await meResponse.json().catch(() => null) as { id?: string } | null;
  const botUserId = typeof me?.id === "string" ? me.id : null;
  if (!botUserId) return null;

  const [memberResponse, rolesResponse] = await Promise.all([
    fetchDiscordApi(botToken, `/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(botUserId)}`),
    fetchDiscordApi(botToken, `/guilds/${encodeURIComponent(guildId)}/roles`),
  ]);
  if (!memberResponse.ok) {
    throwForRetryableDiscordResponse(memberResponse, "bot guild membership");
    return null;
  }
  if (!rolesResponse.ok) {
    throwForRetryableDiscordResponse(rolesResponse, "guild roles");
    return null;
  }
  const member = await memberResponse.json().catch(() => null) as { roles?: Array<string | number> } | null;
  const roles = await rolesResponse.json().catch(() => null) as Array<{ id?: string | number; name?: string | null; permissions?: string | number | null; tags?: { bot_id?: string | number | null } | null }> | null;
  if (!Array.isArray(roles)) return null;

  const roleIds = new Set(Array.isArray(member?.roles) ? member.roles.map(String) : []);
  const botManagedRoleIds = new Set<string>();
  const rolePermissions = new Map<string, bigint>();
  let basePermissions = BigInt(0);
  let everyonePermissions = BigInt(0);
  const roleNames: string[] = [];
  for (const role of roles) {
    const roleId = typeof role.id === "string" || typeof role.id === "number" ? String(role.id) : null;
    if (roleId) rolePermissions.set(roleId, parsePermissionBits(role.permissions) ?? BigInt(0));
    if (roleId && String(role.tags?.bot_id ?? "") === botUserId) botManagedRoleIds.add(roleId);
    if (roleId === guildId) everyonePermissions = parsePermissionBits(role.permissions) ?? BigInt(0);
    if (roleId === guildId || (roleId && roleIds.has(roleId))) {
      basePermissions |= parsePermissionBits(role.permissions) ?? BigInt(0);
      if (roleId !== guildId && typeof role.name === "string" && role.name.trim()) {
        roleNames.push(role.name.trim());
      }
    }
  }
  return { botUserId, guildId, roleIds, botManagedRoleIds, roleNames, rolePermissions, everyonePermissions, basePermissions };
}

function throwForRetryableDiscordResponse(response: Response, operation: string) {
  if (response.status === 429 || response.status >= 500) {
    throw new DiscordChannelFetchError("discord_api_error", `Discord ${operation} lookup failed with ${response.status}.`, response.status);
  }
}

function isRestrictedReviewChannel(context: BotPermissionContext, channel: DiscordChannel, allowedMemberIds: string[]) {
  if (hasPermission(context.everyonePermissions, DISCORD_ADMINISTRATOR_PERMISSION)) return false;
  let permissions = context.everyonePermissions;
  const applyEveryoneOverwrite = (overwrites: PermissionOverwrite[]) => {
    const overwrite = overwrites.find((item) => String(item.id) === context.guildId && String(item.type) === "0");
    permissions = applyPermissionOverwrite(permissions, overwrite);
  };
  // Synced child channels repeat their category overwrites. Unsynced children do not inherit them.
  applyEveryoneOverwrite(Array.isArray(channel.permission_overwrites) ? channel.permission_overwrites : []);
  const viewChannel = DISCORD_PERMISSION_ONE << BigInt(10);
  if (hasPermission(permissions, viewChannel)) return false;

  const overwrites = channel.permission_overwrites ?? [];
  const everyoneOverwrite = overwrites.find((overwrite) => String(overwrite.id) === context.guildId && String(overwrite.type) === "0");
  const everyoneExplicitlyDenied = hasPermission(parsePermissionBits(everyoneOverwrite?.deny) ?? BigInt(0), viewChannel);
  if (!everyoneExplicitlyDenied) {
    for (const [roleId, rolePermissions] of context.rolePermissions) {
      if (roleId === context.guildId || context.botManagedRoleIds.has(roleId)) continue;
      const roleOverwrite = overwrites.find((overwrite) => String(overwrite.id) === roleId && String(overwrite.type) === "0");
      const channelRolePermissions = applyPermissionOverwrite(rolePermissions, roleOverwrite);
      if (hasPermission(channelRolePermissions, viewChannel) && !isPrivilegedDiscordRole(rolePermissions)) return false;
    }
  }

  const allowedMembers = new Set([context.botUserId, ...allowedMemberIds]);
  for (const overwrite of overwrites) {
    if (!hasPermission(parsePermissionBits(overwrite.allow) ?? BigInt(0), viewChannel)) continue;
    const id = String(overwrite.id);
    if (String(overwrite.type) === "1") {
      if (!allowedMembers.has(id)) return false;
      continue;
    }
    if (String(overwrite.type) !== "0" || context.botManagedRoleIds.has(id)) continue;
    const rolePermissions = context.rolePermissions.get(id) ?? BigInt(0);
    if (!isPrivilegedDiscordRole(rolePermissions)) return false;
  }
  return true;
}

function isPrivilegedDiscordRole(permissions: bigint) {
  return hasPermission(permissions, DISCORD_ADMINISTRATOR_PERMISSION)
    || hasPermission(permissions, DISCORD_MANAGE_CHANNELS_PERMISSION)
    || hasPermission(permissions, DISCORD_MANAGE_GUILD_PERMISSION);
}

function getChannelPermissionEvaluationFromContext(context: BotPermissionContext, channel: DiscordChannel | null): PermissionEvaluation {
  if (!channel) return { permissions: null, source: "unknown", botHasAdministrator: false };
  const botHasAdministrator = hasPermission(context.basePermissions, DISCORD_ADMINISTRATOR_PERMISSION);
  if (botHasAdministrator) {
    return {
      permissions: context.basePermissions | getRequiredBotPermissionBits() | getOptionalBotPermissionBits(),
      source: "administrator",
      botHasAdministrator: true,
    };
  }

  let permissions = context.basePermissions;
  let source: DiscordPermissionSource = "guild_roles";
  const channelOverwrites = Array.isArray(channel.permission_overwrites) ? channel.permission_overwrites : [];
  if (channelOverwrites.length > 0) {
    const channelResult = applyPermissionOverwritesForContext(permissions, channelOverwrites, context, "channel_overwrite");
    permissions = channelResult.permissions;
    if (channelResult.source !== "guild_roles") {
      source = channelResult.source;
    }
  }

  return { permissions, source, botHasAdministrator };
}

function applyPermissionOverwritesForContext(
  startingPermissions: bigint,
  overwrites: PermissionOverwrite[],
  context: BotPermissionContext,
  overwriteSource: "category_overwrite" | "channel_overwrite",
) {
  const everyoneOverwrite = overwrites.find((overwrite) => String(overwrite.id) === context.guildId && String(overwrite.type) === "0");
  let permissions = applyPermissionOverwrite(startingPermissions, everyoneOverwrite);
  let source: DiscordPermissionSource = everyoneOverwrite ? overwriteSource : "guild_roles";

  let roleAllow = BigInt(0);
  let roleDeny = BigInt(0);
  for (const overwrite of overwrites) {
    if (String(overwrite.type) !== "0" || !context.roleIds.has(String(overwrite.id))) continue;
    roleAllow |= parsePermissionBits(overwrite.allow) ?? BigInt(0);
    roleDeny |= parsePermissionBits(overwrite.deny) ?? BigInt(0);
  }
  if (roleAllow !== BigInt(0) || roleDeny !== BigInt(0)) {
    source = overwriteSource;
  }
  permissions = (permissions & ~roleDeny) | roleAllow;

  const memberOverwrite = overwrites.find((overwrite) => String(overwrite.id) === context.botUserId && String(overwrite.type) === "1");
  if (memberOverwrite) source = "member_overwrite";
  return {
    permissions: applyPermissionOverwrite(permissions, memberOverwrite),
    source,
  };
}

async function getChannelParentCategory(botToken: string, guildId: string, channel: DiscordChannel | null) {
  const parentId = typeof channel?.parent_id === "string" ? channel.parent_id : null;
  if (!parentId) return null;
  try {
    const response = await fetchDiscordApi(botToken, `/guilds/${encodeURIComponent(guildId)}/channels`);
    if (!response.ok) return null;
    const channels = await response.json().catch(() => null) as DiscordChannel[] | null;
    if (!Array.isArray(channels)) return null;
    return channels.find((item) => item.id === parentId && Number(item.type) === 4) ?? null;
  } catch {
    return null;
  }
}

function buildChannelPermissionDiagnostics(
  channelId: string,
  channelName: string,
  context: BotPermissionContext | null,
  evaluation: PermissionEvaluation,
  missingPermissions: string[],
): DiscordPostingChannelPermissionDiagnostics {
  return {
    selected_channel_id: channelId,
    selected_channel_name: channelName,
    bot_user_id: context?.botUserId ?? null,
    bot_role_ids: context ? [...context.roleIds] : [],
    bot_role_names: context?.roleNames ?? [],
    bot_has_administrator: evaluation.botHasAdministrator,
    base_guild_permissions: context ? context.basePermissions.toString() : null,
    effective_channel_permissions: evaluation.permissions?.toString() ?? null,
    permission_source: evaluation.source,
    missing_permissions: missingPermissions,
  };
}

function getMissingRequiredBotPermissions(evaluation: PermissionEvaluation) {
  if (evaluation.botHasAdministrator || evaluation.permissions === null) return [];
  return REQUIRED_BOT_CHANNEL_PERMISSIONS
    .filter(([, bit]) => (evaluation.permissions! & bit) !== bit)
    .map(([label]) => label);
}

function getRequiredBotPermissionBits() {
  return REQUIRED_BOT_CHANNEL_PERMISSIONS.reduce((bits, [, bit]) => bits | bit, BigInt(0));
}

function getOptionalBotPermissionBits() {
  return OPTIONAL_BOT_CHANNEL_PERMISSIONS.reduce((bits, [, bit]) => bits | bit, BigInt(0));
}

function isPostableChannelType(value: unknown) {
  const type = Number(value);
  return type === 0 || type === 5;
}

function numberOrNull(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function applyPermissionOverwrite(
  permissions: bigint,
  overwrite?: { allow?: string | number | null; deny?: string | number | null } | null,
) {
  if (!overwrite) return permissions;
  const allow = parsePermissionBits(overwrite.allow) ?? BigInt(0);
  const deny = parsePermissionBits(overwrite.deny) ?? BigInt(0);
  return (permissions & ~deny) | allow;
}

function hasPermission(permissions: bigint, permission: bigint) {
  return (permissions & permission) === permission;
}

export function evaluateDiscordChannelPermissionsForTest(input: {
  guildId: string;
  botUserId: string;
  botRoleIds: string[];
  botManagedRoleIds?: string[];
  allowedMemberIds?: string[];
  botRoleNames?: string[];
  rolePermissions?: Record<string, string | number | bigint>;
  basePermissions: string | number | bigint;
  everyonePermissions?: string | number | bigint;
  channelId?: string;
  channelName?: string;
  channelPermissionOverwrites?: PermissionOverwrite[];
  categoryPermissionOverwrites?: PermissionOverwrite[];
}) {
  const context: BotPermissionContext = {
    guildId: input.guildId,
    botUserId: input.botUserId,
    roleIds: new Set(input.botRoleIds),
    botManagedRoleIds: new Set(input.botManagedRoleIds ?? input.botRoleIds),
    roleNames: input.botRoleNames ?? [],
    rolePermissions: new Map(Object.entries(input.rolePermissions ?? {}).map(([id, permissions]) => [id, parsePermissionBits(permissions) ?? BigInt(0)])),
    everyonePermissions: parsePermissionBits(input.everyonePermissions ?? input.basePermissions) ?? BigInt(0),
    basePermissions: parsePermissionBits(input.basePermissions) ?? BigInt(0),
  };
  const channel: DiscordChannel = {
    id: input.channelId ?? "channel",
    name: input.channelName ?? "channel",
    type: 0,
    permission_overwrites: input.channelPermissionOverwrites ?? [],
  };
  const evaluation = getChannelPermissionEvaluationFromContext(context, channel);
  const missing = getMissingRequiredBotPermissions(evaluation);
  return {
    can_post: evaluation.botHasAdministrator || evaluation.permissions === null ? true : missing.length === 0,
    restricted_from_everyone: isRestrictedReviewChannel(context, channel, input.allowedMemberIds ?? []),
    missing_permissions: missing,
    permission_source: evaluation.source,
    diagnostics: buildChannelPermissionDiagnostics(channel.id ?? "channel", channel.name ?? "channel", context, evaluation, missing),
  };
}

function permissionWarning(missing: readonly string[]) {
  return missing.length
    ? `${DISCORD_CHANNEL_PERMISSION_WARNING} Missing: ${missing.join(", ")}.`
    : DISCORD_CHANNEL_PERMISSION_WARNING;
}

function normalizeBotToken(value: string | undefined | null) {
  if (!value?.trim()) return null;
  return value.trim().replace(/^Bot\s+/i, "");
}

function parsePermissionBits(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function renderDiscordPostPayload(postType: AutoPostType, cache: PublicCache | null, planKey: string) {
  const now = new Date().toISOString();
  const serverName = cache?.public_server_name ?? "DZN Server";
  const current = numberOrUnknown(cache?.current_player_count);
  const max = numberOrUnknown(cache?.max_player_count);
  const status = cache?.server_status ?? (cache?.server_online ? "online" : "unknown");
  const checkedAtMs = typeof cache?.last_status_update_at === "string" ? Date.parse(cache.last_status_update_at) : NaN;
  const validStatusTime = Number.isFinite(checkedAtMs) && checkedAtMs >= 0 && checkedAtMs <= Date.parse(now);
  const lastStatusChecked = validStatusTime ? `<t:${Math.floor(checkedAtMs / 1000)}:R>` : "unavailable";
  const planInterval = getServerStatusInterval(planKey);
  const admInterval = getAdmPullInterval(planKey);
  const title = postTitle(postType);
  const statusPost = postType === "basic_status_embed" || postType === "priority_status_embed";
  let embedTitle = statusPost ? `DZN Server Status - ${serverName}` : `${title} - ${serverName}`;
  let footerText = statusPost
    ? "DZN Network - Auto-updated from server status sync"
    : `DZN ${planKey.toUpperCase()} automation. Nitrado controls fresh log availability.`;
  let description: string;

  if (postType === "server_advert" || postType === "bump_announcement" || postType === "rating_review") {
    embedTitle = postType === "bump_announcement"
      ? `DZN Server Bump - ${serverName}`
      : postType === "rating_review"
        ? `DZN Server Reviews - ${serverName}`
        : `DZN Network Server Listing - ${serverName}`;
    footerText = planKey === "pro" ? "DZN Network - Pro server advert" : "DZN Network - Free server listing";
    description = [
      `Server: ${serverName}`,
      `Last reported status: ${validStatusTime ? status : "unknown"}`,
      `Last reported players: ${validStatusTime ? `${current} / ${max}` : "unknown"}`,
      `Last checked: ${lastStatusChecked}`,
      `Network rank: ${cache?.network_rank ?? "pending"}`,
      postType === "bump_announcement" ? "This server listing was bumped on DZN Network." : "View this server listing on DZN Network.",
      "Ratings and reviews are earned by players. Paid plans do not boost review scores or competitive stats.",
      `Updated at: ${now}`,
    ].join("\n");
  } else if (postType === "fresh_wipe" || postType === "event_announcement" || postType === "leaderboard_update" || postType === "longest_kill" || postType === "weekly_recap" || postType === "milestone") {
    embedTitle = `DZN Pro ${title} - ${serverName}`;
    footerText = "DZN Network - Pro automation";
    description = [
      `Server: ${serverName}`,
      `Players: ${current} / ${max}`,
      `Latest ADM update: ${cache?.last_adm_update_at ?? "waiting for ADM check"}`,
      `Network rank: ${cache?.network_rank ?? "pending"}`,
      "Pro Discord promotion is presentation only and does not affect leaderboard calculations.",
      `Updated at: ${now}`,
    ].join("\n");
  } else if (statusPost) {
    description = [
      `Server: ${serverName}`,
      `Last reported status: ${validStatusTime ? status : "unknown"}`,
      `Last reported players: ${validStatusTime ? `${current} / ${max}` : "unknown"}`,
      `Last checked: ${lastStatusChecked}`,
      "Data freshness: See when the server was last checked above.",
      `Plan: ${planKey.toUpperCase()}`,
      `Refresh interval: Every ${planInterval} minute${planInterval === 1 ? "" : "s"}`,
      `Updated at: ${now}`,
    ].join("\n");
  } else if (postType === "admin_logs_embed" || postType === "admin_alerts_embed") {
    const isLogs = postType === "admin_logs_embed";
    embedTitle = isLogs ? "DZN Admin Logs" : "DZN Admin Alerts";
    description = [
      isLogs ? "Admin log events are not available in this post." : "Admin alert events are not available in this post.",
      `Server: ${serverName}`,
      `Last checked: ${cache?.last_adm_update_at ?? "unavailable"}`,
      `Plan: ${planKey.toUpperCase()}`,
      `ADM check interval: Every ${admInterval} minute${admInterval === 1 ? "" : "s"}`,
      "Automatic ADM event posting is not available yet.",
    ].join("\n");
    footerText = "DZN Network - ADM event feed unavailable";
  } else {
    description = [
      `Server: ${serverName}`,
      `Latest ADM update: ${cache?.last_adm_update_at ?? "waiting for ADM check"}`,
      `Network rank: ${cache?.network_rank ?? "pending"}`,
      `Plan: ${planKey.toUpperCase()}`,
      `Updated at: ${now}`,
    ].join("\n");
  }

  return {
    username: "DZN Network",
    embeds: [
      {
        title: embedTitle,
        description,
        color: postType === "priority_status_embed" ? 0xfacc15 : 0x8b5cf6,
        footer: { text: footerText },
        timestamp: now,
      },
    ],
  };
}

// Kept temporarily so older deployed payload snapshots can be compared during incident debugging.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function renderDiscordPostPayloadLegacy(postType: AutoPostType, cache: PublicCache | null, planKey: string) {
  const serverName = cache?.public_server_name ?? "DZN Server";
  const current = numberOrUnknown(cache?.current_player_count);
  const max = numberOrUnknown(cache?.max_player_count);
  const status = cache?.server_status ?? (cache?.server_online ? "online" : "unknown");
  const lastStatusChecked = cache?.last_status_update_at ?? "waiting for status check";
  const planInterval = getServerStatusInterval(planKey);
  const title = postTitle(postType);
  const description = postType === "basic_status_embed" || postType === "priority_status_embed"
    ? [
        `Server: ${serverName}`,
        `Status: ${status}`,
        `Players: ${current} / ${max}`,
        `Last checked: ${lastStatusChecked}`,
        `Data freshness: ${cache?.last_status_update_at ? "Fresh" : "Waiting for fresh server data"}`,
        `Plan: ${planKey.toUpperCase()}`,
        `Refresh interval: Every ${planInterval} minute${planInterval === 1 ? "" : "s"}`,
      ].join("\n")
    : `Latest ADM update: ${cache?.last_adm_update_at ?? "waiting for ADM check"}\nNetwork rank: ${cache?.network_rank ?? "pending"}`;
  return {
    username: "DZN Network",
    embeds: [
      {
        title: postType === "basic_status_embed" || postType === "priority_status_embed"
          ? `DZN Server Status - ${serverName}`
          : `${title} - ${serverName}`,
        description,
        color: postType === "priority_status_embed" ? 0xfacc15 : 0x8b5cf6,
        footer: {
          text: postType === "basic_status_embed" || postType === "priority_status_embed"
            ? "DZN Network • Auto-updated from server status sync"
            : `DZN ${planKey.toUpperCase()} automation. Nitrado controls fresh log availability.`,
        },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

function hasMeaningfulAutoPostData(postType: AutoPostType, cache: PublicCache | null) {
  if (!cache) return false;
  // This renderer has no event records for admin feeds; never auto-send its placeholder.
  if (postType === "admin_logs_embed" || postType === "admin_alerts_embed") return false;
  const hasStatus = Boolean(cache.last_status_update_at)
    && (Boolean(cache.server_status && cache.server_status !== "unknown")
      || cache.server_online !== null || cache.current_player_count !== null);
  if (postType === "basic_status_embed" || postType === "priority_status_embed") return hasStatus;
  return hasStatus || (typeof cache.network_rank === "number" && Number.isFinite(cache.network_rank));
}

function hashPostingContent(payload: DiscordPayload) {
  return hashPayload(payload.embeds.map(({ title, description }) => ({
    title,
    description: description.split("\n")
      .filter((line) => !/^(?:Updated at|Last checked|Latest ADM update|Plan|Refresh interval|ADM check interval):/.test(line))
      .join("\n"),
  })));
}

export function discordPostingContentForTest(postType: AutoPostType, cache: PublicCache | null, planKey: string) {
  return hasMeaningfulAutoPostData(postType, cache)
    ? hashPostingContent(renderDiscordPostPayload(postType, cache, planKey))
    : null;
}

export function discordPostingPayloadForTest(postType: AutoPostType, cache: PublicCache | null, planKey: string) {
  return renderDiscordPostPayload(postType, cache, planKey);
}

function postTitle(postType: AutoPostType) {
  return postType
    .replace(/_embed$/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function isAutoPostDue(postType: AutoPostType, planKey: string, lastEditedAt: string | null | undefined) {
  if (!lastEditedAt) return true;
  const editedAt = Date.parse(lastEditedAt);
  if (!Number.isFinite(editedAt)) return true;
  return Date.now() - editedAt >= getAutoPostIntervalMinutes(postType, planKey) * 60 * 1000;
}

function getDigestIntervalMinutes(postType: AutoPostType) {
  if (postType === "daily_summary_embed") return 24 * 60;
  if (postType === "weekly_recap") return 7 * 24 * 60;
  return null;
}

function getAutoPostIntervalMinutes(postType: AutoPostType, planKey: string) {
  if (postType === "basic_status_embed" || postType === "priority_status_embed") {
    return getServerStatusInterval(planKey);
  }
  if (postType === "partner_featured_embed") return 24 * 60;
  return getDigestIntervalMinutes(postType) ?? getAdmPullInterval(planKey);
}

async function hashPayload(value: unknown) {
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function createPostingDeliveryIdentity(destination: PostingDestination, cache: PublicCache | null, planKey: string) {
  return hashPayload({
    guild_id: destination.guild_id,
    post_type: destination.post_type,
    channel_id: destination.discord_channel_id,
    plan_key: planKey,
    server_state: cache ? {
      public_server_name: cache.public_server_name,
      current_player_count: cache.current_player_count,
      max_player_count: cache.max_player_count,
      server_online: cache.server_online,
      server_status: cache.server_status,
      last_status_update_at: cache.last_status_update_at,
      last_adm_update_at: cache.last_adm_update_at,
      network_rank: cache.network_rank,
    } : null,
  });
}

export function createPostingDeliveryIdentityForTest(destination: PostingDestination, cache: PublicCache | null, planKey: string) {
  return createPostingDeliveryIdentity(destination, cache, planKey);
}

function numberOrUnknown(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "unknown";
}
