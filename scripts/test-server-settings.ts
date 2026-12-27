import { validateServerType } from "../functions/_lib/onboarding";
import { onboardingCategory } from "../functions/_lib/server-categories";
import { SERVER_CATEGORY_OPTIONS } from "../components/onboarding/server-category-options";
import { serverModeLabel } from "../lib/server-modes";
import "./test-public-server-directory-modes";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { listingPatch, sections, sectionUrl, selectedSection } from "../components/onboarding/settings-sections";

import {
  OWNER_SERVER_CATEGORIES,
  PUBLIC_LISTING_TAGS,
  categoryPolicyForPlan,
  normalizeOwnerServerCategory,
  normalizePublicTags,
  sanitizePublicDescription,
} from "../functions/_lib/server-settings";
import { parsePlayerLinkApprovalChannelInput } from "../functions/_lib/event-hub";

function source(path: string) {
  return readFileSync(path, "utf8");
}

function includesAll(file: string, snippets: string[]) {
  for (const snippet of snippets) {
    assert.equal(file.includes(snippet), true, `Expected source to include: ${snippet}`);
  }
}

assert.deepEqual(OWNER_SERVER_CATEGORIES.map((category) => category.value), ["pvp", "deathmatch", "pve", "pvp_pve", "survival"]);
for (const mode of SERVER_CATEGORY_OPTIONS) {
  assert.equal(validateServerType(mode.type), true);
  assert.equal(normalizeOwnerServerCategory(mode.label), mode.value);
  assert.deepEqual(onboardingCategory(mode.type, mode.value), { valid: true, category: mode.value });
}
assert.equal(serverModeLabel("SURVIVAL"), "Official Survival");
assert.equal(serverModeLabel("pvp_pve"), "PvP / PvE");
assert.equal(validateServerType("FAKE"), false);
assert.deepEqual(onboardingCategory("SURVIVAL", null), { valid: true, category: "survival" });
assert.equal(onboardingCategory("SURVIVAL", "pve").valid, false);
assert.equal(onboardingCategory("PVP", "survival").valid, false);
assert.equal(normalizeOwnerServerCategory("PvP Only"), "pvp");
assert.equal(normalizeOwnerServerCategory("Death Match"), "deathmatch");
assert.equal(normalizeOwnerServerCategory("PvE"), "pve");
assert.equal(normalizeOwnerServerCategory("Hybrid"), "pvp_pve");
assert.equal(normalizeOwnerServerCategory("hardcore"), null);

assert.equal(categoryPolicyForPlan("free", "active").cooldownDays, 30);
assert.equal(categoryPolicyForPlan("starter", "active").monthlyLimit, 1);
assert.equal(categoryPolicyForPlan("pro", "active").cooldownDays, 7);
assert.equal(categoryPolicyForPlan("premium", "active").monthlyLimit, 2);
assert.equal(categoryPolicyForPlan("partner", "trialing").monthlyLimit, 2);
assert.equal(categoryPolicyForPlan("pro", "canceled").cooldownDays, 30);

const validTags = normalizePublicTags(["KOS", "Modded", "Trader / Economy", "KOS"]);
assert.equal(validTags.ok, true);
if (validTags.ok) assert.deepEqual(validTags.value, ["KOS", "Modded", "Trader / Economy"]);
assert.equal(normalizePublicTags(PUBLIC_LISTING_TAGS.slice(0, 9)).ok, false);
assert.equal(normalizePublicTags(["Not A Real Tag"]).ok, false);

assert.equal(sanitizePublicDescription("<script>alert(1)</script> A clean public description for a DZN server listing that is long enough."), "A clean public description for a DZN server listing that is long enough.");
assert.equal(sanitizePublicDescription("javascript:alert(1) A clean public description for a DZN server listing that is long enough."), false);

