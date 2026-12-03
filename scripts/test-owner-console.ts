import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  authorizePlatformOwnerUser,
  isPlatformOwnerDiscordId,
  parsePlatformOwnerDiscordIds,
} from "../functions/_lib/platform-owner";
import {
  buildOwnerResourceState,
  getOwnerLifecycleLabel,
  mapOwnerServerRowForTest,
} from "../functions/_lib/owner-console";
import {
  buildOwnerDiscordPreviewEmbed,
  sanitizeOwnerDiscordChannelMappingInput,
} from "../functions/_lib/owner-discord-control";
import { hmacSha256 } from "../functions/_lib/crypto";
import {
  ensureEventHostSchema,
  listAuthorizedEventCreationHosts,
  resetEventHostSchemaReadinessForTests,
  resolveAuthorizedEventCreationHost,
} from "../functions/_lib/event-hosts";
import { getOwnerEventControlPayload } from "../functions/_lib/owner-events";
import { onRequest as onPublicEventsListRequest } from "../functions/api/events";
import { onRequest as onPublicEventDetailRequest } from "../functions/api/events/[slug]";
import { onRequestGet as onOwnerEventsApiGet, onRequestPost as onOwnerEventsApiPost } from "../functions/api/owner/events";
import { onRequestGet as onOwnerDraftEventGet } from "../functions/api/owner/events/[slug]";
import { createOwnerServerDetailHandler } from "../functions/api/owner/servers/[serverId]";
import { onRequestGet as onOwnerEventReviewPageGet } from "../functions/owner/events/review";
import type { Env, PagesContext, SessionUser } from "../functions/_lib/types";

const ownerEnv = { DZN_PLATFORM_OWNER_DISCORD_IDS: "111111111111111111, 222222222222222222 , not-an-id" };

assert.deepEqual(parsePlatformOwnerDiscordIds(ownerEnv.DZN_PLATFORM_OWNER_DISCORD_IDS), [
  "111111111111111111",
  "222222222222222222",
]);
assert.equal(isPlatformOwnerDiscordId(ownerEnv, "111111111111111111"), true);
assert.equal(isPlatformOwnerDiscordId(ownerEnv, "222222222222222222"), true);
assert.equal(isPlatformOwnerDiscordId(ownerEnv, "333333333333333333"), false);

assert.deepEqual(authorizePlatformOwnerUser(ownerEnv, null), {
  ok: false,
  status: 401,
  reason: "unauthorized",
});
assert.deepEqual(authorizePlatformOwnerUser(ownerEnv, { discord_id: "333333333333333333" }), {
  ok: false,
  status: 403,
  reason: "forbidden",
});
assert.equal(authorizePlatformOwnerUser(ownerEnv, { discord_id: "111111111111111111" }).ok, true);

const supportAuditCalls: Array<{ actor: string | null; serverId: string; requestId: string | null }> = [];
const supportServer = mapOwnerServerRowForTest({
  id: "synthetic-support-server",
  server_name: "Synthetic Support Server",
  lifecycle_status: "active_live",
  status: "live",
});
const supportHandler = createOwnerServerDetailHandler({
  authorize: async (_env, request) => {
    const mode = request.headers.get("x-test-auth");
    if (mode === "owner") return {
      ok: true as const,
      user: { id: "synthetic-owner", discord_id: "111111111111111111", username: "Synthetic Owner", avatar: null },
    };
    return {
      ok: false as const,
      response: new Response(JSON.stringify({ ok: false }), { status: mode === "forbidden" ? 403 : 401 }),
    };
  },
  loadServer: async (_env, serverId) => serverId === supportServer.id ? supportServer : null,
  auditAccess: async (_env, user, serverId, requestId) => {
    supportAuditCalls.push({ actor: user.discord_id ?? null, serverId, requestId });
  },
});
async function invokeSupportRoute(serverId: string, auth?: string) {
  return supportHandler({
    request: new Request(`https://dzn.test/api/owner/servers/${serverId}`, { headers: auth ? { "x-test-auth": auth, "cf-ray": "synthetic-ray" } : {} }),
    env: {} as Env,
    params: { serverId },
    data: {},
    waitUntil() {},
    next: async () => new Response(null, { status: 404 }),
  });
}
async function assertOwnerSupportRouteAudit() {
  assert.equal((await invokeSupportRoute(supportServer.id)).status, 401);
  assert.equal((await invokeSupportRoute(supportServer.id, "forbidden")).status, 403);
  assert.equal((await invokeSupportRoute("missing-support-server", "owner")).status, 404);
  assert.equal(supportAuditCalls.length, 0, "Rejected and missing-server reads must not create support-access audit entries.");
  const supportResponse = await invokeSupportRoute(supportServer.id, "owner");
  assert.equal(supportResponse.status, 200);
  assert.deepEqual(supportAuditCalls, [{ actor: "111111111111111111", serverId: supportServer.id, requestId: "synthetic-ray" }]);
}

const discordPreview = buildOwnerDiscordPreviewEmbed(
  { DZN_DISCORD_NOTIFICATIONS_ENABLED: "false" },
  { type: "new_server", title: "Custom owner preview", description: "Preview text only", colorHex: "#22d3ee" },
);
assert.equal(discordPreview.type, "new_server");
assert.equal(discordPreview.title, "Custom owner preview");
assert.equal(discordPreview.previewOnly, true);
assert.equal(discordPreview.sent, false);
assert.equal(discordPreview.footer, "Preview only - not sent");
assert.doesNotMatch(JSON.stringify(discordPreview), /\btoken\b|\bsecret\b|\bwebhook\b|\bTOKEN_ENCRYPTION_KEY\b/i);

const fallbackDiscordPreview = buildOwnerDiscordPreviewEmbed({}, { type: "unknown" });
assert.equal(fallbackDiscordPreview.type, "weekly_recap");
assert.equal(fallbackDiscordPreview.sent, false);

assert.deepEqual(sanitizeOwnerDiscordChannelMappingInput({
  slot: "announcements",
  guildId: "123456789012345678",
  channelId: "234567890123456789",
}), {
  slot: "announcements",
  guildId: "123456789012345678",
  channelId: "234567890123456789",
});
assert.deepEqual(sanitizeOwnerDiscordChannelMappingInput({
  slot: "bad-slot",
  guildId: "not-a-guild",
  channelId: "bad-channel",
}), {
  slot: null,
  guildId: null,
  channelId: null,
});

const activeResources = buildOwnerResourceState({ lifecycle_status: "active_live", status: "live", listing_visibility: "public" });
assert.equal(activeResources.admSyncEnabled, true);
assert.equal(activeResources.metadataRefreshEnabled, true);
assert.equal(activeResources.playerCountPollingEnabled, true);
assert.equal(activeResources.discordPostingEnabled, true);
assert.equal(activeResources.serverWarsEligible, true);
assert.equal(activeResources.consumingScheduledResources, true);

const archivedResources = buildOwnerResourceState({ lifecycle_status: "archived_hidden", status: "archived", listing_visibility: "hidden" });
assert.equal(archivedResources.admSyncEnabled, false);
assert.equal(archivedResources.metadataRefreshEnabled, false);
assert.equal(archivedResources.playerCountPollingEnabled, false);
assert.equal(archivedResources.discordPostingEnabled, false);
assert.equal(archivedResources.serverWarsEligible, false);
assert.equal(archivedResources.excludedFromActiveSync, true);
assert.equal(archivedResources.skippedReason, "skipped_archived");

const legacyResources = buildOwnerResourceState({ lifecycle_status: "legacy_offline", status: "inactive", listing_visibility: "public" });
assert.equal(legacyResources.consumingScheduledResources, false);
assert.equal(legacyResources.excludedFromActiveSync, true);
assert.equal(legacyResources.skippedReason, "skipped_legacy");

const tokenResources = buildOwnerResourceState({ lifecycle_status: "token_needs_resave", status: "live", listing_visibility: "public" });
assert.equal(tokenResources.admSyncEnabled, false);
assert.equal(tokenResources.metadataRefreshEnabled, false);
assert.equal(tokenResources.playerCountPollingEnabled, false);
assert.equal(tokenResources.skippedReason, "skipped_token_needs_resave");

assert.equal(getOwnerLifecycleLabel("active_live"), "Live sync active");
assert.equal(getOwnerLifecycleLabel("legacy_offline"), "Legacy offline - historical stats preserved");
assert.equal(getOwnerLifecycleLabel("archived_hidden"), "Archived / hidden - active sync disabled");

const nuketown = mapOwnerServerRowForTest({
  id: "server-nuketown",
  server_name: "NukeTown DEATHMATCH",
  public_slug: "nuketown",
  nitrado_service_id: "18765761",
  lifecycle_status: "active_live",
  status: "live",
  listing_visibility: "public",
  current_player_count: 1,
  max_player_count: 10,
  latest_adm_file: "DayZServer_PS4_x64_2026-07-01_18-02-29.ADM",
});
assert.equal(nuketown.knownRole, "nuketown");
assert.equal(nuketown.lifecycleStatus, "active_live");
assert.equal(nuketown.resource.consumingScheduledResources, true);

const maskedOwner = mapOwnerServerRowForTest({
  id: "server-owner-mask",
  server_name: "Owner Mask Test",
  owner_discord_id: "111111111111111111",
  lifecycle_status: "active_live",
  status: "live",
});
assert.equal(maskedOwner.owner.discordId, "1111...1111");
assert.notEqual(maskedOwner.owner.discordId, "111111111111111111");

