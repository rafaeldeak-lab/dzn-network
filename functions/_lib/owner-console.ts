import {
  SERVER_LIFECYCLE_STATUSES,
  canRunServerLifecycleTask,
  getServerLifecycleDisplay,
  normalizeServerLifecycleStatus,
  type ServerLifecycleStatus,
  type ServerLifecycleTask,
} from "../../lib/server-lifecycle";
import { readDznFeatureFlags } from "./feature-flags";
import { isPlatformCreatorEventGovernanceConfigured } from "./platform-creator";
import type { Env } from "./types";

const KNOWN_SERVERS = {
  nuketownServiceId: "18765761",
  warlordsServiceId: "900002",
};

const LIFECYCLE_OWNER_LABELS: Record<ServerLifecycleStatus, string> = {
  active_live: "Live sync active",
  active_degraded: "Live but degraded",
  token_needs_resave: "Token needs re-save",
  nitrado_upstream_down: "Nitrado temporarily unavailable",
  stale_monitoring: "Stale monitoring",
  expired_detected: "Server appears expired",
  deletion_imminent: "Deletion may be imminent",
  final_sync_pending: "Final sync pending",
  final_sync_complete: "Final sync complete - live sync stopped",
  legacy_offline: "Legacy offline - historical stats preserved",
  archived_hidden: "Archived / hidden - active sync disabled",
};

export type OwnerResourceTaskState = {
  task: ServerLifecycleTask;
  enabled: boolean;
  skipReason: string | null;
};

export type OwnerServerResourceState = {
  admSyncEnabled: boolean;
  metadataRefreshEnabled: boolean;
  playerCountPollingEnabled: boolean;
  discordPostingEnabled: boolean;
  serverWarsEligible: boolean;
  publicLiveEligible: boolean;
  consumingScheduledResources: boolean;
  excludedFromActiveSync: boolean;
  skippedReason: string | null;
  tasks: OwnerResourceTaskState[];
};

export type OwnerServerRow = {
  id: string;
  serverName: string;
  slug: string | null;
  owner: {
    userId: string | null;
    username: string | null;
    discordId: string | null;
  };
  guild: {
    guildId: string | null;
    discordGuildId: string | null;
    name: string | null;
  };
  nitradoServiceId: string | null;
  nitradoServiceName: string | null;
  serverType: string | null;
  status: string | null;
  listingVisibility: string | null;
  lifecycleStatus: ServerLifecycleStatus;
  lifecycleLabel: string;
  lifecycleMessage: string;
  lifecycleReason: string | null;
  ownerActionRequired: boolean;
  ownerActionReason: string | null;
  syncResourceStatus: "active" | "reduced" | "stopped";
  playerCount: {
    current: number | null;
    max: number | null;
    status: string | null;
    source: string | null;
    freshness: string | null;
    lastSuccessfulCheckAt: string | null;
    lastFailedCheckAt: string | null;
  };
  adm: {
    latestFile: string | null;
    latestProcessedFile: string | null;
    lastProcessedOffset: number | null;
    lastProcessedLine: number | null;
    latestImportedEventAt: string | null;
    lastSuccessfulImportAt: string | null;
    lastAttemptedReadAt: string | null;
    status: string | null;
  };
  tokenStatus: "readable" | "decrypt_failed" | "needs_resave" | "unknown";
  publicProfileUrl: string | null;
  dashboardUrl: string | null;
  plan: {
    key: string | null;
    status: string | null;
  };
  billing: {
    paid: boolean;
    accountPresent: boolean;
    planKey: string | null;
    status: string | null;
    source: "server" | "owner" | "none";
    customerReferencePresent: boolean;
    subscriptionReferencePresent: boolean;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
  };
  onboarding: {
    verifiedServer: boolean;
    tokenRecordPresent: boolean;
    tokenValid: boolean | null;
    serviceAccess: boolean | null;
    admLogsFound: boolean | null;
    dayzServiceDetected: boolean | null;
    lastTestedAt: string | null;
  };
  setupNotification: {
    websiteStatus: "not_sent" | "sent_unread" | "read" | "opened";
    sentAt: string | null;
    readAt: string | null;
    openedAt: string | null;
    discordStatus: "not_sent" | "disabled_by_owner" | "delivered" | "failed" | "unknown";
    discordNotificationsEnabled: boolean;
  };
  supportBlockers: OwnerSupportBlocker[];
  stats: {
    totalKills: number;
    totalDeaths: number;
    totalJoins: number;
    totalDisconnects: number;
    uniquePlayers: number;
    buildScore: number;
    lastEventAt: string | null;
    lastBuildAt: string | null;
  };
  resource: OwnerServerResourceState;
  nextRetryAfter: string | null;
  nextMetadataCheckAt: string | null;
  nextPlayerCountCheckAt: string | null;
  nextAdmDiscoveryAt: string | null;
  nextAdmProcessingAt: string | null;
  lastSkipReason: string | null;
  badges: string[];
  knownRole: "nuketown" | "pandora" | "warlords" | null;
};

export type OwnerSupportBlocker = {
  key: "billing" | "verification" | "service_check" | "status_sync" | "adm_sync";
  severity: "blocking" | "attention";
  title: string;
  recommendation: string;
};