assert.deepEqual(parsePlayerLinkApprovalChannelInput({}), { included: false, clearRequested: false, channelId: null, valid: true });
assert.deepEqual(parsePlayerLinkApprovalChannelInput({ playerLinkApprovalChannelId: "" }), { included: true, clearRequested: true, channelId: null, valid: true });
assert.deepEqual(parsePlayerLinkApprovalChannelInput({ playerLinkApprovalChannelId: "not-a-discord-id" }), { included: true, clearRequested: false, channelId: null, valid: false });
assert.deepEqual(parsePlayerLinkApprovalChannelInput({ playerLinkApprovalChannelId: "123456789012345678" }), { included: true, clearRequested: false, channelId: "123456789012345678", valid: true });

for (const path of [
  "app/dashboard/server-settings/page.tsx",
  "components/onboarding/server-settings-page.tsx",
  "components/onboarding/save-progress.tsx",
  "functions/api/servers/[serverId]/settings.ts",
  "functions/api/servers/[serverId]/settings/category.ts",
  "functions/api/servers/[serverId]/settings/tags.ts",
  "functions/api/servers/[serverId]/settings/listing.ts",
]) {
  assert.equal(existsSync(path), true, `Expected server settings file: ${path}`);
}

const migration = source("migrations/0041_owner_server_settings.sql");
includesAll(migration, [
  "category_cooldown_until",
  "category_effective_at",
  "listing_visibility TEXT DEFAULT 'public'",
  "CREATE TABLE IF NOT EXISTS server_category_change_events",
  "CREATE TABLE IF NOT EXISTS server_listing_change_events",
]);
assert.equal(/DROP\s+TABLE|DELETE\s+FROM|TRUNCATE|CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?player_stats|ALTER\s+TABLE\s+player_profiles/i.test(migration), false, "Server settings migration must be additive and must not touch player stats/profile tables.");

const eventHubMigration = source("migrations/0042_owner_event_hub.sql");
includesAll(eventHubMigration, [
  "CREATE TABLE IF NOT EXISTS server_discord_channel_settings",
  "channel_type TEXT NOT NULL",
  "default_event",
  "event_live_scoreboard",
  "event_results",
  "UNIQUE(linked_server_id, channel_type)",
]);
assert.equal(/DROP\s+TABLE|DELETE\s+FROM|TRUNCATE|CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?player_stats|ALTER\s+TABLE\s+player_profiles|TOKEN_ENCRYPTION_KEY|bot_access_token/i.test(eventHubMigration), false, "Event channel migration must be additive and must not touch player/token tables.");

const settingsLib = source("functions/_lib/server-settings.ts");
includesAll(settingsLib, [
  "Category cooldowns protect fair competition and cannot be bypassed by upgrading.",
  "linked_servers.nitrado_service_id = ?",
  "linked_servers.public_slug = ?",
  "resolvedLinkedServerId",
  "CATEGORY_COOLDOWN_ACTIVE",
  "CATEGORY_MONTHLY_LIMIT_REACHED",
  "CATEGORY_LOCKED_DURING_EVENT",
  "competitive_event_servers",
  "ctf_match_participants",
  "server_category_change_events",
  "server_listing_change_events",
  "rebuildPublicCacheForServer",
  "getSavedDiscordEventChannelSummaryForSettings",
  "discordEventChannels",
  "server_discord_channel_settings",
]);
assert.equal(settingsLib.includes("from \"./event-hub\""), false, "Base server settings must not import Event Hub or live Discord channel lookup.");
assert.equal(settingsLib.includes("TOKEN_ENCRYPTION_KEY"), false, "Server settings must not touch token encryption.");
assert.equal(settingsLib.includes("SELECT linked_servers.*"), false, "Server settings must select only its contract fields so wide production schemas cannot exceed D1 result-column limits.");

