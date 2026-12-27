import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { bracketChampion, eventUrl } from "../components/events/competition-view";
import type { EventMatch } from "../components/events/event-data";
import { Miniflare } from "miniflare";

import {
  getEventDetailPayload,
  getEventsListPayload,
  getLiveEventFeedPayload,
  getServerEventsProfilePayload,
  hasQualifyingFullEventSubscription,
  resolveEventStatusFilter,
} from "../functions/_lib/events";
import { buildChallengePhaseTemplates, renderEventProgressBar, resolveAdmEligibilityEvidence } from "../functions/_lib/event-hub";
import { assertSameServerCategory, categoryMismatchPayload, normalizeServerCategory } from "../functions/_lib/server-categories";
import type { Env } from "../functions/_lib/types";

function source(path: string) {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

function includesAll(file: string, snippets: string[]) {
  for (const snippet of snippets) {
    assert.equal(file.includes(snippet), true, `Expected source to include: ${snippet}`);
  }
}

function assertActivityPayload(payload: unknown, message: string): asserts payload is { source: string; activity: unknown[] } {
  if (typeof payload !== "object" || payload === null) throw new Error(message);
  if (!("source" in payload) || !("activity" in payload) || !Array.isArray(payload.activity)) throw new Error(message);
}

function assertEventNotFoundPayload(payload: unknown, message: string): asserts payload is { status: number; errorCode: string } {
  if (typeof payload !== "object" || payload === null) throw new Error(message);
  if (!("status" in payload) || !("errorCode" in payload)) throw new Error(message);
}

function assertServerProfilePayload(payload: unknown, message: string): asserts payload is { source: string; server: { server_id: string } } {
  if (typeof payload !== "object" || payload === null) throw new Error(message);
  if (!("source" in payload) || !("server" in payload) || typeof payload.server !== "object" || payload.server === null || !("server_id" in payload.server)) throw new Error(message);
}

function assertEventDetailPayload(payload: unknown, message: string): asserts payload is {
  source: string;
  registered_servers: Array<{ server_id: string; guild_icon_url?: string | null }>;
} {
  if (typeof payload !== "object" || payload === null) throw new Error(message);
  if (!("source" in payload) || !("registered_servers" in payload) || !Array.isArray(payload.registered_servers)) throw new Error(message);
}

assert.equal(assertSameServerCategory({ server_category: "survival" }, { server_type: "Official Survival" }), "survival");
assert.throws(() => assertSameServerCategory({ server_category: "survival" }, { category: "pve" }), /same category/i);
assert.throws(() => assertSameServerCategory({ server_category: "survival" }, { category: "pvp_pve" }), /same category/i);
assert.equal(buildChallengePhaseTemplates("survival", "survival_challenge")[0].metricType, "player_activity_time");
assert.equal(normalizeServerCategory("DM"), "deathmatch");
assert.equal(normalizeServerCategory("PvP Only"), "pvp");
assert.equal(normalizeServerCategory("PvE Only"), "pve");
assert.equal(normalizeServerCategory("PvP/PvE"), "pvp_pve");
assert.equal(normalizeServerCategory("Faction Wars"), "faction_wars");

assert.equal(assertSameServerCategory({ server_category: "deathmatch" }, { category: "DM" }), "deathmatch");
assert.equal(assertSameServerCategory({ server_category: "PvP Only" }, { category: "pvp" }), "pvp");
assert.throws(() => assertSameServerCategory({ server_category: "deathmatch" }, { category: "pvp" }), /same category/i);
assert.throws(() => assertSameServerCategory({ server_category: "pvp" }, { category: "pve" }), /same category/i);
assert.throws(() => assertSameServerCategory({ server_category: "roleplay" }, { category: "hardcore" }), /same category/i);
assert.deepEqual(categoryMismatchPayload(), {
  ok: false,
  error: "CATEGORY_MISMATCH",
  message: "Only servers in the same category can compete in this event.",
});
assert.deepEqual(resolveAdmEligibilityEvidence({
  latest_adm_file: "server.ADM",
  last_processed_file: null,
  last_successful_import_at: "2026-09-28T08:00:00.000Z",
  last_sync_status: "adm_file_unreadable",
}, null), {
  ready: false,
  latestAdmFile: "server.ADM",
  lastProcessedFile: null,
  lastSuccessfulImportAt: null,
  status: "adm_file_unreadable",
}, "A failed ADM attempt must not unlock event entry.");
assert.equal(resolveAdmEligibilityEvidence(null, {
  status: "queued",
  completed_at: null,
  updated_at: "2026-09-28T08:00:00.000Z",
}).ready, false, "A queued scheduled ADM job must not unlock event entry.");
assert.equal(resolveAdmEligibilityEvidence(null, {
  status: "failed",
  completed_at: null,
  updated_at: "2026-09-28T08:00:00.000Z",
}).ready, false, "A failed scheduled ADM job must not unlock event entry.");
assert.equal(resolveAdmEligibilityEvidence({
  latest_adm_file: "server.ADM",
  last_processed_file: "server.ADM",
  last_successful_import_at: "2026-09-28T08:00:00.000Z",
  last_sync_status: "no_new_lines",
}, null).ready, true, "A successful ADM sync state must unlock event entry.");
assert.equal(resolveAdmEligibilityEvidence(null, {
  status: "completed_with_warnings",
  completed_at: "2026-09-28T08:00:00.000Z",
  updated_at: "2026-09-28T08:00:00.000Z",
}).ready, true, "A completed scheduled ADM import must unlock event entry.");
assert.deepEqual(resolveAdmEligibilityEvidence({
  latest_adm_file: "server.ADM",
  last_processed_file: "server.ADM",
  last_successful_import_at: "2026-09-28T08:05:00.000Z",
  last_sync_status: "caught_up_waiting_for_growth",
}, null, {
  completed_at: "2026-09-28T08:00:00.000Z",
}), {
  ready: true,
  latestAdmFile: "server.ADM",
  lastProcessedFile: "server.ADM",
  lastSuccessfulImportAt: "2026-09-28T08:00:00.000Z",
  status: "caught_up_waiting_for_growth",
}, "Durable completed file evidence must preserve readiness after a caught-up scheduler transition.");
assert.equal(resolveAdmEligibilityEvidence({
  latest_adm_file: "server.ADM",
  last_processed_file: "server.ADM",
  last_successful_import_at: "2026-09-28T08:10:00.000Z",
  last_sync_status: "adm_import_job_queued",
}, {
  status: "queued",
  completed_at: null,
  updated_at: "2026-09-28T08:10:00.000Z",
}, {
  completed_at: "2026-09-28T08:00:00.000Z",
}).ready, true, "Retained file completion evidence must preserve readiness while a grown tail is queued.");
assert.deepEqual(resolveEventStatusFilter("upcoming"), ["upcoming", "registration_open", "standby"]);
assert.deepEqual(resolveEventStatusFilter("active"), ["live"]);
assert.deepEqual(resolveEventStatusFilter("completed"), ["ended"]);
assert.equal(hasQualifyingFullEventSubscription([
  { plan_key: "premium", status: "canceled" },
  { plan_key: "pro", status: "active" },
]), true, "Any active qualifying owner subscription must unlock full event detail even when an inactive legacy plan also exists.");
assert.equal(hasQualifyingFullEventSubscription([
  { plan_key: "premium", status: "canceled" },
  { plan_key: "starter", status: "active" },
]), false, "Inactive legacy plans and active Starter subscriptions must not unlock full event detail.");

const migration = source("migrations/0032_events_competitive_ecosystem.sql");
includesAll(migration, [
  "ALTER TABLE linked_servers ADD COLUMN server_category TEXT",
  "competitive_enabled",
  "CREATE TABLE IF NOT EXISTS competitive_events",
  "CREATE TABLE IF NOT EXISTS competitive_event_servers",
  "CREATE TABLE IF NOT EXISTS competitive_event_matches",
  "CREATE TABLE IF NOT EXISTS competitive_event_activity",
  "CREATE TABLE IF NOT EXISTS competitive_seasons",
  "CREATE TABLE IF NOT EXISTS competitive_season_standings",
  "idx_competitive_events_category",
  "idx_competitive_event_matches_category",
]);
assert.equal(/DROP\s+TABLE|DELETE\s+FROM|TRUNCATE|ALTER\s+TABLE\s+player_profiles|CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+player_stats/i.test(migration), false, "Events migration must be additive and must not create a duplicate player_stats table.");

const eventHubMigration = source("migrations/0042_owner_event_hub.sql");
includesAll(eventHubMigration, [
  "CREATE TABLE IF NOT EXISTS server_discord_channel_settings",
  "UNIQUE(linked_server_id, channel_type)",
  "CREATE TABLE IF NOT EXISTS server_event_entries",
  "CREATE TABLE IF NOT EXISTS event_matchups",
  "CREATE TABLE IF NOT EXISTS event_challenge_phases",
  "CREATE TABLE IF NOT EXISTS event_phase_scores",
  "CREATE TABLE IF NOT EXISTS event_cooldowns",
  "CREATE TABLE IF NOT EXISTS event_discord_messages",
  "CREATE TABLE IF NOT EXISTS event_reports",
  "requires_discord_posting",
  "scoring_rules_json",
]);
assert.equal(/DROP\s+TABLE|DELETE\s+FROM|TRUNCATE|ALTER\s+TABLE\s+player_profiles|CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?player_stats|TOKEN_ENCRYPTION_KEY|DISCORD_BOT_TOKEN/i.test(eventHubMigration), false, "Event Hub migration must be additive and must not touch profiles/player_stats/secrets.");

const eventsLib = source("functions/_lib/events.ts");
includesAll(eventsLib, [
  "ensureCompetitiveEventsSchema",
  "createCompetitiveEvent",
  "joinCompetitiveEvent",
  "createCategorySafeMatchmaking",
  "normalizeServerCategory",
  "categoryMismatchPayload",
  "serverHasEventEntitlement",
  "FULL_EVENT_PLANS",
  "options.full === true && entitlement",
  "Math.min(sanitizeLimit(options.limit, 10, 24), 10)",
  "resolveEventStatusFilter",
  "NO_CATEGORY",
  "Set your server category before joining events.",
  "Set your server category before creating events.",
  "Event creation is a Pro feature.",
  "Only same-category servers can register.",
  "assertSameServerCategory(primary, opponent)",
  "sanitizePlainText",
  "makeUniqueEventSlug",
]);

const joinRoute = source("functions/api/events/[slug]/join.ts");
includesAll(joinRoute, ["joinCompetitiveEvent", "readJson<JoinBody>", "server_id"]);
const serverSettingsRoute = source("functions/api/servers/[serverId]/settings.ts");
includesAll(serverSettingsRoute, ["readOwnerServerSettings", "updateServerCategory", "server_category", "NOT_AUTHENTICATED"]);
const serverSettingsPolicy = source("functions/_lib/server-settings.ts");
includesAll(serverSettingsPolicy, ["normalizeOwnerServerCategory", "CATEGORY_INVALID", "CATEGORY_COOLDOWN_ACTIVE", "CATEGORY_LOCKED_DURING_EVENT", "You do not have access to this server."]);
const matchmakingRoute = source("functions/api/events/matchmaking.ts");
includesAll(matchmakingRoute, ["createCategorySafeMatchmaking", "opponent_server_id", "event_slug"]);
const eventsRoute = source("functions/api/events.ts");
includesAll(eventsRoute, ["getEventsListPayload", "full", "category", "status", "type"]);
const eventCreateRoute = source("functions/api/events/create.ts");
includesAll(eventCreateRoute, ["createCompetitiveEvent", "requirePlatformCreatorEventAdmin", "hosting_server_id"]);
const eventCreateHandler = eventCreateRoute.slice(eventCreateRoute.indexOf("export const onRequest"));
assert.equal(eventCreateHandler.indexOf("requirePlatformCreatorEventAdmin") < eventCreateHandler.indexOf("readJson"), true, "Legacy event create API must authorize before reading the request body.");

const eventHubLib = source("functions/_lib/event-hub.ts");
includesAll(eventHubLib, [
  "ensureEventHubSchema",
  "validateOwnerEventHubReadSchema",
  "server_discord_channel_settings",
  "getOwnerEventHub",
  "enterOwnerEvent",
  "leaveOwnerEvent",
  "listOwnerDiscordEventChannels",
  "saveOwnerDiscordEventChannels",
  "testOwnerDiscordEventChannel",
  "processDueEventScoring",
  "buildChallengePhaseTemplates",
  "event_live_scoreboard",
  "event_results",
  "View Channel",
  "Send Messages",
  "Embed Links",
  "Read Message History",
  "DISCORD_EVENT_CHANNEL_REQUIRED",
  "Choose a Primary Event Channel before entering events that require Discord updates.",
  "hasUsablePrimaryEventChannel",
  "findUsableEventChannel(context.channels, \"default_event\")",
  "discordRoutingAdvanced",
  "DZN will post event announcements, live scoreboards, and final results here unless advanced routing is configured.",
  "Advanced routing is enabled for this server.",
  "CATEGORY_MISMATCH",
  "PLAN_REQUIRED",
  "ADM_SYNC_REQUIRED",
  "pvp_headshot_count",
  "build_score",
  "event_phase_scores",
  "event_discord_messages",
  "message_id",
  "last_payload_hash",
  "Scored automatically from DZN ADM Sync. Updates every 5 minutes.",
]);
const ownerEventHubReadBlock = eventHubLib.slice(eventHubLib.indexOf("export async function getOwnerEventHub"), eventHubLib.indexOf("export async function enterOwnerEvent"));
assert.equal(ownerEventHubReadBlock.includes("validateOwnerEventHubReadSchema"), true, "Owner Event Hub reads must validate schema without mutating it.");
assert.equal(ownerEventHubReadBlock.includes("ensureEventHubSchema"), false, "Owner Event Hub GET must not run schema DDL.");
assert.equal(eventHubLib.includes('adm_sync_state: ["linked_server_id", "latest_adm_file", "last_processed_file", "last_sync_at", "last_sync_status"]'), true, "Event Hub readiness must validate the established ADM sync timestamp column.");
assert.equal(eventHubLib.includes('adm_import_jobs: ["server_id", "source", "status", "completed_at", "created_at", "updated_at"]'), true, "Event Hub readiness must validate the established ADM import server key.");
assert.equal(eventHubLib.includes('adm_sync_file_state: ["linked_server_id", "processed_at", "completed_at"]'), true, "Event Hub readiness must validate durable ADM file completion evidence.");
assert.equal(eventHubLib.includes("AND (completed_at IS NOT NULL OR processed_at IS NOT NULL)"), true, "Event Hub must preserve completed file evidence while a grown tail is queued.");
assert.equal(eventHubLib.includes("last_sync_at AS last_successful_import_at"), true, "Event Hub should expose the established ADM sync timestamp through its response contract.");
assert.equal(eventHubLib.includes("FROM adm_import_jobs\n       WHERE server_id = ?"), true, "Event Hub should query scheduled ADM jobs by the established server key.");
assert.equal(eventHubLib.includes("AND status IN ('completed', 'completed_with_warnings')"), true, "Event Hub should only accept completed scheduled ADM jobs as readiness evidence.");
assert.equal(eventHubLib.includes("fetchNitrado"), false, "Event scoring must not read Nitrado directly.");
assert.equal(eventHubLib.includes("TOKEN_ENCRYPTION_KEY"), false, "Event Hub must not touch Nitrado token encryption.");
assert.equal(eventHubLib.includes("SELECT linked_servers.*"), false, "Event Hub owner reads must not exceed D1 result limits by selecting the wide linked_servers row.");
includesAll(eventHubLib, [
  "SELECT linked_servers.id,",
  "linked_servers.nitrado_service_id,",
  "linked_servers.current_players,",
  "linked_servers.max_players,",
]);

const ownerEventsRoute = source("functions/api/servers/[serverId]/events.ts");
includesAll(ownerEventsRoute, ["getOwnerEventHub", "NOT_AUTHENTICATED", "status: 401"]);
const enterRoute = source("functions/api/servers/[serverId]/events/[eventId]/enter.ts");
includesAll(enterRoute, ["enterOwnerEvent", "NOT_AUTHENTICATED", "status: 401"]);
const leaveRoute = source("functions/api/servers/[serverId]/events/[eventId]/leave.ts");
includesAll(leaveRoute, ["leaveOwnerEvent", "NOT_AUTHENTICATED", "status: 401"]);
const discordListRoute = source("functions/api/servers/[serverId]/discord/channels.ts");
includesAll(discordListRoute, ["listOwnerDiscordEventChannels", "NOT_AUTHENTICATED", "status: 401"]);
const discordSaveRoute = source("functions/api/servers/[serverId]/settings/discord-channels/index.ts");
includesAll(discordSaveRoute, ["saveOwnerDiscordEventChannels", "NOT_AUTHENTICATED", "status: 401"]);
const discordTestRoute = source("functions/api/servers/[serverId]/settings/discord-channels/test.ts");
includesAll(discordTestRoute, ["testOwnerDiscordEventChannel", "NOT_AUTHENTICATED", "status: 401"]);

const eventHubUi = source("components/onboarding/event-hub-page.tsx");
includesAll(eventHubUi, [
  "Event Hub",
  "Scoring is handled automatically from ADM sync.",
  "Available",
  "Entered",
  "Live",
  "Brackets",
  "Results",
  "Locked",
  "Choose Channel",
  "Enter Event",
  "Validating eligibility",
  "Entering event",
  "Refreshing entry",
  "Server entered. DZN will score this event automatically from ADM sync.",
  "Leave Event",
  "Validating event entry",
  "Leaving event",
  "Refreshing event entries",
  "Event entry removed.",
  "SaveProgressButton",
  "readApiResponse",
  "No eligible events right now",
  "View Public Event",
]);
assert.equal(eventHubUi.includes("window.location.reload"), false, "Event Hub actions must soft-refresh without a full browser reload.");
const appEventHubRoute = source("app/dashboard/events/page.tsx");
includesAll(appEventHubRoute, ["EventHubPage"]);
const workerSource = source("workers/adm-sync-worker.ts");
includesAll(workerSource, ["processDueEventScoring", "runEventScoring", "maxPhases: 4", "maxDiscordMessages: 8"]);

for (const route of [
  "app/events/page.tsx",
  "app/events/create/page.tsx",
  "app/events/tournaments/page.tsx",
  "app/events/[slug]/page.tsx",
  "app/events/[slug]/bracket/page.tsx",
  "app/events/challenges/page.tsx",
  "app/servers/[slug]/events/page.tsx",
]) {
  assert.equal(existsSync(route), true, `Expected route to exist: ${route}`);
}

for (const component of [
  "EventHero",
  "TournamentCard",
  "LiveBattleCard",
  "BracketView",
  "LeaderboardTeaser",
  "SeasonBanner",
  "ServerEventProfile",
  "LiveActivityFeed",
  "EventStatusBadge",
  "ServerCategoryBadge",
  "EventFilterPanel",
  "PremiumLockedCard",
  "CountdownTimer",
  "TournamentTable",
  "ChallengeBattleCard",
]) {
  assert.equal(existsSync(`components/events/${component}.tsx`), true, `Expected reusable component ${component}.tsx`);
}

const final: EventMatch = {
  id: "f", event_id: "cup", round_number: 3, match_status: "completed", category: "pvp", category_label: "PvP",
  left_score: 3, right_score: 1, starts_at: null, ends_at: null, winner_server_id: "a", winner_name: "A",
  left_server: { server_id: "a", server_name: "A", public_slug: null, guild_icon_url: null },
  right_server: { server_id: "b", server_name: "B", public_slug: null, guild_icon_url: null },
};
assert.equal(bracketChampion([{ ...final, round_number: 1 }, { ...final, round_number: 2 }]), null);
assert.equal(bracketChampion([{ ...final, match_status: "live" }]), null);
assert.equal(bracketChampion([{ ...final, winner_server_id: "unrelated" }]), null);
assert.equal(bracketChampion([final, final]), null);
assert.equal(bracketChampion([{ ...final, round_number: 2 }, final]), "A");
assert.equal(eventUrl("new-cup"), "/events/tournaments?event=new-cup");
assert.equal(eventUrl("new-cup", true), "/events/tournaments?event=new-cup&view=bracket");
assert.equal(eventUrl("cup&view=bracket"), "/events/tournaments?event=cup%26view%3Dbracket");
const film = source("components/events/CompetitionFilm.tsx");
includesAll(film, ["prefers-reduced-motion", "saveData", "IntersectionObserver", "visibilitychange", "/media/competition-centre/knockout.mp4", "fictional servers", "<figure", "loop muted playsInline", "/media/competition-centre/knockout.webp"]);
assert.doesNotMatch(film, /feature-artwork\/events/, "The competition bracket must use its own art, separate from the homepage face-off.");
const knockoutFilm = readFileSync("public/media/competition-centre/knockout.mp4");
assert.equal(knockoutFilm.toString("ascii", 4, 8), "ftyp");
assert.ok(knockoutFilm.indexOf("moov") > 0 && knockoutFilm.indexOf("moov") < knockoutFilm.indexOf("mdat"));
assert.equal(readFileSync("public/media/competition-centre/knockout.webp").toString("ascii", 8, 12), "WEBP");
assert.doesNotMatch(film, /<button|<dialog|showModal\(|\bcontrols\b|Pause background|Play background/);
assert.doesNotMatch(source("components/events/EventHero.tsx"), /Bracket preview|<BracketFilm/);
const detailUi = source("components/events/events-platform.tsx");
assert.match(detailUi, /<BracketFilm \/>/);
includesAll(detailUi, [
  "SAME CATEGORY ONLY",
  "Cross-server matching is a Pro platform feature.",
  "EventCreatePage",
  "OFFICIAL EVENTS",
  "Official DZN events are creator-managed",
  "/events/suggest",
  "eventMatchesStatusFilter",
  "Competition Centre beta",
  "no verified event is published yet",
  "Deathmatch can only fight Deathmatch",
  "ServerCategoryBadge",
  "CompetitionCentreLaunchPanel",
  "ChallengeLaunchPreview",
]);
assert.equal(detailUi.includes("Pandora DayZ"), false, "Competition pages must not retain invented fallback communities.");
assert.equal(detailUi.includes("Nuke Town"), false, "Competition pages must not retain invented fallback scorecards.");
assert.equal(source("components/events/EventHero.tsx").includes('href="/events/suggest"'), true, "Public Events CTA must route to the suggestion board.");
assert.equal(source("components/events/EventTabs.tsx").includes("/events/tournaments?status=active"), true, "Active tab must use the active status alias.");
assert.equal(source("functions/_lib/events.ts").includes("Pandora DayZ"), false, "The public events API must not fabricate named fallback communities.");
assert.equal(source("functions/_lib/events.ts").includes("Nuke Town"), false, "The public events API must not fabricate fallback brackets.");
assert.equal(source("components/events/ChallengeBattleCard.tsx").includes("Cross-server matching is a Pro platform feature."), false, "Challenge cards should not repeat the full Pro lock sentence.");
assert.equal(source("components/events/PremiumLockedCard.tsx").includes("PRO FEATURE"), true);
assert.equal(source("components/events/LeaderboardTeaser.tsx").includes("TOP 10 MASTER TEASER"), true);

assert.equal(existsSync("functions/api/servers/[serverId]/ctf/dashboard.ts"), true, "Existing CTF dashboard route must still exist.");
assert.equal(existsSync("functions/api/servers/[serverId]/ctf/matchmaking.ts"), true, "Existing CTF matchmaking route must still exist.");
assert.equal(source("functions/api/leaderboards.ts").includes("./public/leaderboards"), true, "Existing /api/leaderboards alias must still work.");
const siteHeaderSource = source("components/site-header.tsx");
const starterHeaderBlock = siteHeaderSource.slice(
  siteHeaderSource.indexOf("const starterHeaderLinks"),
  siteHeaderSource.indexOf("const proHeaderLinks"),
);
const proHeaderBlock = siteHeaderSource.slice(
  siteHeaderSource.indexOf("const proHeaderLinks"),
  siteHeaderSource.indexOf("let pageHeaderAuthState"),
);
assert.equal(starterHeaderBlock.includes('href: "/events"'), true, "Starter top nav Events link must open the Events Hub.");
assert.equal(proHeaderBlock.includes('href: "/events"'), true, "Pro top nav Events link must open the Events Hub.");
assert.equal(source("components/onboarding/dashboard.tsx").includes("Set your server category to join events and matchmaking."), false, "Dashboard must not render the global category banner.");
assert.equal(source("components/onboarding/dashboard.tsx").includes("Set your server category to enter category-matched events."), true, "Dashboard Event Hub must keep the contextual category warning.");
assert.equal(source("components/onboarding/dashboard.tsx").includes('href="/events/suggest"'), true, "Dashboard must send server owners to the public-safe suggestion board.");
assert.equal(source("components/onboarding/dashboard.tsx").includes("Open Event Hub"), true, "Dashboard must expose owner Event Hub.");
assert.equal(source("components/onboarding/dashboard.tsx").includes("/dashboard/events"), true, "Dashboard Events link must open the owner Event Hub.");
assert.equal(source("components/onboarding/setup-wizard.tsx").includes("Server Category"), true, "Onboarding must expose server category selection.");

void main();

async function main() {
  const teaserPayload = await getEventsListPayload({} as Env, null, { full: true, limit: 50 });
  assert.equal(teaserPayload.source, "display_fallback", "An unavailable event store must return the public beta empty state.");
  assert.deepEqual(teaserPayload.events, [], "An unavailable event store must not invent competitions.");
  assert.deepEqual(teaserPayload.summary, {
    active_events: 0,
    upcoming_events: 0,
    completed_events: 0,
    registered_servers: 0,
    total_participants: 0,
  }, "The public beta empty state must have zero verified totals.");
  assert.equal(teaserPayload.teaserMode, true, "Unauthenticated full=true must stay in teaser mode.");
  assert.equal(teaserPayload.events.length <= 10, true, "Teaser events must be capped to top 10.");
  const upcomingPayload = await getEventsListPayload({} as Env, null, { status: "upcoming", limit: 50 });
  assert.equal(upcomingPayload.events.every((event) => ["upcoming", "registration_open", "standby"].includes(event.status)), true, "Upcoming filter must hide live events.");
  const activePayload = await getEventsListPayload({} as Env, null, { status: "active", limit: 50 });
  assert.equal(activePayload.events.every((event) => event.status === "live"), true, "Active filter must only show live events.");
  const unavailableFeed = await getLiveEventFeedPayload({} as Env);
  assertActivityPayload(unavailableFeed, "An unavailable event store must return an activity payload.");
  assert.equal(unavailableFeed.source, "display_fallback", "An unavailable event store must expose an empty activity feed.");
  assert.deepEqual(unavailableFeed.activity, [], "An unavailable event store must not fabricate activity.");
  const unavailableDetail = await getEventDetailPayload({} as Env, null, "missing-event");
  assertEventNotFoundPayload(unavailableDetail, "A missing event must return an event-not-found payload.");
  assert.equal(unavailableDetail.status, 404, "A missing event must remain a not-found response when event storage is unavailable.");
  assert.equal(unavailableDetail.errorCode, "EVENT_NOT_FOUND");
  const unavailableServerProfile = await getServerEventsProfilePayload({} as Env, "missing-server", null);
  assertServerProfilePayload(unavailableServerProfile, "An unavailable event store must return a neutral server-profile payload.");
  assert.equal(unavailableServerProfile.source, "display_fallback", "An unavailable event store must return the server-profile beta state.");
  assert.equal(unavailableServerProfile.server.server_id, "missing-server");
  assert.equal(buildChallengePhaseTemplates("pvp_pve", "capture_the_flag").length, 6, "72h PvP/PvE CTF should create six phase templates.");
  assert.equal(buildChallengePhaseTemplates("deathmatch", "capture_the_flag").every((phase) => phase.metricType.startsWith("pvp_")), true, "Deathmatch phases must stay PvP-only.");
  assert.equal(buildChallengePhaseTemplates("pve", "survival_challenge").some((phase) => phase.metricType === "build_score"), true, "PvE templates must include build/base scoring.");
  assert.equal(renderEventProgressBar(75, 25).includes("🏳️"), true, "Discord progress bar should include flag marker.");

  await assertD1BackedEventSummaries();

  console.log("Events competitive ecosystem tests passed.");
}

async function assertD1BackedEventSummaries() {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('local'); } }",
    compatibilityDate: "2026-05-08",
    d1Databases: ["DB"],
    d1Persist: false,
  });
  try {
    const db = await mf.getD1Database("DB");
    const schema = [
      `CREATE TABLE competitive_events (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL, description TEXT, category TEXT NOT NULL,
        event_type TEXT NOT NULL, status TEXT NOT NULL, visibility TEXT, premium_tier TEXT, server_limit INTEGER,
        team_limit INTEGER, starts_at TEXT, ends_at TEXT, created_by TEXT, banner_url TEXT, rules TEXT, rewards TEXT,
        created_at TEXT, updated_at TEXT
      )`,
      `CREATE TABLE competitive_event_servers (
        id TEXT PRIMARY KEY, event_id TEXT NOT NULL, server_id TEXT NOT NULL, category TEXT, approved INTEGER,
        score INTEGER DEFAULT 0, wins INTEGER DEFAULT 0, losses INTEGER DEFAULT 0, draws INTEGER DEFAULT 0,
        seed INTEGER, registered_at TEXT
      )`,
      `CREATE TABLE competitive_event_matches (
        id TEXT PRIMARY KEY, event_id TEXT NOT NULL, left_server_id TEXT, right_server_id TEXT, winner_server_id TEXT,
        category TEXT, match_status TEXT, round_number INTEGER, left_score INTEGER, right_score INTEGER,
        starts_at TEXT, ends_at TEXT, created_at TEXT
      )`,
      `CREATE TABLE competitive_event_activity (
        id TEXT PRIMARY KEY, event_id TEXT, server_id TEXT, activity_type TEXT, message TEXT, metadata TEXT, created_at TEXT
      )`,
      `CREATE TABLE linked_servers (
        id TEXT PRIMARY KEY, user_id TEXT, guild_id TEXT, public_slug TEXT, server_category TEXT, server_type TEXT,
        server_mode TEXT, competitive_enabled INTEGER, last_event_at TEXT, updated_at TEXT, status TEXT,
        listing_visibility TEXT, merged_into_server_id TEXT, current_players INTEGER, max_players INTEGER,
        event_mmr INTEGER, verified_server INTEGER, display_name TEXT, hostname TEXT, server_name TEXT,
        nitrado_service_name TEXT, season_points INTEGER, event_wins INTEGER, event_losses INTEGER, event_draws INTEGER
      )`,
      "CREATE TABLE discord_guilds (guild_id TEXT PRIMARY KEY, icon_url TEXT, owner_user_id TEXT)",
      "CREATE TABLE server_subscriptions (guild_id TEXT, plan_key TEXT, status TEXT, owner_discord_id TEXT)",
    ];
    for (const statement of schema) await db.prepare(statement).run();
    const eventInsert = db.prepare(`INSERT INTO competitive_events (
      id, name, slug, description, category, event_type, status, visibility, premium_tier, server_limit,
      team_limit, starts_at, ends_at, created_by, banner_url, rules, rewards, created_at, updated_at
    ) VALUES (?, ?, ?, '', 'deathmatch', 'community_cup', ?, 'public', 'free', 16, 16, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`);
    const timestamp = "2026-09-27T12:00:00.000Z";
    await eventInsert.bind("event-live", "Live Cup", "live-cup", "live", timestamp, timestamp, timestamp, timestamp).run();
    for (let index = 1; index <= 11; index += 1) {
      await eventInsert.bind(`event-ended-${index}`, `Ended Cup ${index}`, `ended-cup-${index}`, "ended", timestamp, timestamp, timestamp, timestamp).run();
    }
    await db.prepare("INSERT INTO competitive_event_servers (id, event_id, server_id, category, approved, registered_at) VALUES (?, ?, ?, 'deathmatch', 1, ?)")
      .bind("registration-live-a", "event-live", "server-a", timestamp).run();
    await db.prepare("INSERT INTO competitive_event_servers (id, event_id, server_id, category, approved, registered_at) VALUES (?, ?, ?, 'deathmatch', 1, ?)")
      .bind("registration-ended-a", "event-ended-1", "server-a", timestamp).run();
    await db.prepare("INSERT INTO competitive_event_servers (id, event_id, server_id, category, approved, registered_at) VALUES (?, ?, ?, 'deathmatch', 1, ?)")
      .bind("registration-ended-b", "event-ended-2", "server-b", timestamp).run();

    await db.prepare(`INSERT INTO linked_servers (
      id, user_id, guild_id, public_slug, server_category, server_type, server_mode, competitive_enabled,
      last_event_at, updated_at, status, listing_visibility, merged_into_server_id, current_players, max_players,
      event_mmr, verified_server, display_name, hostname, server_name, nitrado_service_name,
      season_points, event_wins, event_losses, event_draws
    ) VALUES (?, NULL, ?, ?, 'deathmatch', 'deathmatch', 'deathmatch', 1, ?, ?, 'live', 'public', NULL, 0, 10, 1000, 1, ?, NULL, NULL, NULL, 0, 0, 0, 0)`)
      .bind("server-a", "guild-with-icon", "server-a", timestamp, timestamp, "Icon Server").run();
    await db.prepare(`INSERT INTO linked_servers (
      id, user_id, guild_id, public_slug, server_category, server_type, server_mode, competitive_enabled,
      last_event_at, updated_at, status, listing_visibility, merged_into_server_id, current_players, max_players,
      event_mmr, verified_server, display_name, hostname, server_name, nitrado_service_name,
      season_points, event_wins, event_losses, event_draws
    ) VALUES (?, NULL, ?, ?, 'deathmatch', 'deathmatch', 'deathmatch', 1, ?, ?, 'live', 'public', NULL, 0, 10, 1000, 1, ?, NULL, NULL, NULL, 0, 0, 0, 0)`)
      .bind("server-b", "guild-without-icon", "server-b", timestamp, timestamp, "No Icon Server").run();
    await db.prepare("INSERT INTO discord_guilds (guild_id, icon_url, owner_user_id) VALUES (?, ?, ?)")
      .bind("guild-with-icon", "https://cdn.discordapp.com/icons/guild-with-icon/icon.png", "owner-a").run();

    const env = { DB: db as unknown as D1Database } as Env;
    const all = await getEventsListPayload(env, null, { limit: 24 });
    assert.equal(all.source, "live");
    assert.equal(all.events.length, 10, "Public event rows remain page-limited.");
    assert.equal(all.summary.active_events, 1);
    assert.equal(all.summary.completed_events, 11, "Summary counts include events beyond the page limit.");
    assert.equal(all.summary.registered_servers, 2, "A server registered in multiple events is counted once.");

    const missing = Array.from({ length: 11 }, (_, i) => `Ended Cup ${i + 1}`)
      .find((name) => !all.events.some((event) => event.name === name) && !name.endsWith(" 1"));
    assert.ok(missing);
    const exact = await getEventsListPayload(env, null, { full: true, search: missing.toUpperCase() });
    assert.deepEqual(exact.events.map((event) => event.name), [missing], "Search must include eligible events beyond the first ten.");
    assert.equal(exact.teaserMode, true);
    assert.equal(exact.summary.completed_events, 1);
    const byType = await getEventsListPayload(env, null, { full: true, search: "Community Cup" });
    assert.equal(byType.events.length, 10, "Matching more than ten records must preserve the teaser limit.");
    assert.equal(byType.summary.completed_events, 11);
    const byCategory = await getEventsListPayload(env, null, { status: "active", search: "Deathmatch" });
    assert.equal(byCategory.events.length, 1);
    const unmatched = await getEventsListPayload(env, null, { status: "active", search: "ended cup" });
    assert.equal(unmatched.events.length, 0);
    const literal = await getEventsListPayload(env, null, { search: "%_" });
    assert.equal(literal.events.length, 0, "Search characters must be treated literally.");
    await eventInsert.bind("hidden", "Private race", "private-race", "live", timestamp, timestamp, timestamp, timestamp).run();
    await db.prepare("UPDATE competitive_events SET visibility = 'private' WHERE id = 'hidden'").run();
    const hidden = await getEventsListPayload(env, null, { search: "private race" });
    assert.equal(hidden.events.length, 0);
    assert.equal(hidden.summary.active_events, 0);

    const completed = await getEventsListPayload(env, null, { status: "completed", limit: 24 });
    assert.equal(completed.events.length, 10);
    assert.equal(completed.summary.active_events, 0);
    assert.equal(completed.summary.completed_events, 11, "Status-filtered totals remain independent of pagination.");
    assert.equal(completed.summary.registered_servers, 2);

    const live = await getEventsListPayload(env, null, { status: "active", limit: 24 });
    assert.equal(live.summary.active_events, 1);
    assert.equal(live.summary.completed_events, 0);
    assert.equal(live.summary.registered_servers, 1, "Filtered totals include only matching event registrations.");

    const missingDetail = await getEventDetailPayload(env, null, "not-a-real-event");
    assertEventNotFoundPayload(missingDetail, "Unknown event slugs must return an event-not-found payload.");
    assert.equal(missingDetail.status, 404, "Unknown event slugs must not receive a synthetic event detail response.");
    assert.equal(missingDetail.errorCode, "EVENT_NOT_FOUND");

    const emptyFeed = await getLiveEventFeedPayload(env);
    assertActivityPayload(emptyFeed, "A ready event store must return an activity payload.");
    assert.equal(emptyFeed.source, "display_fallback", "A ready event store with no activity must return an empty public feed.");
    assert.deepEqual(emptyFeed.activity, [], "A ready event store with no activity must not invent feed rows.");

    const missingServerProfile = await getServerEventsProfilePayload(env, "not-a-real-server", null);
    assertServerProfilePayload(missingServerProfile, "Unknown servers must return the neutral competition-profile payload.");
    assert.equal(missingServerProfile.source, "display_fallback", "Unknown servers must receive the neutral competition-profile state.");
    assert.equal(missingServerProfile.server.server_id, "not-a-real-server");

    await db.prepare("INSERT INTO competitive_event_servers (id, event_id, server_id, category, approved, registered_at) VALUES (?, ?, ?, 'deathmatch', 1, ?)")
      .bind("registration-live-b", "event-live", "server-b", timestamp).run();
    const detail = await getEventDetailPayload(env, null, "live-cup");
    assertEventDetailPayload(detail, "Published events must return the public event-detail payload.");
    assert.equal(detail.source, "live");
    assert.equal(detail.registered_servers.length, 2, "Published event details must include registered real servers.");
    assert.equal(
      detail.registered_servers.find((server) => server.server_id === "server-a")?.guild_icon_url,
      "https://cdn.discordapp.com/icons/guild-with-icon/icon.png",
      "Registered servers must expose their canonical Discord guild icon when one is available.",
    );
    assert.equal(
      detail.registered_servers.find((server) => server.server_id === "server-b")?.guild_icon_url,
      null,
      "Registered servers without a Discord guild icon must remain neutral rather than reuse another server's artwork.",
    );
  } finally {
    await mf.dispose();
  }
}