const fedFeralDiagnosis = mapOwnerServerRowForTest({
  id: "server-fed-feral",
  server_name: "FED & FERAL [PVE]",
  public_slug: "fed-feral-pve",
  status: "pending",
  listing_visibility: "public",
  lifecycle_status: "active_live",
  verified_server: 0,
  subscription_plan_key: "free",
  subscription_status: "inactive",
  owner_billing_account_present: 0,
  token_record_present: 1,
  onboarding_last_tested_at: null,
  current_player_count: null,
  last_successful_status_check_at: null,
  last_sync_at: null,
  latest_adm_file: null,
});
assert.equal(fedFeralDiagnosis.billing.paid, false);
assert.equal(fedFeralDiagnosis.billing.accountPresent, true, "A server subscription row is still a billing record even when inactive.");
assert.deepEqual(fedFeralDiagnosis.supportBlockers.map((blocker) => blocker.key), ["verification", "service_check", "status_sync", "adm_sync"]);
assert.equal(fedFeralDiagnosis.supportBlockers.some((blocker) => blocker.key === "billing"), false, "Billing is reported separately and must not block valid Free setup.");
assert.match(fedFeralDiagnosis.supportBlockers.find((blocker) => blocker.key === "adm_sync")?.recommendation ?? "", /separate automation access status/);
assert.match(fedFeralDiagnosis.supportBlockers.find((blocker) => blocker.key === "adm_sync")?.recommendation ?? "", /upgrade choice to them/);
assert.equal(fedFeralDiagnosis.onboarding.tokenRecordPresent, true);
assert.equal(fedFeralDiagnosis.lifecycleLabel, "Setup incomplete - verification required");
assert.match(fedFeralDiagnosis.lifecycleMessage, /before treating this server as live/);
assert.equal(fedFeralDiagnosis.ownerActionRequired, true);
assert.match(fedFeralDiagnosis.ownerActionReason ?? "", /Billing is shown separately/);
assert.equal(fedFeralDiagnosis.syncResourceStatus, "stopped");
assert.equal(fedFeralDiagnosis.resource.consumingScheduledResources, false);
assert.equal(fedFeralDiagnosis.resource.skippedReason, "skipped_setup_incomplete");
assert.deepEqual(fedFeralDiagnosis.badges, ["Setup incomplete"]);

const sentUnreadRecommendation = mapOwnerServerRowForTest({
  id: "server-notified",
  server_name: "Notified server",
  setup_notification_sent_at: "2026-09-25T01:07:04.000Z",
  setup_notification_read_at: null,
  owner_discord_notifications_enabled: 0,
});
assert.equal(sentUnreadRecommendation.setupNotification.websiteStatus, "sent_unread");
assert.equal(sentUnreadRecommendation.setupNotification.discordStatus, "disabled_by_owner");
const openedRecommendation = mapOwnerServerRowForTest({
  id: "server-opened-notice",
  server_name: "Opened notice server",
  setup_notification_sent_at: "2026-09-25T01:07:04.000Z",
  setup_notification_read_at: "2026-09-25T02:00:00.000Z",
  setup_notification_opened_at: "2026-09-25T02:00:00.000Z",
  owner_discord_notifications_enabled: 1,
  setup_notification_discord_status: "delivered",
});
assert.equal(openedRecommendation.setupNotification.websiteStatus, "opened");
assert.equal(openedRecommendation.setupNotification.discordStatus, "delivered");
const readWithoutOpening = mapOwnerServerRowForTest({
  id: "server-read-notice",
  server_name: "Read notice server",
  setup_notification_sent_at: "2026-09-25T01:07:04.000Z",
  setup_notification_read_at: "2026-09-25T02:00:00.000Z",
});
assert.equal(readWithoutOpening.setupNotification.websiteStatus, "read");

const paidHealthyServer = mapOwnerServerRowForTest({
  id: "server-paid",
  server_name: "Paid healthy server",
  status: "live",
  lifecycle_status: "active_live",
  verified_server: 1,
  subscription_plan_key: "pro",
  subscription_status: "active",
  server_customer_reference_present: 1,
  server_subscription_reference_present: 1,
  token_record_present: 1,
  onboarding_token_valid: 1,
  onboarding_service_access: 1,
  onboarding_adm_logs_found: 1,
  onboarding_dayz_service_detected: 1,
  onboarding_last_tested_at: "2026-09-25T10:00:00.000Z",
  last_successful_status_check_at: "2026-09-25T10:01:00.000Z",
  current_player_count: 4,
  last_sync_at: "2026-09-25T10:02:00.000Z",
  latest_adm_file: "server.ADM",
  last_processed_file: "server.ADM",
});
assert.equal(paidHealthyServer.billing.paid, true);
assert.equal(paidHealthyServer.billing.customerReferencePresent, true);
assert.equal(paidHealthyServer.billing.subscriptionReferencePresent, true);
assert.deepEqual(paidHealthyServer.supportBlockers, []);

const tokenNeedsResaveDespiteHistoricalSuccess = mapOwnerServerRowForTest({
  id: "server-token-resave",
  server_name: "Token re-save server",
  status: "live",
  lifecycle_status: "token_needs_resave",
  verified_server: 1,
  subscription_plan_key: "pro",
  subscription_status: "active",
  token_record_present: 1,
  onboarding_token_valid: 1,
  onboarding_service_access: 1,
  onboarding_adm_logs_found: 1,
  onboarding_dayz_service_detected: 1,
  onboarding_last_tested_at: "2026-09-25T10:00:00.000Z",
  last_successful_status_check_at: "2026-09-25T10:01:00.000Z",
  current_player_count: 4,
  last_sync_at: "2026-09-25T10:02:00.000Z",
  latest_adm_file: "server.ADM",
  last_processed_file: "server.ADM",
});
assert.deepEqual(tokenNeedsResaveDespiteHistoricalSuccess.supportBlockers.map((blocker) => blocker.key), ["service_check"]);
assert.equal(tokenNeedsResaveDespiteHistoricalSuccess.supportBlockers[0]?.title, "Nitrado token needs to be re-saved");

const paidOwnerFallback = mapOwnerServerRowForTest({
  id: "server-owner-paid",
  server_name: "Owner-paid server",
  status: "live",
  lifecycle_status: "active_live",
  verified_server: 1,
  subscription_plan_key: "free",
  subscription_status: "inactive",
  owner_billing_account_present: 1,
  owner_plan_key: "pro",
  owner_plan_status: "trialing",
  owner_customer_reference_present: 1,
  owner_subscription_reference_present: 1,
  token_record_present: 1,
  onboarding_token_valid: 1,
  onboarding_service_access: 1,
  onboarding_adm_logs_found: 1,
  onboarding_dayz_service_detected: 1,
  onboarding_last_tested_at: "2026-09-25T10:00:00.000Z",
  last_successful_status_check_at: "2026-09-25T10:01:00.000Z",
  current_player_count: 4,
  last_sync_at: "2026-09-25T10:02:00.000Z",
  latest_adm_file: "server.ADM",
  last_processed_file: "server.ADM",
});
assert.equal(paidOwnerFallback.billing.paid, true);
assert.equal(paidOwnerFallback.billing.source, "owner");

const admEvidenceOverridesOldCheck = mapOwnerServerRowForTest({
  id: "server-adm-evidence",
  server_name: "ADM evidence server",
  status: "live",
  lifecycle_status: "active_live",
  verified_server: 1,
  subscription_plan_key: "pro",
  subscription_status: "active",
  token_record_present: 1,
  onboarding_token_valid: 1,
  onboarding_service_access: 1,
  onboarding_adm_logs_found: null,
  onboarding_dayz_service_detected: 1,
  onboarding_last_tested_at: "2026-09-24T10:00:00.000Z",
  last_successful_status_check_at: "2026-09-25T10:01:00.000Z",
  current_player_count: 0,
  last_sync_at: "2026-09-25T10:02:00.000Z",
  last_processed_file: "server.ADM",
});
assert.equal(admEvidenceOverridesOldCheck.supportBlockers.some((blocker) => blocker.key === "adm_sync"), false, "Stored ADM import evidence must override an older incomplete onboarding check.");

const failedAdmAttemptIsNotProof = mapOwnerServerRowForTest({
  id: "server-adm-failed",
  server_name: "Failed ADM server",
  status: "live",
  lifecycle_status: "active_live",
  verified_server: 1,
  subscription_plan_key: "pro",
  subscription_status: "active",
  token_record_present: 1,
  onboarding_token_valid: 1,
  onboarding_service_access: 1,
  onboarding_adm_logs_found: null,
  onboarding_dayz_service_detected: 1,
  onboarding_last_tested_at: "2026-09-25T10:00:00.000Z",
  last_successful_status_check_at: "2026-09-25T10:01:00.000Z",
  current_player_count: 0,
  last_sync_status: "adm_file_unreadable",
  last_sync_at: "2026-09-25T10:02:00.000Z",
  latest_adm_file: null,
  last_processed_file: null,
  last_successful_adm_pull_at: null,
});
assert.equal(failedAdmAttemptIsNotProof.adm.lastSuccessfulImportAt, null);
assert.equal(failedAdmAttemptIsNotProof.supportBlockers.some((blocker) => blocker.key === "adm_sync"), true, "A failed ADM attempt timestamp must not clear the import-proof blocker.");

const warlords = mapOwnerServerRowForTest({
  id: "server-warlords",
  server_name: "Warlords PvP",
  nitrado_service_id: "900002",
  lifecycle_status: "archived_hidden",
  status: "archived",
  listing_visibility: "hidden",
});
assert.equal(warlords.knownRole, "warlords");
assert.equal(warlords.lifecycleStatus, "archived_hidden");
assert.equal(warlords.resource.excludedFromActiveSync, true);
assert.deepEqual(warlords.supportBlockers, [], "Archived servers must not be presented as active setup failures.");

const pandora = mapOwnerServerRowForTest({
  id: "server-pandora",
  server_name: "PANDORA",
  public_slug: "pandora",
  lifecycle_status: "legacy_offline",
  status: "inactive",
  listing_visibility: "public",
  total_kills: 42,
  build_score: 12,
});
assert.equal(pandora.knownRole, "pandora");
assert.equal(pandora.lifecycleStatus, "legacy_offline");
assert.equal(pandora.stats.totalKills, 42);
assert.equal(pandora.stats.buildScore, 12);
assert.equal(pandora.resource.consumingScheduledResources, false);

const ownerPageFunction = readFileSync("functions/owner.ts", "utf8");
assert.match(ownerPageFunction, /requirePlatformOwner/);
assert.match(ownerPageFunction, /mode:\s*"page"/);
assert.match(ownerPageFunction, /methodNotAllowed/);

for (const file of [
  "functions/api/owner/overview.ts",
  "functions/api/owner/servers.ts",
  "functions/api/owner/servers/[serverId].ts",
  "functions/api/owner/audit-log.ts",
  "functions/api/owner/events.ts",
]) {
  const source = readFileSync(file, "utf8");
  assert.match(source, /requirePlatformOwner/, `${file} must require platform-owner auth`);
  assert.match(source, /onRequestGet/, `${file} must expose a read-only GET`);
}