const settingsRoute = source("functions/api/servers/[serverId]/settings.ts");
includesAll(settingsRoute, ["onRequestGet", "onRequestPatch", "NOT_AUTHENTICATED", "import(\"../../../_lib/server-settings\")", "SETTINGS_UNAVAILABLE", "requestId"]);
const categoryRoute = source("functions/api/servers/[serverId]/settings/category.ts");
includesAll(categoryRoute, ["onRequestPost", "NOT_AUTHENTICATED", "import(\"../../../../_lib/server-settings\")", "SETTINGS_UNAVAILABLE"]);
const tagsRoute = source("functions/api/servers/[serverId]/settings/tags.ts");
includesAll(tagsRoute, ["onRequestPost", "NOT_AUTHENTICATED", "import(\"../../../../_lib/server-settings\")", "SETTINGS_UNAVAILABLE"]);
const listingRoute = source("functions/api/servers/[serverId]/settings/listing.ts");
includesAll(listingRoute, ["onRequestPost", "NOT_AUTHENTICATED", "import(\"../../../../_lib/server-settings\")", "SETTINGS_UNAVAILABLE"]);
const discordChannelsRoute = source("functions/api/servers/[serverId]/settings/discord-channels/index.ts");
includesAll(discordChannelsRoute, ["onRequestPost", "NOT_AUTHENTICATED", "import(\"../../../../../_lib/event-hub\")", "SETTINGS_UNAVAILABLE", "requestId"]);
const discordChannelsTestRoute = source("functions/api/servers/[serverId]/settings/discord-channels/test.ts");
includesAll(discordChannelsTestRoute, ["onRequestPost", "NOT_AUTHENTICATED", "import(\"../../../../../_lib/event-hub\")", "DISCORD_TEST_MESSAGE_FAILED", "requestId"]);
const discordChannelListRoute = source("functions/api/servers/[serverId]/discord/channels.ts");
includesAll(discordChannelListRoute, ["onRequestGet", "NOT_AUTHENTICATED", "import(\"../../../../_lib/event-hub\")", "DISCORD_CHANNELS_UNAVAILABLE", "status: 200"]);

const dashboard = source("components/onboarding/dashboard.tsx");
includesAll(dashboard, [
  "serverSettingsHref(server.id",
  "/dashboard/server-settings",
  "/dashboard/events",
  "Link href=\"/setup\"",
  "Set Category",
  "Open Event Hub",
]);
assert.equal(/Server Settings[\s\S]{0,120}href="\/setup"/.test(dashboard), false, "Dashboard Server Settings buttons must not route to setup.");

const settingsUi = source("components/onboarding/server-settings-page.tsx");
const outpost = source("components/onboarding/settings-outpost.tsx");
const settingsStyles = source("components/onboarding/server-settings.module.css");
includesAll(settingsUi, ["<SettingsOutpost />", "styles.slots", "data-section={section}"]);
includesAll(outpost, ["prefers-reduced-motion: reduce", "saveData", "document.hidden", "muted loop playsInline", "visibilitychange"]);
includesAll(settingsStyles, ["@media (prefers-reduced-motion: reduce)", "@keyframes arrive", ".panels .stack"]);
for (const [name, maxBytes] of [["patrol.mp4", 1_500_000], ["patrol-small.mp4", 650_000], ["patrol.webp", 100_000]] as const) {
  const file = `/media/settings/${name}`;
  assert.ok(outpost.includes(file));
  const bytes = readFileSync(`public${file}`);
  assert.ok(bytes.length > 0 && bytes.length <= maxBytes, `Check settings media budget for ${file}`);
  if (name.endsWith(".mp4")) {
    assert.equal(bytes.toString("ascii", 4, 8), "ftyp");
    assert.ok(bytes.indexOf("moov") > 0 && bytes.indexOf("moov") < bytes.indexOf("mdat"), "The loop should start before the entire download.");
  }
}

const directLink = new URL("https://example.org/dashboard/server-settings?serverId=a&focus=category");
assert.equal(selectedSection(directLink), "category");
directLink.hash = "#discord-event-channels";
assert.equal(selectedSection(directLink), "discord-event-channels");
for (const key of [...sections, null]) {
  const url = sectionUrl(directLink, "server & 2", key);
  assert.equal(selectedSection(url), key);
  assert.equal(url.searchParams.get("serverId"), "server & 2");
  assert.equal(url.searchParams.has("focus"), false);
  assert.equal(url.pathname, directLink.pathname);
}
assert.equal(selectedSection(new URL("https://example.org/#unknown")), null);