export type OwnerOverview = {
  counts: {
    totalLinkedServers: number;
    serversConsumingSyncResources: number;
    serversSkippedFromSync: number;
  } & Record<ServerLifecycleStatus, number>;
  featureFlags: {
    dznPulseEnabled: boolean;
    discordNotificationsEnabled: boolean;
    freeProAdvertisingStatus: "live";
  };
  ownerAccess: {
    allowlistConfigured: boolean;
    creatorEventGovernanceConfigured: boolean;
  };
  knownServers: {
    nuketown: KnownServerSummary | null;
    pandora: KnownServerSummary | null;
    warlords: KnownServerSummary | null;
  };
  health: {
    publicRoutes: StoredJobHealth | null;
    admCycleWatch: StoredJobHealth | null;
    autoUpdateScheduler: StoredJobHealth | null;
  };
  generatedAt: string;
};

export type KnownServerSummary = {
  id: string;
  name: string;
  status: string | null;
  lifecycleStatus: ServerLifecycleStatus;
  lifecycleLabel: string;
  publicVisibility: string | null;
  latestAdmFile: string | null;
  latestImportedEventAt: string | null;
  playerCount: string;
};

export type StoredJobHealth = {
  source: string | null;
  jobType: string | null;
  status: string | null;
  createdAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  processedCount: number | null;
  skippedCount: number | null;
  failedCount: number | null;
  error: string | null;
};

export type OwnerAuditLog = {
  items: never[];
  message: string;
  phase: "phase_1_read_only";
};

type OwnerServerRecord = Record<string, unknown>;

export function getOwnerLifecycleLabel(status: ServerLifecycleStatus) {
  return LIFECYCLE_OWNER_LABELS[status];
}