const ownerEventsSource = readFileSync("functions/api/owner/events.ts", "utf8");
assert.match(ownerEventsSource, /onRequestPost/);
assert.match(ownerEventsSource, /requirePlatformCreatorEventAdmin/);
assert.match(ownerEventsSource, /privateNoStoreHeaders/, "Owner Event Control API must be private/no-store.");
const ownerEventsPost = ownerEventsSource.slice(ownerEventsSource.indexOf("export const onRequestPost"));
assert.equal(ownerEventsPost.indexOf("requirePlatformCreatorEventAdmin") < ownerEventsPost.indexOf("readJson"), true, "Owner event create must authorize before request body parsing.");
assert.doesNotMatch(ownerEventsSource, /DISCORD_BOT_TOKEN|TOKEN_ENCRYPTION_KEY|SESSION_SECRET|encrypted_token|webhook/i);

const ownerEventsHelperSource = readFileSync("functions/_lib/owner-events.ts", "utf8");
assert.match(ownerEventsHelperSource, /listAuthorizedEventCreationHosts/, "Owner Event Control must use the shared event-host inventory helper.");
assert.match(ownerEventsHelperSource, /hostInventoryAvailable/, "Owner Event Control must expose host inventory availability.");
assert.match(ownerEventsHelperSource, /event_host_inventory_unavailable/, "Host inventory query failures must be explicit.");
assert.doesNotMatch(ownerEventsHelperSource, /getLinkedServersForUserSummary/, "Owner Event Control must not depend on the generic dashboard server summary query.");

for (const file of [
  "functions/owner/events.ts",
  "functions/owner/events/create.ts",
]) {
  const source = readFileSync(file, "utf8");
  assert.match(source, /requirePlatformOwner/, `${file} must require platform-owner page auth.`);
  assert.match(source, /mode:\s*"page"/, `${file} must use page-mode redirects.`);
  assert.match(source, /methodNotAllowed/, `${file} must reject write methods.`);
}

const ownerAuditRouteSource = readFileSync("functions/api/owner/audit-log.ts", "utf8");
const ownerAuditHandlerBody = ownerAuditRouteSource.slice(ownerAuditRouteSource.indexOf("export const onRequestGet"));
assert.ok(
  ownerAuditHandlerBody.indexOf("requirePlatformOwner") < ownerAuditHandlerBody.indexOf("getOwnerAuditLog"),
  "Owner audit-log route must authenticate before touching audit-log data.",
);

for (const file of [
  "functions/api/owner/discord/overview.ts",
  "functions/api/owner/discord/post-types.ts",
  "functions/api/owner/discord/channels.ts",
  "functions/api/owner/discord/options.ts",
  "functions/api/owner/discord/templates.ts",
]) {
  const source = readFileSync(file, "utf8");
  assert.match(source, /requirePlatformOwner/, `${file} must require platform-owner auth`);
  assert.match(source, /onRequestGet/, `${file} must expose a read-only GET`);
  assert.match(source, /methodNotAllowed/, `${file} must reject write methods`);
  assert.doesNotMatch(source, /discord-posting|sendDiscord|sendOrEdit|webhook/i, `${file} must not use live Discord send paths`);
}