const drafts = {
  description: "A community server with a long-running survival league.",
  visibility: "hidden" as const,
  advertBannerUrl: "", advertBannerAlt: "", ownerAnnouncement: "Survive",
  freshWipePromo: "", discordEmbedBannerUrl: "", discordEmbedAccentColor: "#112233",
};
const pro = { canUseCustomBanner: true, canUseOwnerAnnouncement: true, canUseProDiscordEmbeds: true };
for (const plan of [undefined, pro]) {
  assert.deepEqual(listingPatch("description", drafts, plan), { description: drafts.description });
  assert.deepEqual(listingPatch("visibility", drafts, plan), { visibility: "hidden" });
}
assert.deepEqual(listingPatch("proAdvert", drafts), {});
assert.deepEqual(listingPatch("proAdvert", drafts, { ...pro, canUseOwnerAnnouncement: false, canUseProDiscordEmbeds: false }),
  { advertBannerUrl: "", advertBannerAlt: "" });
assert.deepEqual(listingPatch("proAdvert", drafts, pro), {
  advertBannerUrl: "", advertBannerAlt: "", ownerAnnouncement: "Survive",
  freshWipePromo: "", discordEmbedBannerUrl: "", discordEmbedAccentColor: "#112233",
});

includesAll(settingsUi, [
  "Manage how your server appears across DZN",
  "Open Setup Page",
  "View Public Page",
  "Discord Event Channel",
  "Choose where DZN should post event updates for this server.",
  "Primary Event Channel",
  "Recommended. DZN will use this channel for all event announcements, live scoreboards, and final results unless you choose advanced channels below.",
  "Advanced channel routing",
  "Optional. Send announcements, live scoreboards, and results to different channels.",
  "Announcement Channel Optional",
  "Live Scoreboard Channel Optional",
  "Results Channel Optional",
  "Uses Primary Event Channel",
  "Refresh Discord Channels",
  "discordChannelHelpCopy",
  "Discord channels could not be loaded right now. Retry in a moment.",
  "readApiResponse",
  "settingsReloadNonce",
  "settings && !selectedServer",
  "Safe debug details",
  "status: {loadError.status",
  "requestId: {loadError.requestId",
  "void refreshDiscordEventChannels(serverId, false)",
  "Save Discord Event Channel",
  "Save Discord Event Channels",
  "Send Test Event Message",
  "Checking channel permissions...",
  "Saving Discord event channel...",
  "Refreshing channel status...",
  "Discord event channel saved.",
  "Saving Category...",
  "Saving Tags...",
  "Saving Description...",
  "Saving Visibility...",
  "SaveProgressButton",
  "useSaveProgress",
  "View Channel, Send Messages, Embed Links, Read Message History",
  "Change server category?",
  "Hidden servers keep ADM sync running",
  "Category cooldowns protect fair competition",
]);
assert.equal(settingsUi.includes("Default Event Channel"), false, "Owner UI must use Primary Event Channel instead of Default Event Channel.");
assert.equal(settingsUi.includes("Live Event Scoreboard Channel"), false, "Owner UI should use Live Scoreboard Channel Optional.");
assert.equal(settingsUi.includes("window.location.reload"), false, "Server Settings saves must soft-refresh without a full browser reload.");

const saveProgressUi = source("components/onboarding/save-progress.tsx");
includesAll(saveProgressUi, [
  "SaveProgressStatus",
  "idle",
  "validating",
  "saving",
  "refreshing",
  "saved",
  "failed",
  "aria-busy",
  "aria-live=\"polite\"",
  "100",
  "Retry Save",
]);

for (const publicFile of ["functions/api/public/servers.ts", "functions/api/public/home-stats.ts"]) {
  const file = source(publicFile);
  assert.equal(file.includes("listing_visibility"), true, `${publicFile} should respect hidden public listings.`);
}