export async function getOwnerOverview(env: Env): Promise<OwnerOverview> {
  const [servers, publicRoutes, admCycleWatch, autoUpdateScheduler] = await Promise.all([
    getOwnerServers(env),
    getLatestStoredJobHealth(env, ["public", "production-smoke", "route-health"]),
    getLatestStoredJobHealth(env, ["adm", "adm-cycle-watch", "adm-cycle"]),
    getLatestStoredJobHealth(env, ["metadata", "player-count", "server-wars", "auto-update"]),
  ]);

  const counts = createLifecycleCounts();
  let serversConsumingSyncResources = 0;
  let serversSkippedFromSync = 0;

  for (const server of servers) {
    counts[server.lifecycleStatus] += 1;
    if (server.resource.consumingScheduledResources) serversConsumingSyncResources += 1;
    if (server.resource.excludedFromActiveSync) serversSkippedFromSync += 1;
  }

  const flags = readDznFeatureFlags(env);

  return {
    counts: {
      ...counts,
      totalLinkedServers: servers.length,
      serversConsumingSyncResources,
      serversSkippedFromSync,
    },
    featureFlags: {
      dznPulseEnabled: flags.dznPulseEnabled,
      discordNotificationsEnabled: flags.discordNotificationsEnabled,
      freeProAdvertisingStatus: "live",
    },
    ownerAccess: {
      allowlistConfigured: String(env.DZN_PLATFORM_OWNER_DISCORD_IDS ?? "").trim().length > 0,
      creatorEventGovernanceConfigured: isPlatformCreatorEventGovernanceConfigured(env),
    },
    knownServers: {
      nuketown: toKnownServerSummary(servers.find((server) => server.knownRole === "nuketown")),
      pandora: toKnownServerSummary(servers.find((server) => server.knownRole === "pandora")),
      warlords: toKnownServerSummary(servers.find((server) => server.knownRole === "warlords")),
    },
    health: {
      publicRoutes,
      admCycleWatch,
      autoUpdateScheduler,
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function getOwnerServers(env: Env, exactServer?: string): Promise<OwnerServerRow[]> {
  const query = env.DB.prepare(
    `SELECT
       linked_servers.id,
       linked_servers.user_id,
       linked_servers.guild_id,
       linked_servers.discord_guild_id,
       linked_servers.nitrado_service_id,
       linked_servers.nitrado_service_name,
       linked_servers.server_name,
       linked_servers.server_type,
       linked_servers.status,
       linked_servers.public_slug,
       linked_servers.listing_visibility,
       linked_servers.verified_server,
       linked_servers.lifecycle_status,
       linked_servers.lifecycle_reason,
       linked_servers.lifecycle_updated_at,
       linked_servers.owner_action_required,
       linked_servers.owner_action_reason,
       linked_servers.stale_since,
       linked_servers.expired_detected_at,
       linked_servers.final_sync_attempted_at,
       linked_servers.final_sync_completed_at,
       linked_servers.final_sync_result,
       linked_servers.final_adm_filename,
       linked_servers.latest_imported_event_at,
       linked_servers.updated_at,
       users.discord_id AS owner_discord_id,
       users.username AS owner_username,
       discord_guilds.guild_id AS stored_discord_guild_id,
       discord_guilds.name AS discord_guild_name,
       server_subscriptions.plan_key AS subscription_plan_key,
       server_subscriptions.status AS subscription_status,
       server_subscriptions.stripe_customer_id IS NOT NULL AS server_customer_reference_present,
       server_subscriptions.stripe_subscription_id IS NOT NULL AS server_subscription_reference_present,
       server_subscriptions.current_period_end AS server_current_period_end,
       server_subscriptions.cancel_at_period_end AS server_cancel_at_period_end,
       owner_billing_accounts.id IS NOT NULL AS owner_billing_account_present,
       owner_billing_accounts.plan_key AS owner_plan_key,
       owner_billing_accounts.plan_status AS owner_plan_status,
       owner_billing_accounts.stripe_customer_id IS NOT NULL AS owner_customer_reference_present,
       owner_billing_accounts.stripe_subscription_id IS NOT NULL AS owner_subscription_reference_present,
       owner_billing_accounts.current_period_end AS owner_current_period_end,
       owner_billing_accounts.cancel_at_period_end AS owner_cancel_at_period_end,
       EXISTS (
         SELECT 1 FROM nitrado_connections
         WHERE nitrado_connections.linked_server_id = linked_servers.id
           AND nitrado_connections.user_id = linked_servers.user_id
       ) AS token_record_present,
       onboarding_checks.token_valid AS onboarding_token_valid,
       onboarding_checks.service_access AS onboarding_service_access,
       onboarding_checks.adm_logs_found AS onboarding_adm_logs_found,
       onboarding_checks.dayz_service_detected AS onboarding_dayz_service_detected,
       onboarding_checks.last_tested_at AS onboarding_last_tested_at,
       setup_notification.created_at AS setup_notification_sent_at,
       setup_notification.read_at AS setup_notification_read_at,
       CASE
         WHEN json_valid(COALESCE(setup_notification.metadata, ''))
           THEN json_extract(setup_notification.metadata, '$.opened_at')
         ELSE NULL
       END AS setup_notification_opened_at,
       CASE
         WHEN json_valid(COALESCE(setup_notification.metadata, ''))
           THEN json_extract(setup_notification.metadata, '$.discord_delivery_status')
         ELSE NULL
       END AS setup_notification_discord_status,
       COALESCE(notification_preferences.discord_enabled, 0) AS owner_discord_notifications_enabled,
       server_sync_state.current_player_count,
       server_sync_state.max_player_count,
       server_sync_state.server_online,
       server_sync_state.server_status,
       server_sync_state.status_data_freshness,
       server_sync_state.last_successful_status_check_at,
       server_sync_state.last_failed_status_check_at,
       server_sync_state.last_status_error,
       server_sync_state.last_seen_adm_filename,
       server_sync_state.last_processed_adm_filename,
       server_sync_state.last_processed_adm_offset,
       server_sync_state.last_successful_adm_pull_at,
       server_sync_state.last_failed_adm_pull_at,
       server_sync_state.last_adm_error,
       server_sync_state.adm_status,
       server_sync_state.next_metadata_check_at,
       server_sync_state.next_player_count_check_at,
       server_sync_state.next_adm_discovery_at,
       server_sync_state.next_adm_processing_at,
       server_sync_state.next_retry_after,
       server_sync_state.last_skip_reason,
       adm_sync_state.latest_adm_file,
       adm_sync_state.last_processed_file,
       adm_sync_state.last_processed_line,
       adm_sync_state.last_processed_offset,
       adm_sync_state.last_sync_status,
       adm_sync_state.last_sync_message,
       adm_sync_state.last_sync_at,
       COALESCE(server_stats.total_kills, 0) AS total_kills,
       COALESCE(server_stats.total_deaths, 0) AS total_deaths,
       COALESCE(server_stats.total_joins, 0) AS total_joins,
       COALESCE(server_stats.total_disconnects, 0) AS total_disconnects,
       COALESCE(server_stats.unique_players, 0) AS unique_players,
       server_stats.last_event_at,
       COALESCE(server_build_stats.build_score, 0) AS build_score,
       server_build_stats.last_build_at,
       server_public_cache.current_player_count AS public_current_player_count,
       server_public_cache.max_player_count AS public_max_player_count,
       server_public_cache.server_status AS public_server_status
     FROM linked_servers
     LEFT JOIN users ON users.id = linked_servers.user_id
     LEFT JOIN discord_guilds ON discord_guilds.id = linked_servers.discord_guild_id
     LEFT JOIN server_subscriptions ON server_subscriptions.guild_id = linked_servers.guild_id
       AND server_subscriptions.owner_discord_id = users.discord_id
     LEFT JOIN owner_billing_accounts ON owner_billing_accounts.discord_user_id = users.discord_id
     LEFT JOIN onboarding_checks ON onboarding_checks.id = (
       SELECT latest_check.id
       FROM onboarding_checks AS latest_check
       WHERE latest_check.linked_server_id = linked_servers.id
         AND latest_check.last_tested_at IS NOT NULL
         AND datetime(latest_check.last_tested_at) >= datetime((
           SELECT MAX(COALESCE(current_connection.updated_at, current_connection.created_at))
           FROM nitrado_connections AS current_connection
           WHERE current_connection.linked_server_id = linked_servers.id
             AND current_connection.user_id = linked_servers.user_id
         ))
       ORDER BY latest_check.last_tested_at DESC, latest_check.id DESC
       LIMIT 1
     )
     LEFT JOIN user_notifications AS setup_notification ON setup_notification.id = (
       SELECT latest_notification.id
       FROM user_notifications AS latest_notification
       WHERE latest_notification.user_id = linked_servers.user_id
         AND latest_notification.server_id = linked_servers.id
         AND (
           latest_notification.action_url = '/setup#review-test'
           OR latest_notification.dedupe_key LIKE '%-setup-recommendation-%'
         )
       ORDER BY datetime(latest_notification.created_at) DESC, latest_notification.id DESC
       LIMIT 1
     )
     LEFT JOIN notification_preferences ON notification_preferences.user_id = linked_servers.user_id
     LEFT JOIN server_sync_state ON server_sync_state.guild_id = linked_servers.guild_id
     LEFT JOIN adm_sync_state ON adm_sync_state.linked_server_id = linked_servers.id
     LEFT JOIN server_stats ON server_stats.linked_server_id = linked_servers.id
     LEFT JOIN server_build_stats ON server_build_stats.linked_server_id = linked_servers.id
     LEFT JOIN server_public_cache ON server_public_cache.guild_id = linked_servers.guild_id
     ${exactServer === undefined ? "" : "WHERE linked_servers.id = ? OR linked_servers.public_slug = ?"}
     ORDER BY
       CASE lower(COALESCE(linked_servers.lifecycle_status, 'active_live'))
         WHEN 'active_live' THEN 0
         WHEN 'active_degraded' THEN 1
         WHEN 'nitrado_upstream_down' THEN 2
         WHEN 'token_needs_resave' THEN 3
         WHEN 'legacy_offline' THEN 8
         WHEN 'archived_hidden' THEN 9
         ELSE 5
       END,
       lower(linked_servers.server_name) ASC ${exactServer === undefined ? "" : "LIMIT 2"}`,
  );
  const result = await (exactServer === undefined ? query : query.bind(exactServer, exactServer)).all<OwnerServerRecord>();

  return (result.results ?? []).map(mapOwnerServerRow);
}

export async function getOwnerServer(env: Env, serverId: string): Promise<OwnerServerRow | null> {
  const candidates = await getOwnerServers(env, serverId);
  return candidates.find((row) => row.id === serverId)
    ?? (candidates.length === 1 && candidates[0].slug === serverId ? candidates[0] : null);
}

export type OwnerPaymentEvidence = {
  status: "invoice_recorded" | "payment_failure_recorded" | "no_receipt" | "unavailable";
  recordedAt: string | null;
};

export async function getOwnerPaymentEvidence(env: Env, server: OwnerServerRow): Promise<OwnerPaymentEvidence> {
  if (!server.billing.accountPresent || !server.billing.subscriptionReferencePresent) {
    return { status: "no_receipt", recordedAt: null };
  }
  try {
    const row = await env.DB.prepare(`SELECT receipt.event_type, receipt.committed_at
      FROM linked_servers AS server
      JOIN users AS owner ON owner.id = server.user_id
      JOIN owner_billing_accounts AS account ON account.discord_user_id = owner.discord_id
      JOIN billing_webhook_receipts AS receipt
        ON receipt.discord_user_id = owner.discord_id
       AND receipt.stripe_customer_id = account.stripe_customer_id
       AND receipt.stripe_subscription_id = account.stripe_subscription_id
      WHERE server.id = ? AND receipt.stripe_mode = 'live' AND receipt.outcome = 'applied'
        AND receipt.event_type IN ('invoice.payment_succeeded', 'invoice.paid', 'invoice.payment_failed')
        AND (? = 'owner' OR EXISTS (
          SELECT 1 FROM server_subscriptions AS subscription
          WHERE subscription.guild_id = server.guild_id AND subscription.owner_discord_id = owner.discord_id
            AND subscription.stripe_subscription_id = account.stripe_subscription_id
            AND subscription.stripe_customer_id = account.stripe_customer_id
        ))
      ORDER BY receipt.committed_at DESC, receipt.event_id DESC LIMIT 1`)
      .bind(server.id, server.billing.source).first<{ event_type: string; committed_at: string }>();
    if (!row) return { status: "no_receipt", recordedAt: null };
    return {
      status: row.event_type === "invoice.payment_failed" ? "payment_failure_recorded" : "invoice_recorded",
      recordedAt: row.committed_at,
    };
  } catch {
    // Support can still see setup and entitlement when the private billing ledger is unavailable.
    return { status: "unavailable", recordedAt: null };
  }
}

export function getOwnerAuditLog(): OwnerAuditLog {
  return {
    items: [],
    message: "No owner actions recorded yet.",
    phase: "phase_1_read_only",
  };
}

export function buildOwnerResourceState(row: {
  lifecycle_status?: unknown;
  status?: unknown;
  listing_visibility?: unknown;
  next_retry_after?: unknown;
  final_sync_attempted_at?: unknown;
  last_skip_reason?: unknown;
}): OwnerServerResourceState {
  const tasks: OwnerResourceTaskState[] = [
    "adm_discovery",
    "adm_processing",
    "metadata",
    "player_count",
    "discord_posting",
    "server_wars",
    "public_live",
  ].map((task) => {
    const result = canRunServerLifecycleTask(row, task as ServerLifecycleTask);
    return { task: task as ServerLifecycleTask, enabled: result.allowed, skipReason: result.skipReason };
  });

  const findTask = (task: ServerLifecycleTask) => tasks.find((entry) => entry.task === task);
  const scheduledTasks = tasks.filter((entry) => ["adm_discovery", "adm_processing", "metadata", "player_count"].includes(entry.task));
  const consumingScheduledResources = scheduledTasks.some((entry) => entry.enabled);
  const excludedFromActiveSync = scheduledTasks.every((entry) => !entry.enabled);
  const skippedReason =
    normalizedText(row.last_skip_reason) ||
    scheduledTasks.find((entry) => entry.skipReason)?.skipReason ||
    tasks.find((entry) => entry.skipReason)?.skipReason ||
    null;

  return {
    admSyncEnabled: Boolean(findTask("adm_discovery")?.enabled || findTask("adm_processing")?.enabled),
    metadataRefreshEnabled: Boolean(findTask("metadata")?.enabled),
    playerCountPollingEnabled: Boolean(findTask("player_count")?.enabled),
    discordPostingEnabled: Boolean(findTask("discord_posting")?.enabled),
    serverWarsEligible: Boolean(findTask("server_wars")?.enabled),
    publicLiveEligible: Boolean(findTask("public_live")?.enabled),
    consumingScheduledResources,
    excludedFromActiveSync,
    skippedReason,
    tasks,
  };
}

function mapOwnerServerRow(row: OwnerServerRecord): OwnerServerRow {
  const lifecycleStatus = normalizeServerLifecycleStatus({
    lifecycle_status: row.lifecycle_status,
    status: row.status,
    listing_visibility: row.listing_visibility,
    next_retry_after: row.next_retry_after,
    final_sync_attempted_at: row.final_sync_attempted_at,
  });
  const display = getServerLifecycleDisplay(lifecycleStatus);
  const lifecycleLabel = getOwnerLifecycleLabel(lifecycleStatus);
  const resource = buildOwnerResourceState({
    lifecycle_status: row.lifecycle_status,
    status: row.status,
    listing_visibility: row.listing_visibility,
    next_retry_after: row.next_retry_after,
    final_sync_attempted_at: row.final_sync_attempted_at,
    last_skip_reason: row.last_skip_reason,
  });

  const latestAdmFile = stringOrNull(row.latest_adm_file) ?? stringOrNull(row.last_seen_adm_filename);
  const latestProcessedFile = stringOrNull(row.last_processed_file) ?? stringOrNull(row.last_processed_adm_filename);
  const latestImportedEventAt =
    stringOrNull(row.latest_imported_event_at) ??
    stringOrNull(row.last_event_at) ??
    stringOrNull(row.last_build_at) ??
    stringOrNull(row.last_sync_at);
  const lastSuccessfulImportAt = stringOrNull(row.latest_imported_event_at) ?? stringOrNull(row.last_successful_adm_pull_at);
  const tokenStatus = inferSafeTokenStatus(row, lifecycleStatus);
  const slug = stringOrNull(row.public_slug);
  const knownRole = inferKnownServerRole(row);
  const billing = buildOwnerBillingState(row);
  const onboarding = {
    verifiedServer: truthy(row.verified_server),
    tokenRecordPresent: truthy(row.token_record_present),
    tokenValid: nullableBoolean(row.onboarding_token_valid),
    serviceAccess: nullableBoolean(row.onboarding_service_access),
    admLogsFound: nullableBoolean(row.onboarding_adm_logs_found),
    dayzServiceDetected: nullableBoolean(row.onboarding_dayz_service_detected),
    lastTestedAt: stringOrNull(row.onboarding_last_tested_at),
  };
  const setupIncomplete = normalizedText(row.status) === "pending" && (
    !onboarding.verifiedServer ||
    onboarding.tokenValid !== true ||
    onboarding.serviceAccess !== true ||
    onboarding.dayzServiceDetected !== true ||
    onboarding.admLogsFound !== true
  );
  const presentedResource = setupIncomplete ? buildSetupIncompleteResourceState(resource) : resource;
  const presentedLifecycleLabel = setupIncomplete ? "Setup incomplete - verification required" : lifecycleLabel;
  const presentedLifecycleMessage = setupIncomplete
    ? "Resume setup and run the Nitrado token, DayZ service, and ADM checks before treating this server as live."
    : display.message;
  const ownerActionRequired = truthy(row.owner_action_required) || setupIncomplete;
  const ownerActionReason = safeStatusText(row.owner_action_reason) ?? (setupIncomplete
    ? "Resume setup and complete verification. Billing is shown separately and does not block Free setup."
    : null);

  return {
    id: String(row.id ?? ""),
    serverName: stringOrNull(row.server_name) ?? "Unnamed server",
    slug,
    owner: {
      userId: stringOrNull(row.user_id),
      username: stringOrNull(row.owner_username),
      discordId: maskDiscordId(row.owner_discord_id),
    },
    guild: {
      guildId: stringOrNull(row.guild_id),
      discordGuildId: stringOrNull(row.stored_discord_guild_id) ?? stringOrNull(row.discord_guild_id),
      name: stringOrNull(row.discord_guild_name),
    },
    nitradoServiceId: stringOrNull(row.nitrado_service_id),
    nitradoServiceName: stringOrNull(row.nitrado_service_name),
    serverType: stringOrNull(row.server_type),
    status: stringOrNull(row.status),
    listingVisibility: stringOrNull(row.listing_visibility),
    lifecycleStatus,
    lifecycleLabel: presentedLifecycleLabel,
    lifecycleMessage: presentedLifecycleMessage,
    lifecycleReason: safeStatusText(row.lifecycle_reason),
    ownerActionRequired,
    ownerActionReason,
    syncResourceStatus: presentedResource.consumingScheduledResources ? (lifecycleStatus === "active_live" ? "active" : "reduced") : "stopped",
    playerCount: {
      current: numberOrNull(row.current_player_count ?? row.public_current_player_count),
      max: numberOrNull(row.max_player_count ?? row.public_max_player_count),
      status: stringOrNull(row.server_status ?? row.public_server_status),
      source: inferPlayerCountSource(row),
      freshness: stringOrNull(row.status_data_freshness),
      lastSuccessfulCheckAt: stringOrNull(row.last_successful_status_check_at),
      lastFailedCheckAt: stringOrNull(row.last_failed_status_check_at),
    },
    adm: {
      latestFile: latestAdmFile,
      latestProcessedFile,
      lastProcessedOffset: numberOrNull(row.last_processed_offset ?? row.last_processed_adm_offset),
      lastProcessedLine: numberOrNull(row.last_processed_line),
      latestImportedEventAt,
      lastSuccessfulImportAt,
      lastAttemptedReadAt: stringOrNull(row.last_sync_at) ?? stringOrNull(row.last_failed_adm_pull_at),
      status: stringOrNull(row.last_sync_status ?? row.adm_status),
    },
    tokenStatus,
    publicProfileUrl: slug ? `/servers/profile?slug=${encodeURIComponent(slug)}` : null,
    dashboardUrl: `/dashboard?server=${encodeURIComponent(String(row.id ?? ""))}`,
    plan: {
      key: stringOrNull(row.subscription_plan_key),
      status: stringOrNull(row.subscription_status),
    },
    billing,
    onboarding,
    setupNotification: buildSetupNotificationState(row),
    supportBlockers: buildOwnerSupportBlockers({
      lifecycleStatus,
      status: stringOrNull(row.status),
      billing,
      onboarding,
      lastSuccessfulStatusCheckAt: stringOrNull(row.last_successful_status_check_at),
      currentPlayerCount: numberOrNull(row.current_player_count ?? row.public_current_player_count),
      lastSuccessfulImportAt,
      latestProcessedFile,
    }),
    stats: {
      totalKills: numberOrZero(row.total_kills),
      totalDeaths: numberOrZero(row.total_deaths),
      totalJoins: numberOrZero(row.total_joins),
      totalDisconnects: numberOrZero(row.total_disconnects),
      uniquePlayers: numberOrZero(row.unique_players),
      buildScore: numberOrZero(row.build_score),
      lastEventAt: stringOrNull(row.last_event_at),
      lastBuildAt: stringOrNull(row.last_build_at),
    },
    resource: presentedResource,
    nextRetryAfter: stringOrNull(row.next_retry_after),
    nextMetadataCheckAt: stringOrNull(row.next_metadata_check_at),
    nextPlayerCountCheckAt: stringOrNull(row.next_player_count_check_at),
    nextAdmDiscoveryAt: stringOrNull(row.next_adm_discovery_at),
    nextAdmProcessingAt: stringOrNull(row.next_adm_processing_at),
    lastSkipReason: stringOrNull(row.last_skip_reason),
    badges: setupIncomplete ? ["Setup incomplete"] : buildLifecycleBadges(lifecycleStatus),
    knownRole,
  };
}

function buildSetupIncompleteResourceState(resource: OwnerServerResourceState): OwnerServerResourceState {
  return {
    admSyncEnabled: false,
    metadataRefreshEnabled: false,
    playerCountPollingEnabled: false,
    discordPostingEnabled: false,
    serverWarsEligible: false,
    publicLiveEligible: false,
    consumingScheduledResources: false,
    excludedFromActiveSync: true,
    skippedReason: "skipped_setup_incomplete",
    tasks: resource.tasks.map((entry) => ({ ...entry, enabled: false, skipReason: "skipped_setup_incomplete" })),
  };
}

export const mapOwnerServerRowForTest = mapOwnerServerRow;

function buildSetupNotificationState(row: OwnerServerRecord): OwnerServerRow["setupNotification"] {
  const sentAt = stringOrNull(row.setup_notification_sent_at);
  const readAt = stringOrNull(row.setup_notification_read_at);
  const openedAt = stringOrNull(row.setup_notification_opened_at);
  const discordNotificationsEnabled = truthy(row.owner_discord_notifications_enabled);
  const storedDiscordStatus = normalizedText(row.setup_notification_discord_status);
  const discordStatus = storedDiscordStatus === "delivered"
    ? "delivered"
    : storedDiscordStatus === "failed"
      ? "failed"
      : storedDiscordStatus === "not_sent"
        ? "not_sent"
      : !discordNotificationsEnabled
        ? "disabled_by_owner"
        : storedDiscordStatus
          ? "unknown"
          : "not_sent";
  return {
    websiteStatus: openedAt ? "opened" : readAt ? "read" : sentAt ? "sent_unread" : "not_sent",
    sentAt,
    readAt,
    openedAt,
    discordStatus,
    discordNotificationsEnabled,
  };
}

function buildOwnerBillingState(row: OwnerServerRecord): OwnerServerRow["billing"] {
  const serverPlan = stringOrNull(row.subscription_plan_key);
  const serverStatus = stringOrNull(row.subscription_status);
  const ownerPlan = stringOrNull(row.owner_plan_key);
  const ownerStatus = stringOrNull(row.owner_plan_status);
  const serverRecordPresent = Boolean(serverPlan || serverStatus || truthy(row.server_customer_reference_present) || truthy(row.server_subscription_reference_present));
  const ownerRecordPresent = truthy(row.owner_billing_account_present);
  const serverPaid = isPaidBillingState(serverPlan, serverStatus);
  const ownerPaid = isPaidBillingState(ownerPlan, ownerStatus);
  const source = serverPaid ? "server" : ownerPaid ? "owner" : serverRecordPresent ? "server" : ownerRecordPresent ? "owner" : "none";
  const planKey = source === "server" ? serverPlan : source === "owner" ? ownerPlan : null;
  const status = source === "server" ? serverStatus : source === "owner" ? ownerStatus : null;
  const paid = source === "server" ? serverPaid : source === "owner" ? ownerPaid : false;

  return {
    paid,
    accountPresent: source !== "none",
    planKey,
    status,
    source,
    customerReferencePresent: truthy(source === "server" ? row.server_customer_reference_present : row.owner_customer_reference_present),
    subscriptionReferencePresent: truthy(source === "server" ? row.server_subscription_reference_present : row.owner_subscription_reference_present),
    currentPeriodEnd: stringOrNull(source === "server" ? row.server_current_period_end : row.owner_current_period_end),
    cancelAtPeriodEnd: truthy(source === "server" ? row.server_cancel_at_period_end : row.owner_cancel_at_period_end),
  };
}

function isPaidBillingState(planKey: unknown, status: unknown) {
  const plan = normalizedText(planKey);
  return Boolean(plan && plan !== "free" && ["active", "trialing"].includes(normalizedText(status)));
}

export function buildOwnerSupportBlockers(input: {
  lifecycleStatus: ServerLifecycleStatus;
  status: string | null;
  billing: OwnerServerRow["billing"];
  onboarding: OwnerServerRow["onboarding"];
  lastSuccessfulStatusCheckAt: string | null;
  currentPlayerCount: number | null;
  lastSuccessfulImportAt: string | null;
  latestProcessedFile: string | null;
}): OwnerSupportBlocker[] {
  if (["archived_hidden", "legacy_offline", "final_sync_complete"].includes(input.lifecycleStatus)) return [];
  const blockers: OwnerSupportBlocker[] = [];
  const tokenNeedsResave = input.lifecycleStatus === "token_needs_resave";
  if (normalizedText(input.status) === "pending" || !input.onboarding.verifiedServer) {
    blockers.push({
      key: "verification",
      severity: "blocking",
      title: "Server setup is not verified",
      recommendation: "Ask the server owner to open Server Setup in their own account and complete verification for this exact server.",
    });
  }
  if (tokenNeedsResave || !input.onboarding.tokenRecordPresent || input.onboarding.lastTestedAt === null || input.onboarding.tokenValid !== true || input.onboarding.serviceAccess !== true || input.onboarding.dayzServiceDetected !== true) {
    blockers.push({
      key: "service_check",
      severity: "blocking",
      title: tokenNeedsResave ? "Nitrado token needs to be re-saved" : "Nitrado service checks are incomplete",
      recommendation: tokenNeedsResave
        ? "Ask the server owner to re-save their Nitrado token in Server Setup, then rerun the connection checks for this exact server."
        : "Ask the server owner to confirm the correct Nitrado service and run the connection checks in their own account. They should re-save the token only if the check asks for it.",
    });
  }
  if (!input.lastSuccessfulStatusCheckAt || input.currentPlayerCount === null) {
    blockers.push({
      key: "status_sync",
      severity: "attention",
      title: "Live status and player count are unproven",
      recommendation: "Complete verification first. DZN must then record a successful live status check before the dashboard can show a current player count.",
    });
  }
  if (input.onboarding.admLogsFound !== true && !input.lastSuccessfulImportAt && !input.latestProcessedFile) {
    blockers.push({
      key: "adm_sync",
      severity: "attention",
      title: "ADM import has not been proven",
      recommendation: "After verification, check the server's separate automation access status. If scheduled ADM automation is active, wait for a genuine import; otherwise show the owner that automation is inactive and leave any upgrade choice to them. Do not change the existing restart schedule.",
    });
  }
  return blockers;
}

function createLifecycleCounts() {
  return Object.fromEntries(SERVER_LIFECYCLE_STATUSES.map((status) => [status, 0])) as Record<ServerLifecycleStatus, number>;
}

function buildLifecycleBadges(status: ServerLifecycleStatus) {
  const badges: string[] = [];
  if (status === "active_live") badges.push("Active");
  if (status === "active_degraded") badges.push("Degraded");
  if (status === "token_needs_resave") badges.push("Token Needs Re-save");
  if (status === "legacy_offline") badges.push("Legacy / Offline");
  if (status === "archived_hidden") badges.push("Archived / Hidden");
  if (status === "nitrado_upstream_down") badges.push("Nitrado Down");
  if (status === "final_sync_complete") badges.push("Final Sync Complete");
  if (status === "final_sync_pending") badges.push("Final Sync Pending");
  return badges;
}

function inferKnownServerRole(row: OwnerServerRecord): OwnerServerRow["knownRole"] {
  const serviceId = stringOrNull(row.nitrado_service_id);
  const haystack = `${row.server_name ?? ""} ${row.nitrado_service_name ?? ""} ${row.public_slug ?? ""}`.toLowerCase();
  if (serviceId === KNOWN_SERVERS.nuketownServiceId || haystack.includes("nuketown")) return "nuketown";
  if (serviceId === KNOWN_SERVERS.warlordsServiceId || haystack.includes("warlords")) return "warlords";
  if (haystack.includes("pandora")) return "pandora";
  return null;
}

function inferSafeTokenStatus(row: OwnerServerRecord, lifecycleStatus: ServerLifecycleStatus): OwnerServerRow["tokenStatus"] {
  if (lifecycleStatus === "token_needs_resave") return "needs_resave";
  const text = [
    row.lifecycle_reason,
    row.owner_action_reason,
    row.last_status_error,
    row.last_adm_error,
    row.last_sync_message,
  ].map((entry) => String(entry ?? "").toLowerCase()).join(" ");
  if (/decrypt|aes-gcm|ciphertext|authentication failed/.test(text)) return "decrypt_failed";
  if (row.nitrado_service_id && (row.last_successful_status_check_at || row.last_successful_adm_pull_at || row.latest_adm_file)) {
    return "readable";
  }
  return "unknown";
}

function inferPlayerCountSource(row: OwnerServerRecord) {
  const freshness = normalizedText(row.status_data_freshness);
  if (freshness.includes("nitrado")) return "nitrado";
  if (freshness.includes("query")) return "query_port";
  if (freshness.includes("adm")) return "adm_playerlist";
  if (row.current_player_count !== null && row.current_player_count !== undefined) return "stored";
  if (row.public_current_player_count !== null && row.public_current_player_count !== undefined) return "public_cache";
  return null;
}

function toKnownServerSummary(server?: OwnerServerRow): KnownServerSummary | null {
  if (!server) return null;
  return {
    id: server.id,
    name: server.serverName,
    status: server.status,
    lifecycleStatus: server.lifecycleStatus,
    lifecycleLabel: server.lifecycleLabel,
    publicVisibility: server.listingVisibility,
    latestAdmFile: server.adm.latestFile,
    latestImportedEventAt: server.adm.latestImportedEventAt,
    playerCount: `${server.playerCount.current ?? "unknown"} / ${server.playerCount.max ?? "unknown"}`,
  };
}

async function getLatestStoredJobHealth(env: Env, jobTypes: string[]): Promise<StoredJobHealth | null> {
  try {
    const placeholders = jobTypes.map(() => "?").join(", ");
    const result = await env.DB.prepare(
      `SELECT source, job_type, status, created_at, started_at, finished_at, processed_count, skipped_count, failed_count, error_message
       FROM automation_cron_runs
       WHERE lower(COALESCE(job_type, endpoint, source, '')) IN (${placeholders})
          OR lower(COALESCE(endpoint, source, '')) IN (${placeholders})
       ORDER BY created_at DESC
       LIMIT 1`,
    ).bind(...jobTypes.map((entry) => entry.toLowerCase()), ...jobTypes.map((entry) => entry.toLowerCase())).first<Record<string, unknown>>();
    if (!result) return null;
    return {
      source: stringOrNull(result.source),
      jobType: stringOrNull(result.job_type),
      status: stringOrNull(result.status),
      createdAt: stringOrNull(result.created_at),
      startedAt: stringOrNull(result.started_at),
      finishedAt: stringOrNull(result.finished_at),
      processedCount: numberOrNull(result.processed_count),
      skippedCount: numberOrNull(result.skipped_count),
      failedCount: numberOrNull(result.failed_count),
      error: safeStatusText(result.error_message),
    };
  } catch {
    return null;
  }
}

function truthy(value: unknown) {
  if (typeof value === "number") return value !== 0;
  const normalized = normalizedText(value);
  return ["1", "true", "yes", "on"].includes(normalized);
}

function nullableBoolean(value: unknown): boolean | null {
  if (value === null || value === undefined || value === "") return null;
  return truthy(value);
}

function stringOrNull(value: unknown) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function numberOrZero(value: unknown) {
  return numberOrNull(value) ?? 0;
}

function normalizedText(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function safeStatusText(value: unknown) {
  const text = stringOrNull(value);
  if (!text) return null;
  return text
    .replace(/[A-Za-z0-9+/=]{32,}/g, "[redacted]")
    .replace(/(token|secret|key)=\S+/gi, "$1=[redacted]")
    .slice(0, 240);
}

function maskDiscordId(value: unknown) {
  const text = stringOrNull(value);
  if (!text) return null;
  if (text.length <= 8) return "[redacted]";
  return `${text.slice(0, 4)}...${text.slice(-4)}`;
}