const previewEmbedApiSource = readFileSync("functions/api/owner/discord/preview-embed.ts", "utf8");
assert.match(previewEmbedApiSource, /requirePlatformOwner/);
assert.match(previewEmbedApiSource, /onRequestPost/);
assert.match(previewEmbedApiSource, /sent:\s*false/);
assert.match(previewEmbedApiSource, /preview_only/);
assert.doesNotMatch(previewEmbedApiSource, /discord-posting|sendDiscord|sendOrEdit|fetch\s*\(|webhook/i);

for (const file of [
  "functions/api/owner/discord/channel-mappings.ts",
  "functions/api/owner/discord/channel-mappings/[slot]/disable.ts",
  "functions/api/owner/discord/channel-mappings/[slot]/permission-check.ts",
  "functions/api/owner/discord/test-embed.ts",
  "functions/api/owner/discord/audit-log.ts",
]) {
  const source = readFileSync(file, "utf8");
  assert.match(source, /requirePlatformOwner/, `${file} must require platform-owner auth`);
  assert.doesNotMatch(source, /DISCORD_BOT_TOKEN|DISCORD_CLIENT_SECRET|TOKEN_ENCRYPTION_KEY|SESSION_SECRET|encrypted_token|discord_webhook_url/i, `${file} must not return or reference secret values`);
}

const channelMappingsApiSource = readFileSync("functions/api/owner/discord/channel-mappings.ts", "utf8");
assert.match(channelMappingsApiSource, /onRequestGet/);
assert.match(channelMappingsApiSource, /onRequestPost/);
assert.match(channelMappingsApiSource, /productionSendingDisabled:\s*true/);
assert.match(channelMappingsApiSource, /autoPostingEnabled:\s*false/);

const permissionCheckApiSource = readFileSync("functions/api/owner/discord/channel-mappings/[slot]/permission-check.ts", "utf8");
assert.match(permissionCheckApiSource, /runOwnerDiscordPermissionCheck/);
assert.match(permissionCheckApiSource, /autoPostingEnabled:\s*false/);

const testEmbedApiSource = readFileSync("functions/api/owner/discord/test-embed.ts", "utf8");
assert.match(testEmbedApiSource, /sendOwnerDiscordTestEmbed/);
assert.match(testEmbedApiSource, /confirmation/);
assert.match(testEmbedApiSource, /productionSendingDisabled:\s*true/);
assert.match(testEmbedApiSource, /autoPostingEnabled:\s*false/);

const ownerDataSource = readFileSync("functions/_lib/owner-console.ts", "utf8");
assert.doesNotMatch(ownerDataSource, /\bencrypted_token\b|\btoken_iv\b|\btoken_auth_tag\b|\bDISCORD_BOT_TOKEN\b|\bSESSION_SECRET\b/i);
assert.match(ownerDataSource, /EXISTS \(\s*SELECT 1 FROM nitrado_connections/, "Owner support may disclose only whether a Nitrado credential record exists.");
assert.match(ownerDataSource, /nitrado_connections\.user_id = linked_servers\.user_id/, "Token presence must be scoped to the server's current owner.");
assert.match(ownerDataSource, /server_subscriptions\.owner_discord_id = users\.discord_id/, "Server billing must be scoped to the server's current owner.");
assert.match(ownerDataSource, /datetime\(latest_check\.last_tested_at\) >= datetime/, "Onboarding proof must postdate the current owner's latest token.");
assert.match(ownerDataSource, /current_connection\.user_id = linked_servers\.user_id/, "Onboarding proof freshness must use the current owner's token timestamp.");
assert.match(ownerDataSource, /owner_billing_accounts\.stripe_customer_id IS NOT NULL/, "Owner support must expose presence instead of raw billing identifiers.");
assert.doesNotMatch(ownerDataSource, /owner_billing_accounts\.stripe_customer_id\s+AS|owner_billing_accounts\.stripe_subscription_id\s+AS/i, "Raw billing identifiers must not enter the support payload.");
assert.doesNotMatch(ownerDataSource, /\bfetch\s*\(/i);
assert.match(ownerDataSource, /server_sync_state/);
assert.match(ownerDataSource, /adm_sync_state/);
assert.match(ownerDataSource, /server_public_cache/);

const ownerDiscordSource = readFileSync("functions/_lib/owner-discord-control.ts", "utf8");
assert.match(ownerDiscordSource, /readDznFeatureFlags/);
assert.match(ownerDiscordSource, /discordNotificationsEnabled/);
assert.match(ownerDiscordSource, /botTokenPresent/);
assert.match(ownerDiscordSource, /productionSendingDisabled:\s*true/);
assert.match(ownerDiscordSource, /Preview only - not sent/);
assert.match(ownerDiscordSource, /OWNER_DISCORD_PREVIEW_OPTIONS/);
assert.match(ownerDiscordSource, /getOwnerDiscordOptions/);
assert.match(ownerDiscordSource, /All Network \/ Network-wide/);
assert.match(ownerDiscordSource, /New server joined DZN/);
assert.match(ownerDiscordSource, /Daily network recap/);
assert.match(ownerDiscordSource, /Longest kill update/);
assert.match(ownerDiscordSource, /Milestone reached/);
assert.match(ownerDiscordSource, /Starter\/Pro promotion post/);
assert.match(ownerDiscordSource, /Valid Discord Server ID is required/);
assert.match(ownerDiscordSource, /saveOwnerDiscordChannelMapping/);
assert.match(ownerDiscordSource, /runOwnerDiscordPermissionCheck/);
assert.match(ownerDiscordSource, /sendOwnerDiscordTestEmbed/);
assert.match(ownerDiscordSource, /confirmation !== "SEND_TEST_EMBED"/);
assert.match(ownerDiscordSource, /test_embed_preview_generated/);
assert.match(ownerDiscordSource, /test_embed_sent/);
assert.match(ownerDiscordSource, /auto_posting_enabled:\s*false/);
assert.match(ownerDiscordSource, /discord_owner_audit_log/);
assert.doesNotMatch(ownerDiscordSource, /TOKEN_ENCRYPTION_KEY|SESSION_SECRET|CLOUDFLARE/i);
assert.doesNotMatch(ownerDiscordSource, /DZN_DISCORD_NOTIFICATIONS_ENABLED\s*=\s*["']true["']|discordNotificationsEnabled\s*=\s*true/i);

const phase2aMigration = readFileSync("migrations/0055_discord_control_phase_2a.sql", "utf8");
assert.match(phase2aMigration, /CREATE TABLE IF NOT EXISTS discord_channel_mappings/);
assert.match(phase2aMigration, /CREATE TABLE IF NOT EXISTS discord_owner_audit_log/);
assert.doesNotMatch(phase2aMigration, /DROP\s+TABLE|DELETE\s+FROM|TRUNCATE|CREATE TABLE IF NOT EXISTS player_stats|ALTER TABLE\s+player_profiles/i);

const ownerUiSource = readFileSync("components/owner/owner-console.tsx", "utf8");
for (const label of [
  "Live sync active",
  "Token needs re-save",
  "Legacy offline - historical stats preserved",
  "Archived / hidden - active sync disabled",
  "Discord Control",
  "DZN Discord command centre",
  "Post Preview Builder",
  "What do you want to post?",
  "Which DZN server is this about?",
  "Where should this post?",
  "Post destinations",
  "Discord Server",
  "Discord Server ID",
  "Discord Server Name",
  "Discord Channel ID",
  "Friendly channel name",
  "What is a Discord Server ID?",
  "DZN keeps raw IDs in advanced details",
  "All Network / Network-wide",
  "Discord calls a server a guild internally",
  "View channel",
  "Send messages",
  "Embed links",
  "Attach files",
  "This sends one manual owner-triggered test embed only. Auto posting stays disabled.",
  "Not configured yet",
  "Not configured",
  "Preview Embed",
  "Check permissions",
  "SEND_TEST_EMBED",
  "Send Test Embed",
  "Discord Audit Log",
  "Production Discord posting",
  "Preview only - not sent",
  "Manual test send only",
  "No owner actions recorded yet.",
  "Phase 2",
  "Coming soon - read-only for now",
]) {
  assert.match(ownerUiSource, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
}
assert.doesNotMatch(ownerUiSource, /\bGuild ID\b|\bGuild name\b|Channel Mapping Setup|Embed Preview Builder/);
assert.match(ownerUiSource, /discordDestinationOptionLabel/);
assert.match(ownerUiSource, /\$\{channel\.label\} — \$\{isDiscordDestinationConfigured\(channel\) \? discordChannelLabel\(channel\) : "Not configured"\}/);
assert.equal(ownerUiSource.includes("Not configured yet - Not configured yet"), false);
assert.doesNotMatch(ownerUiSource, /discordChannelLabel\(channel\)} - \{isDiscordDestinationConfigured\(channel\) \? channelStatusLabel\(channel\.status\) : "Not configured yet"\}/);
assert.match(ownerUiSource, /form\.confirmation !== "SEND_TEST_EMBED"/);
assert.match(ownerUiSource, /DiscordDestinationModalPanel/);
assert.match(ownerUiSource, /role="dialog"/);
assert.match(ownerUiSource, /aria-modal="true"/);
assert.match(ownerUiSource, /setDestinationModal\(\{ kind: "configure", slot: channel\.slot \}\)/);
assert.match(ownerUiSource, /setDestinationModal\(\{ kind: "permissions", slot: channel\.slot \}\)/);
assert.match(ownerUiSource, /setDestinationModal\(\{ kind: "test", slot: channel\.slot \}\)/);
assert.match(ownerUiSource, /PermissionCheckRow/);
assert.match(ownerUiSource, /return `Configure \$\{label\} destination`/);
assert.match(ownerUiSource, /selectedDestinationConfigured/);
assert.match(ownerUiSource, /selectedDestinationPermissionOk/);
assert.doesNotMatch(ownerUiSource, /\bencrypted_token\b|\btoken_iv\b|\btoken_auth_tag\b|\bDISCORD_BOT_TOKEN\b|\bTOKEN_ENCRYPTION_KEY\b/i);
const ownerShellCss = readFileSync("components/owner/owner-console.module.css", "utf8");
assert.match(ownerUiSource, /<main className=\{[`]\$\{styles\.console\}/, "Owner console must set its CSS-module route shell class.");
assert.match(ownerShellCss, /:global\(html\):has\(> body > \.console\)/, "Owner rules must be scoped to the mounted console.");
assert.match(ownerUiSource, /Platform-owner support view/, "Every connected server must expose a platform-owner support view.");
assert.match(ownerUiSource, /\/api\/owner\/servers\/\$\{encodeURIComponent\(server\.id\)\}/, "Support view must reload the exact selected server through the protected owner endpoint.");
assert.match(ownerUiSource, /json\.server\.id !== server\.id/, "Support view must reject a response for a different server.");
assert.match(ownerUiSource, /supportRequestRef\.current\?\.abort\(\)/, "Closing or switching support views must cancel the previous request.");
assert.match(ownerUiSource, /This view does not impersonate the server owner/, "Support view must state its non-impersonation boundary.");
assert.match(ownerUiSource, /What is holding this server back/, "Support view must show a concise blocker checklist.");
assert.match(ownerUiSource, /case "unpaid": return "Unpaid"/, "Support view must make unpaid state explicit.");
assert.match(ownerUiSource, /case "trialing": return "Trial active"/, "Trial access must not claim payment.");
assert.match(ownerUiSource, /Latest live invoice notice/, "Access and invoice evidence should be separate.");
assert.match(ownerUiSource, /role="switch"/, "Preview mapping switches must expose their accessible role.");
assert.match(ownerUiSource, /Confirm switch off/, "Mapped destination disable must require a deliberate confirmation.");
assert.match(ownerUiSource, /Search linked servers/, "Server support search must be accessible on mobile.");
assert.doesNotMatch(ownerUiSource, /input type="checkbox" checked readOnly/, "No fake checkbox for a saved mapping.");
assert.doesNotMatch(ownerUiSource, /blocker\.actionUrl \? <Link/, "Platform support guidance must not open customer-scoped setup or billing routes as the operator.");
assert.match(ownerUiSource, /Nitrado credentials, Discord private content, payment secrets and raw player locations are excluded/, "Support view must explain its sensitive-data boundary.");
const ownerServerDetailSource = readFileSync("functions/api/owner/servers/[serverId].ts", "utf8");
assert.match(ownerServerDetailSource, /auditAccess:\s*recordOwnerSupportAccess/, "The production detail route must use the durable support-access audit writer.");
assert.match(ownerUiSource, /\$\{styles\.console\} min-h-dvh min-w-0 .*lg:overflow-hidden/, "Phone Owner console must flow with the document; desktop may contain its scrolling.");
assert.match(ownerShellCss, /@media \(width >= 64rem\)[\s\S]*height:\s*100dvh/, "Only the desktop owner shell should lock to viewport height.");
assert.doesNotMatch(ownerShellCss.split("@media")[0], /overflow:\s*hidden/, "Phone console must not lock document scrolling.");
assert.match(ownerUiSource, /lg:grid-cols-\[240px_minmax\(0,1fr\)\]/, "Owner console should keep a compact fixed desktop sidebar.");
assert.match(ownerUiSource, /lg:h-full lg:min-h-0/, "Desktop owner panels must use constrained internal height.");
assert.match(ownerUiSource, /lg:overflow-y-auto/, "Large desktop owner panels must preserve internal scrolling.");
assert.match(ownerUiSource, /overflow-x-hidden/, "Discord Control modals and destination lists must prevent horizontal scrolling.");
assert.equal(ownerUiSource.includes("expandedSlot"), false, "Post destination setup must not expand inline rows.");

const globalsSource = readFileSync("app/globals.css", "utf8");
assert.doesNotMatch(globalsSource, /dzn-owner-console-active/, "Remove the retired global scroll lock now that owner styling is scoped.");
assert.equal(globalsSource.includes("dzn-beta-ticker"), false, "Owner console CSS must not retain retired beta-notice exceptions.");
assert.equal(existsSync("components/site/beta-ticker.tsx"), false, "Retired beta notice must stay removed.");

const pageSource = readFileSync("app/owner/page.tsx", "utf8");
assert.match(pageSource, /OwnerConsole/);

const dashboardSource = readFileSync("components/onboarding/dashboard.tsx", "utf8");
assert.match(dashboardSource, /Bot status/);
assert.match(dashboardSource, /Not checked yet/);
assert.match(dashboardSource, /Missing permissions/);
assert.match(dashboardSource, /Saved channel — ending/);
assert.match(dashboardSource, /Configured channel — ID ending/);
assert.match(dashboardSource, /No auto posts are active yet\. Choose a channel, select post types, then save setup\./);
assert.match(dashboardSource, /Choose a channel first\./);
assert.match(dashboardSource, /Select at least one post type\./);
assert.match(dashboardSource, /Ready to save auto post setup\./);
assert.match(dashboardSource, /summarizeDiscordAutoPosts/);
assert.match(dashboardSource, /getDiscordAutoPostSaveHelper/);
assert.doesNotMatch(dashboardSource, /<MiniInfo label="Bot"/);
assert.match(dashboardSource, /title: "Bot status", \.\.\.summary\.bot/);
assert.equal(dashboardSource.includes("Saved destinations / #"), false);
assert.doesNotMatch(dashboardSource, /#saved-/);
assert.doesNotMatch(dashboardSource, /Choose a channel and allowed posts/);

const packageJson = readFileSync("package.json", "utf8");
assert.match(packageJson, /node scripts\/patch-pages-routes\.mjs/, "Build must patch Cloudflare Pages routes for owner page protection.");

const routesPatch = readFileSync("scripts/patch-pages-routes.mjs", "utf8");
assert.match(routesPatch, /"\/owner"/, "Cloudflare Pages routes must include the exact /owner page.");
assert.match(routesPatch, /"\/owner\/\*"/, "Cloudflare Pages routes must include nested owner routes.");
assert.match(routesPatch, /"\/api\/\*"/, "Cloudflare Pages routes must preserve API function routing.");

void assertOwnerPrivateDraftReviewRoutes()
  .then(() => {
    console.log("Owner console read-only access and data contract checks passed.");
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });

async function assertOwnerPrivateDraftReviewRoutes() {
  await assertOwnerSupportRouteAudit();
  const publicEventDetailSource = readFileSync("functions/_lib/events.ts", "utf8");
  assert.match(publicEventDetailSource, /WHERE slug = \?/);
  assert.match(publicEventDetailSource, /visibility === "private" \|\| status === "draft"/, "Public event detail API must hide private or draft stored events before demo fallback.");
  assert.match(publicEventDetailSource, /function eventNotFoundPayload\(\)/);
  assert.doesNotMatch(publicEventDetailSource, /demoEvents\(\)\[0\]/, "Unknown event slugs must not fall back to the first demo event.");

  const ownerDraftApiSource = readFileSync("functions/api/owner/events/[slug].ts", "utf8");
  assert.match(ownerDraftApiSource, /requirePlatformCreatorEventAdmin/, "Private draft API must require creator event admin.");
  assert.match(ownerDraftApiSource, /privateNoStoreHeaders/, "Private draft API must use private no-store headers.");
  assert.doesNotMatch(ownerDraftApiSource, /SELECT\s+\*/i, "Private draft API must not use SELECT *.");

  const ownerDraftHelperSource = readFileSync("functions/_lib/owner-events.ts", "utf8");
  assert.match(ownerDraftHelperSource, /getOwnerEventDraftReviewPayload/);
  assert.match(ownerDraftHelperSource, /competitive_events\.slug = \?/);
  assert.doesNotMatch(ownerDraftHelperSource, /SELECT\s+\*/i);

  const ownerReviewFunctionSource = readFileSync("functions/owner/events/review.ts", "utf8");
  assert.match(ownerReviewFunctionSource, /requirePlatformCreatorEventAdmin\(env,\s*request,\s*\{\s*mode:\s*"page"\s*\}\)/);

  const ownerReviewPageSource = readFileSync("app/owner/events/review/page.tsx", "utf8");
  assert.match(ownerReviewPageSource, /OwnerEventDraftReviewPage/);

  const ownerReviewComponentSource = readFileSync("components/owner/owner-event-draft-review-page.tsx", "utf8");
  for (const label of ["Draft", "Private", "Creator review required", "Not publicly published"]) {
    assert.match(ownerReviewComponentSource, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.doesNotMatch(ownerReviewComponentSource, /<button|onClick=|api\/owner\/events\/[^"']*publish|discord-posting|sendDiscord|createBracket|refresh-score|awardBadge/i, "Draft review page must not add publication, Discord, bracket, score or reward controls.");

  const ownerEventsUiSource = readFileSync("components/owner/owner-events-page.tsx", "utf8");
  assert.match(ownerEventsUiSource, /\/owner\/events\/review\?slug=/, "Owner UI must route private drafts to the creator review route.");
  assert.match(ownerEventsUiSource, /createOfficialEventSuccessAction\(result,\s*form\)/, "Private official creation success must use the centralized success action.");
  assert.match(ownerEventsUiSource, /owner_review_url/, "Owner UI must consume the owner review URL returned by event creation.");
  assert.match(ownerEventsUiSource, /public_url/, "Owner UI must only consume public URLs explicitly returned as public-safe.");
  assert.match(ownerEventsUiSource, /Review event/, "Private official creation success should label the CTA as an owner review action.");
  assert.doesNotMatch(ownerEventsUiSource, /href:\s*`\/events\/\$\{result\.event_slug\}`/, "Private official creation success must not blindly point to public event detail.");
  assert.match(ownerEventsUiSource, /Review converted draft/);
  assert.doesNotMatch(ownerEventsUiSource, /`\/events\/\$\{suggestion\.convertedEventSlug\}`/, "Converted private draft links must not point to public event routes.");

  const secret = "owner-console-test-session-secret";
  const creatorToken = "creator-private-draft-token";
  const ownerToken = "owner-private-draft-token";
  const creatorHash = await hmacSha256(creatorToken, secret);
  const ownerHash = await hmacSha256(ownerToken, secret);
  const creatorUser: SessionUser = {
    id: "creator-user",
    discord_id: "999999999999999999",
    username: "Creator",
    avatar: null,
  };
  const ownerUser: SessionUser = {
    id: "owner-user",
    discord_id: "111111111111111111",
    username: "Owner",
    avatar: null,
  };
  const db = new OwnerDraftReviewDb(
    new Map([
      [creatorHash, creatorUser],
      [ownerHash, ownerUser],
    ]),
  );
  const env = {
    DB: db as unknown as D1Database,
    SESSION_SECRET: secret,
    DZN_PLATFORM_CREATOR_DISCORD_ID: creatorUser.discord_id,
    DZN_PLATFORM_OWNER_DISCORD_IDS: `${ownerUser.discord_id},${creatorUser.discord_id}`,
  } as Env;

  const anonymousPage = await onOwnerEventReviewPageGet(makeOwnerDraftReviewContext(env, "https://example.com/owner/events/review?slug=private-draft"));
  assert.equal(anonymousPage.status, 302, "Anonymous owner draft review page requests must redirect to login.");
  assert.match(anonymousPage.headers.get("location") ?? "", /^\/login\?returnTo=/);

  const ownerPage = await onOwnerEventReviewPageGet(makeOwnerDraftReviewContext(env, "https://example.com/owner/events/review?slug=private-draft", `dzn_session=${ownerToken}`));
  assert.equal(ownerPage.status, 403, "Non-creator owners must not reach private draft review pages.");

  const creatorPage = await onOwnerEventReviewPageGet(makeOwnerDraftReviewContext(env, "https://example.com/owner/events/review?slug=private-draft", `dzn_session=${creatorToken}`));
  assert.equal(creatorPage.status, 200, "Configured creator should reach the private draft review page.");
  assert.equal(await creatorPage.text(), "draft review page");

  const anonymousApi = await onOwnerDraftEventGet(makeOwnerDraftReviewContext(env, "https://example.com/api/owner/events/private-draft", undefined, "private-draft"));
  assert.equal(anonymousApi.status, 401, "Anonymous owner draft API requests must return 401.");

  const ownerApi = await onOwnerDraftEventGet(makeOwnerDraftReviewContext(env, "https://example.com/api/owner/events/private-draft", `dzn_session=${ownerToken}`, "private-draft"));
  assert.equal(ownerApi.status, 403, "Non-creator owner draft API requests must return 403.");

  const creatorApi = await onOwnerDraftEventGet(makeOwnerDraftReviewContext(env, "https://example.com/api/owner/events/private-draft", `dzn_session=${creatorToken}`, "private-draft"));
  assert.equal(creatorApi.status, 200, "Configured creator should read private draft event details.");
  assert.match(creatorApi.headers.get("cache-control") ?? "", /private,\s*no-store/);
  assert.equal(creatorApi.headers.get("x-dzn-cache"), "BYPASS");
  const creatorPayload = await creatorApi.json() as { ok: boolean; event?: { id: string; slug: string; status: string; visibility: string; registeredServers: number } };
  assert.equal(creatorPayload.ok, true);
  assert.equal(creatorPayload.event?.id, "private-draft-event");
  assert.equal(creatorPayload.event?.slug, "private-draft");
  assert.equal(creatorPayload.event?.status, "draft");
  assert.equal(creatorPayload.event?.visibility, "private");
  assert.equal(creatorPayload.event?.registeredServers, 0);

  const missingApi = await onOwnerDraftEventGet(makeOwnerDraftReviewContext(env, "https://example.com/api/owner/events/missing", `dzn_session=${creatorToken}`, "missing"));
  assert.equal(missingApi.status, 404, "Missing private draft lookup should return 404 to the authorized creator.");

  const publicList = await publicEventsList(env);
  assert.equal(publicList.status, 200, "Anonymous public event list should remain readable.");
  assert.match(publicList.headers.get("cache-control") ?? "", /public,\s*max-age=15/, "Default anonymous event list should retain bounded public caching.");
  assert.match(publicList.headers.get("vary") ?? "", /\bCookie\b/i, "Default anonymous event list must vary by Cookie.");
  const publicListPayload = await publicList.json() as { full: boolean; events: Array<{ id: string; slug: string; status: string; visibility: string }>; statusFilters: Array<{ value: string }> };
  assert.equal(publicListPayload.full, false);
  assert.equal(publicListPayload.events.some((event) => event.status === "draft"), false, "Default public event list must not include drafts.");
  assert.equal(publicListPayload.events.some((event) => event.id === "public-draft-event" || event.id === "unlisted-draft-event" || event.id === "private-draft-event"), false);
  assert.equal(publicListPayload.events.some((event) => event.id === "public-live-event"), true);
  assert.equal(publicListPayload.events.some((event) => event.id === "unlisted-live-event"), true, "Unlisted non-draft events may remain direct public list entries under the current contract.");
  assert.equal(publicListPayload.statusFilters.some((filter) => filter.value === "draft"), false, "Public status filters must not advertise Draft.");

  const publicAllList = await publicEventsList(env, "?status=all");
  assert.equal(publicAllList.status, 200);
  assert.equal(((await publicAllList.json()) as { events: Array<{ status: string }> }).events.some((event) => event.status === "draft"), false, "status=all must not include drafts.");

  const publicFullList = await publicEventsList(env, "?full=true");
  assert.equal(publicFullList.status, 200);
  assert.match(publicFullList.headers.get("cache-control") ?? "", /private,\s*no-store/, "Anonymous full=true event list must be private/no-store.");
  assert.equal(publicFullList.headers.get("x-dzn-cache"), "BYPASS");
  assert.match(publicFullList.headers.get("vary") ?? "", /\bCookie\b/i);
  assert.equal(((await publicFullList.json()) as { events: Array<{ status: string }> }).events.some((event) => event.status === "draft"), false, "full=true public event list must not include drafts.");

  const creatorPublicList = await publicEventsList(env, "", `dzn_session=${creatorToken}`);
  assert.equal(creatorPublicList.status, 200);
  assert.match(creatorPublicList.headers.get("cache-control") ?? "", /private,\s*no-store/, "Authenticated public event list must be private/no-store.");
  assert.equal(((await creatorPublicList.json()) as { events: Array<{ status: string }> }).events.some((event) => event.status === "draft"), false, "Creators must not see drafts through the public event list.");

  const invalidCookieList = await publicEventsList(env, "", "dzn_session=expired-or-invalid");
  assert.equal(invalidCookieList.status, 200);
  assert.match(invalidCookieList.headers.get("cache-control") ?? "", /private,\s*no-store/, "Invalid session-cookie requests must not receive public cache headers.");
  assert.equal(invalidCookieList.headers.get("x-dzn-cache"), "BYPASS");

  const categoryFilteredList = await publicEventsList(env, "?category=deathmatch&type=community_cup");
  assert.equal(categoryFilteredList.status, 200);
  assert.equal(((await categoryFilteredList.json()) as { events: Array<{ status: string }> }).events.some((event) => event.status === "draft"), false, "Category/type filters must not reveal drafts.");

  const draftList = await publicEventsList(env, "?status=draft");
  assert.equal(draftList.status, 400, "status=draft must use the explicit invalid public status contract.");
  assert.equal(draftList.headers.get("x-dzn-cache"), "BYPASS");
  assert.match(draftList.headers.get("cache-control") ?? "", /no-store/);
  const draftListPayload = await draftList.json() as { ok: boolean; errorCode: string; events: unknown[] };
  assert.equal(draftListPayload.ok, false);
  assert.equal(draftListPayload.errorCode, "INVALID_PUBLIC_EVENT_STATUS");
  assert.deepEqual(draftListPayload.events, []);

  const unknownStatusList = await publicEventsList(env, "?status=not-real");
  assert.equal(unknownStatusList.status, 400, "Unknown public statuses must not fall back to a broad event list.");

  const ownerInventory = await getOwnerEventControlPayload(env, creatorUser);
  assert.equal(ownerInventory.events.some((event) => event.status === "draft" && event.id === "private-draft-event"), true, "Owner event inventory must still include drafts.");
  assert.equal(ownerInventory.hostInventoryAvailable, true, "Creator host inventory should be available when the focused event-host query succeeds.");
  assert.equal(ownerInventory.hostInventoryCount, 1, "Only one creator-owned eligible host should be listed.");
  assert.deepEqual(ownerInventory.linkedServers.map((server) => server.id), ["creator-event-host"], "Owner Event Control must list only authorized event hosts.");
  assert.equal(ownerInventory.linkedServers.some((server) => server.id === "foreign-event-host"), false, "Foreign-owned eligible hosts must not be listed.");
  assert.equal(ownerInventory.linkedServers.some((server) => server.id.includes("free") || server.id.includes("inactive") || server.id.includes("hidden") || server.id.includes("archived") || server.id.includes("merged") || server.id.includes("ambiguous")), false, "Ineligible owned hosts must not be listed.");
  for (const listed of ownerInventory.linkedServers) {
    const resolved = await resolveAuthorizedEventCreationHost(env, creatorUser, listed.id);
    assert.equal(resolved.ok, true, "Every listed host must be accepted by the direct event-create resolver.");
  }
  const directHostList = await listAuthorizedEventCreationHosts(env, creatorUser);
  assert.equal(directHostList.ok, true, "The shared event-host list helper should return an explicit successful result.");
  if (directHostList.ok) {
    assert.deepEqual(directHostList.hosts.map((server) => server.id), ["creator-event-host"]);
  }
  for (const [serverId, expectedStatus, expectedError] of [
    ["foreign-event-host", 404, "SERVER_NOT_FOUND"],
    ["creator-free-host", 403, "PLAN_LOCKED"],
    ["creator-inactive-host", 403, "PLAN_LOCKED"],
    ["creator-hidden-host", 409, "INVALID_HOST_STATE"],
    ["creator-archived-host", 409, "INVALID_HOST_STATE"],
    ["creator-merged-host", 409, "INVALID_HOST_STATE"],
    ["creator-ambiguous-host", 409, "INVALID_HOST_STATE"],
  ] as const) {
    const resolved = await resolveAuthorizedEventCreationHost(env, creatorUser, serverId);
    assert.equal(resolved.ok, false, `${serverId} must be rejected by the direct event-create resolver.`);
    if (!resolved.ok) {
      assert.equal(resolved.status, expectedStatus, `${serverId} resolver status should match the safe host contract.`);
      assert.equal(resolved.error, expectedError, `${serverId} resolver error should match the safe host contract.`);
    }
  }

  const repairableDb = new OwnerDraftReviewDb(new Map([[creatorHash, creatorUser]]), { missingMergedIntoInitially: true });
  const repairableEnv = {
    DB: repairableDb as unknown as D1Database,
    SESSION_SECRET: secret,
    DZN_PLATFORM_CREATOR_DISCORD_ID: creatorUser.discord_id,
    DZN_PLATFORM_OWNER_DISCORD_IDS: `${ownerUser.discord_id},${creatorUser.discord_id}`,
  } as Env;
  resetEventHostSchemaReadinessForTests(repairableEnv);
  assert.equal(repairableDb.hasLinkedServerColumn("merged_into_server_id"), false, "The readiness fixture should start without the linked-server merge column.");
  const repairedList = await listAuthorizedEventCreationHosts(repairableEnv, creatorUser);
  assert.equal(repairedList.ok, true, "Event-host listing should invoke linked-server schema readiness before reading hosts.");
  assert.equal(repairableDb.hasLinkedServerColumn("merged_into_server_id"), true, "Linked-server schema readiness should add the missing merge column.");
  assert.equal(repairableDb.linkedServerAlterStatements.some((statement) => /merged_into_server_id/i.test(statement)), true, "The existing linked-server schema helper should be responsible for the missing merge column.");

  const resolverRepairDb = new OwnerDraftReviewDb(new Map([[creatorHash, creatorUser]]), { missingMergedIntoInitially: true });
  const resolverRepairEnv = {
    DB: resolverRepairDb as unknown as D1Database,
    SESSION_SECRET: secret,
    DZN_PLATFORM_CREATOR_DISCORD_ID: creatorUser.discord_id,
    DZN_PLATFORM_OWNER_DISCORD_IDS: `${ownerUser.discord_id},${creatorUser.discord_id}`,
  } as Env;
  resetEventHostSchemaReadinessForTests(resolverRepairEnv);
  const repairedResolver = await resolveAuthorizedEventCreationHost(resolverRepairEnv, creatorUser, "creator-event-host");
  assert.equal(repairedResolver.ok, true, "Direct event-host resolution should invoke schema readiness independently.");
  assert.equal(resolverRepairDb.hasLinkedServerColumn("merged_into_server_id"), true);

  const recoveringDb = new OwnerDraftReviewDb(new Map([[creatorHash, creatorUser]]), { missingCompetitiveEnabledInitially: true });
  const recoveringEnv = {
    DB: recoveringDb as unknown as D1Database,
    SESSION_SECRET: secret,
    DZN_PLATFORM_CREATOR_DISCORD_ID: creatorUser.discord_id,
    DZN_PLATFORM_OWNER_DISCORD_IDS: `${ownerUser.discord_id},${creatorUser.discord_id}`,
  } as Env;
  resetEventHostSchemaReadinessForTests(recoveringEnv);
  const firstReadiness = await ensureEventHostSchema(recoveringEnv);
  assert.equal(firstReadiness.ok, false, "Missing event-host columns should produce a safe readiness failure.");
  if (!firstReadiness.ok) {
    assert.equal(firstReadiness.status, 503);
    assert.equal(firstReadiness.error, "EVENT_HOST_SCHEMA_NOT_READY");
  }
  const failedList = await listAuthorizedEventCreationHosts(recoveringEnv, creatorUser);
  assert.equal(failedList.ok, false, "A failed readiness result must not be reported as an empty host list.");
  recoveringDb.addLinkedServerColumn("competitive_enabled");
  const recoveredReadiness = await ensureEventHostSchema(recoveringEnv);
  assert.equal(recoveredReadiness.ok, true, "Failed event-host readiness must be evicted so the same warm Env can recover.");
  const linkedPragmaCallsAfterRecovery = recoveringDb.linkedServerPragmaCalls;
  const cachedReadiness = await ensureEventHostSchema(recoveringEnv);
  assert.equal(cachedReadiness.ok, true);
  assert.equal(recoveringDb.linkedServerPragmaCalls, linkedPragmaCallsAfterRecovery, "Successful event-host readiness should remain cached.");

  const concurrentDb = new OwnerDraftReviewDb(new Map([[creatorHash, creatorUser]]), { missingCompetitiveEnabledInitially: true });
  const concurrentEnv = {
    DB: concurrentDb as unknown as D1Database,
    SESSION_SECRET: secret,
    DZN_PLATFORM_CREATOR_DISCORD_ID: creatorUser.discord_id,
    DZN_PLATFORM_OWNER_DISCORD_IDS: `${ownerUser.discord_id},${creatorUser.discord_id}`,
  } as Env;
  resetEventHostSchemaReadinessForTests(concurrentEnv);
  const [concurrentA, concurrentB] = await Promise.all([ensureEventHostSchema(concurrentEnv), ensureEventHostSchema(concurrentEnv)]);
  assert.equal(concurrentA.ok, false);
  assert.equal(concurrentB.ok, false);
  assert.equal(concurrentDb.linkedServerPragmaCalls, 2, "Concurrent event-host readiness calls should share one in-flight probe.");
  concurrentDb.addLinkedServerColumn("competitive_enabled");
  const retriedAfterConcurrentFailure = await ensureEventHostSchema(concurrentEnv);
  assert.equal(retriedAfterConcurrentFailure.ok, true, "A settled failed shared readiness probe must not pin the warm process.");

  const unavailableEnv = {
    DB: new OwnerDraftReviewDb(new Map([[creatorHash, creatorUser]]), { failHostInventory: true }) as unknown as D1Database,
    SESSION_SECRET: secret,
    DZN_PLATFORM_CREATOR_DISCORD_ID: creatorUser.discord_id,
    DZN_PLATFORM_OWNER_DISCORD_IDS: `${ownerUser.discord_id},${creatorUser.discord_id}`,
  } as Env;
  const unavailableInventory = await getOwnerEventControlPayload(unavailableEnv, creatorUser);
  assert.equal(unavailableInventory.hostInventoryAvailable, false, "Event-host query failure must not be reported as a valid empty inventory.");
  assert.deepEqual(unavailableInventory.linkedServers, []);
  assert.equal(unavailableInventory.warnings.includes("event_host_inventory_unavailable"), true);

  const ownerEventsGet = await onOwnerEventsApiGet(makeOwnerDraftReviewContext(env, "https://example.com/api/owner/events", `dzn_session=${creatorToken}`));
  assert.equal(ownerEventsGet.status, 200, "Owner Event Control GET should remain available to the configured creator.");
  assert.match(ownerEventsGet.headers.get("cache-control") ?? "", /private,\s*no-store/, "Owner Event Control GET must be private/no-store.");
  assert.equal(ownerEventsGet.headers.get("x-dzn-cache"), "BYPASS");
  assert.match(ownerEventsGet.headers.get("vary") ?? "", /\bCookie\b/i);
  const anonymousOwnerPost = await onOwnerEventsApiPost(makeOwnerDraftReviewContext(env, "https://example.com/api/owner/events"));
  assert.equal(anonymousOwnerPost.status, 401, "Owner Event Control POST must require creator authentication before reading a body.");
  assert.match(anonymousOwnerPost.headers.get("cache-control") ?? "", /private,\s*no-store/, "Owner Event Control POST denials must be private/no-store.");
  assert.equal(anonymousOwnerPost.headers.get("x-dzn-cache"), "BYPASS");
  const unavailableHostSchemaEnv = {
    DB: new OwnerDraftReviewDb(new Map([[creatorHash, creatorUser]]), { missingCompetitiveEnabledInitially: true }) as unknown as D1Database,
    SESSION_SECRET: secret,
    DZN_PLATFORM_CREATOR_DISCORD_ID: creatorUser.discord_id,
    DZN_PLATFORM_OWNER_DISCORD_IDS: `${ownerUser.discord_id},${creatorUser.discord_id}`,
  } as Env;
  const unavailableHostSchemaInventory = await getOwnerEventControlPayload(unavailableHostSchemaEnv, creatorUser);
  assert.equal(unavailableHostSchemaInventory.hostInventoryAvailable, false, "Owner Event Control must report unavailable host inventory on readiness failure.");
  assert.deepEqual(unavailableHostSchemaInventory.linkedServers, []);
  assert.equal(unavailableHostSchemaInventory.warnings.includes("event_host_inventory_unavailable"), true);
  const unavailableHostSchemaPost = await onOwnerEventsApiPost(makeOwnerDraftReviewContext(
    unavailableHostSchemaEnv,
    "https://example.com/api/owner/events",
    `dzn_session=${creatorToken}`,
    "",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Unavailable Host Schema Event",
        event_type: "community_cup",
        hosting_server_id: "creator-event-host",
        server_limit: 8,
        team_limit: 8,
        status: "registration_open",
        visibility: "private",
      }),
    },
  ));
  assert.equal(unavailableHostSchemaPost.status, 503, "Owner Event Control POST must fail safely when event-host schema readiness fails.");
  assert.match(unavailableHostSchemaPost.headers.get("cache-control") ?? "", /private,\s*no-store/);
  assert.equal(unavailableHostSchemaPost.headers.get("x-dzn-cache"), "BYPASS");
  const unavailableHostSchemaPayload = await unavailableHostSchemaPost.json() as { error: string; message: string; missingCount?: number };
  assert.equal(unavailableHostSchemaPayload.error, "EVENT_HOST_SCHEMA_NOT_READY");
  assert.equal(unavailableHostSchemaPayload.message, "Event host inventory is temporarily unavailable.");
  assert.equal("missingCount" in unavailableHostSchemaPayload, false, "Owner POST host-schema failures must not expose schema detail counts.");

  const publicEvent = await publicEventDetail(env, "public-live");
  assert.equal(publicEvent.status, 200, "Stored public events should remain publicly readable.");
  assert.match(publicEvent.headers.get("cache-control") ?? "", /public,\s*max-age=15/, "Public event 200 responses should retain public cache headers.");
  assert.match(publicEvent.headers.get("vary") ?? "", /\bCookie\b/i, "Public event detail must vary by Cookie.");
  const publicPayload = await publicEvent.json() as { ok: boolean; event?: { id: string; slug: string; visibility: string; status: string } };
  assert.equal(publicPayload.ok, true);
  assert.equal(publicPayload.event?.id, "public-live-event");
  assert.equal(publicPayload.event?.slug, "public-live");
  assert.equal(JSON.stringify(publicPayload).includes("\"full\":true"), false, "Default public event detail must not claim full entitlement access.");

  const publicFullDetail = await publicEventDetail(env, "public-live", undefined, "?full=true");
  assert.equal(publicFullDetail.status, 200);
  assert.match(publicFullDetail.headers.get("cache-control") ?? "", /private,\s*no-store/, "Anonymous full=true event detail must be private/no-store.");
  assert.equal(publicFullDetail.headers.get("x-dzn-cache"), "BYPASS");

  const creatorPublicDetail = await publicEventDetail(env, "public-live", `dzn_session=${creatorToken}`);
  assert.equal(creatorPublicDetail.status, 200);
  assert.match(creatorPublicDetail.headers.get("cache-control") ?? "", /private,\s*no-store/, "Authenticated public event detail must be private/no-store.");

  const invalidCookieDetail = await publicEventDetail(env, "public-live", "dzn_session=expired-or-invalid");
  assert.equal(invalidCookieDetail.status, 200);
  assert.match(invalidCookieDetail.headers.get("cache-control") ?? "", /private,\s*no-store/, "Invalid session-cookie detail requests must bypass public caches.");

  const simulatedSharedCache = new Map<string, string>();
  if (/public/i.test(publicFullDetail.headers.get("cache-control") ?? "")) {
    simulatedSharedCache.set("/api/events/public-live?full=true", await publicFullDetail.clone().text());
  }
  const authenticatedAfterAnonFull = await publicEventDetail(env, "public-live", `dzn_session=${creatorToken}`, "?full=true");
  assert.equal(authenticatedAfterAnonFull.status, 200);
  assert.equal(simulatedSharedCache.has("/api/events/public-live?full=true"), false, "Anonymous full=true responses must be impossible to reuse from a shared public cache.");
  assert.match(authenticatedAfterAnonFull.headers.get("cache-control") ?? "", /private,\s*no-store/);

  const privateEvent = await publicEventDetail(env, "private-live");
  const privateBody = await privateEvent.text();
  assert.equal(privateEvent.status, 404, "Stored private events must return a generic public 404.");
  assert.match(privateEvent.headers.get("cache-control") ?? "", /no-store/, "Public private-event 404 must be no-store.");
  assert.doesNotMatch(privateBody, /private-live-event|private|draft|Secret rules|Hidden reward|creator-user/i, "Private event fields must not enter public JSON.");

  const privateDraftEvent = await publicEventDetail(env, "private-draft");
  assert.equal(privateDraftEvent.status, 404, "Stored draft/private events must return 404 publicly.");

  const publicDraftEvent = await publicEventDetail(env, "public-draft");
  assert.equal(publicDraftEvent.status, 404, "Stored draft/public events must return 404 publicly.");

  const missingEvent = await publicEventDetail(env, "missing-event");
  const missingBody = await missingEvent.text();
  assert.equal(missingEvent.status, 404, "Missing arbitrary event slugs must return 404.");
  assert.equal(privateBody, missingBody, "Private and missing public event details must have the same safe error shape.");
  const missingPayload = JSON.parse(missingBody) as { ok: boolean; errorCode?: string; message?: string; source?: string; status?: number };
  assert.deepEqual(missingPayload, {
    ok: false,
    status: 404,
    error: "EVENT_NOT_FOUND",
    errorCode: "EVENT_NOT_FOUND",
    message: "Event not found.",
    source: "not_found",
  });

  const creatorPublicPrivate = await publicEventDetail(env, "private-draft", `dzn_session=${creatorToken}`);
  assert.equal(creatorPublicPrivate.status, 404, "Configured creators must still use owner-only review APIs for private drafts.");
  assert.match(creatorPublicPrivate.headers.get("cache-control") ?? "", /private,\s*no-store/);

  const retiredDemo = await publicEventDetail(env, "weekly-warriors");
  assert.equal(retiredDemo.status, 404, "Retired demo event slugs must not recreate fictional public competitions.");
  assert.doesNotMatch(await retiredDemo.text(), /dzn-season-1|weekly-warriors|pandora-showdown|spring-clash|legends-cup|summer-wars/);

  const unknownDemo = await publicEventDetail(env, "not-a-demo-event");
  assert.equal(unknownDemo.status, 404, "Unknown slugs must never receive demoEvents()[0].");
  assert.doesNotMatch(await unknownDemo.text(), /dzn-season-1|weekly-warriors|pandora-showdown|spring-clash|legends-cup|summer-wars/);

  const privateKnownDemoSlug = await publicEventDetail(env, "dzn-season-1");
  assert.equal(privateKnownDemoSlug.status, 404, "A private stored event using a known demo slug must not fall through to demo content.");
}

function makeOwnerDraftReviewContext(env: Env, url: string, cookie?: string, slug = "", requestInit: RequestInit = {}): PagesContext {
  const headers = new Headers(requestInit.headers);
  if (cookie) headers.set("cookie", cookie);
  return {
    request: new Request(url, { ...requestInit, headers }),
    env,
    params: { slug },
    waitUntil: () => undefined,
    next: async () => new Response("draft review page", { status: 200 }),
    data: {},
  };
}

function publicEventsList(env: Env, search = "", cookie?: string) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return onPublicEventsListRequest({
    request: new Request(`https://example.com/api/events${search}`, { headers }),
    env,
    params: {},
    waitUntil: () => undefined,
    next: async () => new Response(null, { status: 404 }),
    data: {},
  });
}

function publicEventDetail(env: Env, slug: string, cookie?: string, search = "") {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return onPublicEventDetailRequest({
    request: new Request(`https://example.com/api/events/${encodeURIComponent(slug)}${search}`, { headers }),
    env,
    params: { slug },
    waitUntil: () => undefined,
    next: async () => new Response(null, { status: 404 }),
    data: {},
  });
}

type OwnerDraftReviewDbOptions = {
  failHostInventory?: boolean;
  missingMergedIntoInitially?: boolean;
  missingCompetitiveEnabledInitially?: boolean;
};

class OwnerDraftReviewDb {
  private readonly hosts: Array<Record<string, unknown>>;
  private readonly linkedServerColumns: Set<string>;
  private readonly serverSubscriptionColumns = new Set(["guild_id", "plan_key", "status"]);
  linkedServerPragmaCalls = 0;
  serverSubscriptionPragmaCalls = 0;
  readonly linkedServerAlterStatements: string[] = [];

  constructor(private readonly sessionUsersByHash: Map<string, SessionUser>, private readonly options: OwnerDraftReviewDbOptions = {}) {
    this.linkedServerColumns = new Set([
      "id",
      "user_id",
      "guild_id",
      "public_slug",
      "display_name",
      "hostname",
      "server_name",
      "nitrado_service_name",
      "server_type",
      "server_mode",
      "server_category",
      "competitive_enabled",
      "verified_server",
      "event_mmr",
      "season_points",
      "event_wins",
      "event_losses",
      "event_draws",
      "last_event_at",
      "current_players",
      "max_players",
      "status",
      "listing_visibility",
      "merged_into_server_id",
      "updated_at",
    ]);
    if (options.missingMergedIntoInitially) this.linkedServerColumns.delete("merged_into_server_id");
    if (options.missingCompetitiveEnabledInitially) this.linkedServerColumns.delete("competitive_enabled");
    this.hosts = [
      this.hostRow("creator-event-host", "creator-user", "guild-creator-event-host", "Creator Event Host", "live", "public", null, "deathmatch", "pro", "active", 1),
      this.hostRow("foreign-event-host", "foreign-user", "guild-foreign-event-host", "Foreign Event Host", "live", "public", null, "deathmatch", "premium", "active", 1),
      this.hostRow("creator-free-host", "creator-user", "guild-creator-free-host", "Creator Free Host", "live", "public", null, "deathmatch", "free", "active", 1),
      this.hostRow("creator-inactive-host", "creator-user", "guild-creator-inactive-host", "Creator Inactive Host", "live", "public", null, "deathmatch", "pro", "inactive", 1),
      this.hostRow("creator-hidden-host", "creator-user", "guild-creator-hidden-host", "Creator Hidden Host", "live", "hidden", null, "deathmatch", "pro", "active", 1),
      this.hostRow("creator-archived-host", "creator-user", "guild-creator-archived-host", "Creator Archived Host", "archived", "public", null, "deathmatch", "pro", "active", 1),
      this.hostRow("creator-merged-host", "creator-user", "guild-creator-merged-host", "Creator Merged Host", "merged", "public", "creator-event-host", "deathmatch", "pro", "active", 1),
      this.hostRow("creator-ambiguous-host", "creator-user", "guild-creator-ambiguous-host", "Creator Ambiguous Host", "live", "public", null, "deathmatch", "pro", "active", 2),
    ];
  }

  prepare(sql: string) {
    return new OwnerDraftReviewStatement(this, sql);
  }

  sessionUser(tokenHash: string) {
    return this.sessionUsersByHash.get(tokenHash) ?? null;
  }

  eventBySlug(slug: string) {
    const events = new Map<string, Record<string, unknown>>([
      ["public-live", this.eventRow("public-live-event", "Public Live Event", "public-live", "upcoming", "public")],
      ["private-live", this.eventRow("private-live-event", "Private Live Event", "private-live", "upcoming", "private", "Secret rules", "Hidden reward")],
      ["private-draft", this.eventRow("private-draft-event", "Private Draft Event", "private-draft", "draft", "private", "Rules are still under creator review.", "Rewards are not published.")],
      ["public-draft", this.eventRow("public-draft-event", "Public Draft Event", "public-draft", "draft", "public", "Draft rules", "Draft rewards")],
      ["unlisted-draft", this.eventRow("unlisted-draft-event", "Unlisted Draft Event", "unlisted-draft", "draft", "unlisted", "Unlisted draft rules", "Unlisted draft rewards")],
      ["unlisted-live", this.eventRow("unlisted-live-event", "Unlisted Live Event", "unlisted-live", "upcoming", "unlisted")],
      ["dzn-season-1", this.eventRow("private-demo-slug-event", "Private Demo Slug Event", "dzn-season-1", "upcoming", "private", "Private demo slug rules", "Private demo slug rewards")],
    ]);
    return events.get(slug) ?? null;
  }

  publicEventRows() {
    return ["public-live", "unlisted-live"].map((slug) => this.eventBySlug(slug));
  }

  ownerEventRows() {
    return ["public-live", "unlisted-live", "private-live", "private-draft", "public-draft", "unlisted-draft"].map((slug) => this.eventBySlug(slug));
  }

  eventHostRowsForUser(userId: string) {
    if (this.options.failHostInventory) throw new Error("Injected host inventory query failure.");
    return this.hosts
      .filter((host) => host.user_id === userId)
      .filter((host) => this.hostAuthorized(host))
      .map((host) => ({ ...host }));
  }

  eventHostByIdForUser(id: string, userId: string) {
    if (this.options.failHostInventory) throw new Error("Injected host inventory query failure.");
    const host = this.hosts.find((row) => row.id === id && row.user_id === userId);
    return host ? [{ ...host }] : [];
  }

  tableColumns(table: string) {
    if (table === "linked_servers") {
      this.linkedServerPragmaCalls += 1;
      return [...this.linkedServerColumns].map((name) => ({ name }));
    }
    if (table === "server_subscriptions") {
      this.serverSubscriptionPragmaCalls += 1;
      return [...this.serverSubscriptionColumns].map((name) => ({ name }));
    }
    const columns: Record<string, string[]> = {
      competitive_events: ["id", "name", "slug", "description", "category", "event_type", "status", "visibility", "starts_at", "ends_at", "created_at", "updated_at"],
      competitive_event_servers: ["event_id", "server_id", "score", "wins", "losses", "draws"],
      competitive_event_matches: ["event_id", "match_status"],
      competitive_event_activity: ["event_id", "server_id", "activity_type", "message", "created_at"],
    };
    return (columns[table] ?? []).map((name) => ({ name }));
  }

  addLinkedServerColumn(name: string) {
    this.linkedServerColumns.add(name);
  }

  hasLinkedServerColumn(name: string) {
    return this.linkedServerColumns.has(name);
  }

  private eventRow(id: string, name: string, slug: string, status: string, visibility: string, rules = "Public rules", rewards = "Public rewards") {
    return {
      id,
      name,
      slug,
      description: `${name} description.`,
      status,
      visibility,
      category: "deathmatch",
      event_type: "community_cup",
      premium_tier: "free",
      server_limit: 12,
      team_limit: 12,
      starts_at: null,
      ends_at: null,
      created_by: "creator-user",
      banner_url: null,
      rules,
      rewards,
      created_at: "2026-07-23T00:00:00.000Z",
      updated_at: "2026-07-23T00:00:00.000Z",
      registered_servers: 0,
      total_score: 0,
      match_count: 0,
    };
  }

  private hostRow(
    id: string,
    userId: string,
    guildId: string,
    name: string,
    status: string,
    visibility: string,
    mergedInto: string | null,
    category: string | null,
    planKey: string,
    subscriptionStatus: string,
    subscriptionRows: number,
  ) {
    const eligible = ["active", "trialing"].includes(subscriptionStatus) && ["pro", "premium", "network", "partner"].includes(planKey);
    return {
      id,
      user_id: userId,
      guild_id: guildId,
      public_slug: id,
      display_name: name,
      hostname: name,
      server_name: name,
      nitrado_service_name: name,
      server_type: category ? "DEATHMATCH" : null,
      server_mode: null,
      server_category: category,
      competitive_enabled: 0,
      verified_server: 1,
      event_mmr: 1000,
      season_points: 0,
      event_wins: 0,
      event_losses: 0,
      event_draws: 0,
      last_event_at: null,
      current_players: 2,
      max_players: 16,
      status,
      listing_visibility: visibility,
      merged_into_server_id: mergedInto,
      updated_at: "2026-07-23T00:00:00.000Z",
      subscription_row_count: subscriptionRows,
      eligible_subscription_count: eligible ? subscriptionRows : 0,
      plan_key: planKey,
      subscription_status: subscriptionStatus,
    };
  }

  private hostAuthorized(host: Record<string, unknown>) {
    const status = String(host.status ?? "pending").toLowerCase();
    const visibility = String(host.listing_visibility ?? "public").toLowerCase();
    return !["deleted", "merged", "archived"].includes(status)
      && !String(host.merged_into_server_id ?? "")
      && visibility !== "hidden"
      && Number(host.subscription_row_count ?? 0) === 1
      && Number(host.eligible_subscription_count ?? 0) === 1;
  }
}

class OwnerDraftReviewStatement {
  private values: unknown[] = [];

  constructor(private readonly db: OwnerDraftReviewDb, private readonly sql: string) {}

  bind(...values: unknown[]) {
    this.values = values;
    return this;
  }

  async first<T>() {
    if (/FROM sessions\s+JOIN users/i.test(this.sql)) {
      return this.db.sessionUser(String(this.values[0] ?? "")) as T | null;
    }
    if (/FROM server_subscriptions/i.test(this.sql)) {
      return null;
    }
    if (/FROM competitive_events/i.test(this.sql) && /competitive_events\.slug = \?/i.test(this.sql)) {
      return this.db.eventBySlug(String(this.values[0] ?? "")) as T | null;
    }
    if (/FROM competitive_events/i.test(this.sql) && /WHERE slug = \?/i.test(this.sql)) {
      return this.db.eventBySlug(String(this.values[0] ?? "")) as T | null;
    }
    return null;
  }

  async all<T>() {
    const pragmaMatch = this.sql.match(/PRAGMA table_info\(([^)]+)\)/i);
    if (pragmaMatch) {
      return { results: this.db.tableColumns(pragmaMatch[1]) as T[] };
    }
    if (/FROM competitive_events/i.test(this.sql) && /ORDER BY CASE status/i.test(this.sql)) {
      return { results: this.db.publicEventRows() as T[] };
    }
    if (/FROM competitive_events/i.test(this.sql) && /ORDER BY datetime\(COALESCE\(competitive_events\.updated_at/i.test(this.sql)) {
      return { results: this.db.ownerEventRows() as T[] };
    }
    if (/FROM linked_servers/i.test(this.sql) && /linked_servers\.id = \?/i.test(this.sql) && /linked_servers\.user_id = \?/i.test(this.sql)) {
      return { results: this.db.eventHostByIdForUser(String(this.values[0] ?? ""), String(this.values[1] ?? "")) as T[] };
    }
    if (/FROM linked_servers/i.test(this.sql) && /linked_servers\.user_id = \?/i.test(this.sql)) {
      return { results: this.db.eventHostRowsForUser(String(this.values[0] ?? "")) as T[] };
    }
    if (/FROM competitive_event_servers/i.test(this.sql) || /FROM competitive_event_matches/i.test(this.sql) || /FROM competitive_event_activity/i.test(this.sql)) {
      return { results: [] as T[] };
    }
    return { results: [] as T[] };
  }

  async run() {
    const linkedServerAlterMatch = this.sql.match(/ALTER\s+TABLE\s+linked_servers\s+ADD\s+COLUMN\s+([a-zA-Z_][a-zA-Z0-9_]*)/i);
    if (linkedServerAlterMatch) {
      this.db.addLinkedServerColumn(linkedServerAlterMatch[1]);
      this.db.linkedServerAlterStatements.push(this.sql);
      return { success: true };
    }
    return { success: true };
  }
}
