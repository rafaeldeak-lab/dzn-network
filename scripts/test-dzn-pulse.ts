import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { clearReadNotifications, countUnreadNotifications, getPulseSummary, listUserNotifications, sanitizePulseActionUrl } from "../functions/_lib/dzn-pulse";
import type { Env, SessionUser } from "../functions/_lib/types";

function read(path: string) {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

const migration = read("migrations/0052_dzn_pulse.sql");
const service = read("functions/_lib/dzn-pulse.ts");
const flags = read("functions/_lib/feature-flags.ts");
const provider = read("components/dzn-pulse/dzn-pulse-provider.tsx");
const pulsePage = read("components/dzn-pulse/dzn-pulse-page.tsx");
const eventsPage = read("components/events/events-platform.tsx");
const eventCountdown = read("components/events/CountdownTimer.tsx");
const eventData = read("components/events/event-data.ts");
const eventFormat = read("components/events/event-format.ts");
const clientTimeUntil = read("components/events/ClientTimeUntil.tsx");
const dashboard = read("components/onboarding/dashboard.tsx");
const siteHeader = read("components/site-header.tsx");
const discordCallback = read("functions/api/auth/discord/callback.ts");
const discordHelpers = read("functions/_lib/discord.ts");
const envExample = read(".env.example");
const cloudflareEnv = read("cloudflare-env.d.ts");
const packageJson = read("package.json");
const gitignore = read(".gitignore");

type SqliteRow = Record<string, unknown>;
type Sqlite = {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): {
    all(...values: unknown[]): SqliteRow[];
    get(...values: unknown[]): SqliteRow | undefined;
    run(...values: unknown[]): unknown;
  };
};

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

for (const table of [
  "notification_campaigns",
  "user_notifications",
  "event_popup_dismissals",
  "notification_preferences",
]) {
  assert.equal(migration.includes(`CREATE TABLE IF NOT EXISTS ${table}`), true, `Missing ${table} table.`);
}

for (const requiredSql of [
  "ON user_notifications(user_id, dedupe_key)",
  "ON user_notifications(user_id, read_at, created_at)",
  "ON event_popup_dismissals(user_id, campaign_id, scope_key)",
  "CHECK(mode IN ('snooze', 'forever', 'joined'))",
]) {
  assert.equal(migration.includes(requiredSql), true, `Missing migration constraint/index: ${requiredSql}`);
}

assert.equal(/DROP\s+TABLE|TRUNCATE|DELETE\s+FROM\s+player_profiles|CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?player_stats/i.test(migration), false, "Pulse migration must be additive and must not create player_stats.");

assert.equal(envExample.includes("DZN_PULSE_ENABLED=false"), true, "DZN Pulse must default off in .env.example.");
assert.equal(envExample.includes("DZN_DISCORD_NOTIFICATIONS_ENABLED=false"), true, "Discord notification delivery must default off in .env.example.");
assert.equal(cloudflareEnv.includes("DZN_PULSE_ENABLED?: string"), true, "Cloudflare Env type must include DZN_PULSE_ENABLED.");
assert.equal(cloudflareEnv.includes("DZN_DISCORD_NOTIFICATIONS_ENABLED?: string"), true, "Cloudflare Env type must include DZN_DISCORD_NOTIFICATIONS_ENABLED.");
assert.equal(cloudflareEnv.includes("DZN_PULSE_PREVIEW_AUTH_DIAGNOSTICS?: string"), true, "Cloudflare Env type must include preview auth diagnostics flag.");
assert.equal(flags.includes("parseBooleanFlag"), true, "Feature flags must use a typed parser.");

for (const serviceContract of [
  "listUserNotifications",
  "countUnreadNotifications",
  "markNotificationRead",
  "markAllNotificationsRead",
  "clearReadNotifications",
  "createNotification",
  "dispatchPulseDiscordNotification",
  "createEventEntryNotification",
  "listEventPopups",
  "dismissEventPopup",
  "getPulseSummary",
  "generateDuePulseNotifications",
  "sanitizePulseActionUrl",
]) {
  assert.equal(service.includes(`export ${serviceContract}`) || service.includes(`export async function ${serviceContract}`) || service.includes(`export function ${serviceContract}`), true, `Missing service contract ${serviceContract}.`);
}
assert.equal(service.includes("export const PULSE_NO_STORE_HEADERS"), true, "Missing no-store header export.");

assert.equal(service.includes("INSERT OR IGNORE INTO user_notifications"), true, "Notifications must deduplicate by dedupe_key.");
assert.equal(service.includes('INTERNAL_ACCOUNT_DELETION_OPERATION_NOTIFICATION_TYPE'), true, "Internal account-deletion operation markers must never be shown as Pulse notifications.");
assert.equal(service.includes("dispatchPulseEventDiscord"), true, "Discord delivery must use the opt-in event adapter.");
assert.equal(service.includes("WHERE id = ? AND user_id = ? LIMIT 1"), true, "Popup dismissals must verify server ownership.");
assert.equal(service.includes("notification_not_found"), true, "Notification mutations must not report success for guessed or cross-user IDs.");
assert.equal(service.includes("campaign_not_found"), true, "Popup dismissals must verify the campaign exists before writing.");
assert.equal(service.includes("\"private, no-store, no-cache, must-revalidate\""), true, "Private Pulse APIs must use no-store caching.");
assert.equal(service.includes("sanitizePulseActionUrl(campaign.action_url)"), true, "Campaign action URLs must be sanitized.");
assert.equal(service.includes("if (!isDznPulseEnabled(env))"), true, "Pulse generation/service methods must no-op or reject when disabled.");
assert.equal(service.includes("getPublicLeaderboardsPayload"), false, "Pulse summary must not call the broad public leaderboard payload.");
assert.equal(service.includes("getEventsListPayload"), false, "Pulse summary must not call the broad events payload.");
assert.equal(service.includes("readPulseSummaryEvents"), true, "Pulse summary must use a bounded events query.");
assert.equal(service.includes("readPulseSummaryRankings"), true, "Pulse summary must use a bounded ranking query.");
assert.equal(service.includes("LIMIT 25"), true, "Pulse summary rankings must stay bounded.");
assert.equal(discordHelpers.includes("class DiscordRequestError"), true, "Discord OAuth failures must have sanitized stages.");
assert.equal(discordHelpers.includes("SAFE_TOKEN_ERROR_CODES"), true, "Discord token errors must be allowlisted.");
assert.equal(discordHelpers.includes("invalid_client"), true, "Token diagnostics must preserve invalid_client.");
assert.equal(discordHelpers.includes("invalid_grant"), true, "Token diagnostics must preserve invalid_grant.");
assert.equal(discordHelpers.includes("redirect_uri_mismatch"), true, "Token diagnostics must preserve redirect URI mismatch.");
assert.equal(discordHelpers.includes("missing_client_secret"), true, "Token diagnostics must report missing client secret without exposing the value.");
assert.equal(discordCallback.includes("DZN_PULSE_PREVIEW_AUTH_DIAGNOSTICS"), true, "Preview callback diagnostics must be feature-flagged.");
assert.equal(discordCallback.includes("DZN_PULSE_ENABLED"), true, "Preview callback diagnostics must work under feature-on preview runtime flags.");
assert.equal(discordCallback.includes("dzn-network-pulse-preview.pages.dev"), true, "Preview callback diagnostics must be host-gated.");
assert.equal(discordCallback.includes("isCronSecretAuthorized"), true, "Production callback diagnostics must require protected cron authorization.");
assert.equal(discordCallback.includes("diagnostic\") === \"1\""), true, "Production callback diagnostics must require an explicit diagnostic query.");
assert.equal(discordCallback.includes("dzn-network.pages.dev/api/auth/discord/callback"), true, "Production callback diagnostics must validate the exact callback URI.");
assert.equal(discordCallback.includes("stage: \"token_exchange\"") || discordCallback.includes("stage: error.stage"), true, "Callback must report token exchange stage safely.");
assert.equal(discordCallback.includes("state_validation"), true, "Callback must report state validation stage safely.");
assert.equal(discordCallback.includes("d1_or_session"), true, "Callback must report D1/session stage safely.");
assert.equal(discordCallback.includes("client_secret_trimmed"), true, "Callback diagnostics must include secret trim boolean only.");
assert.equal(discordCallback.includes("session_secret_trimmed"), true, "Callback diagnostics must include session secret trim boolean only.");
assert.equal(/searchParams\.set\(\s*["'](?:oauth_)?code["']/i.test(discordCallback), false, "Callback diagnostics must not include OAuth code values.");
assert.equal(/searchParams\.set\(\s*["'](?:access_|refresh_)?token["']/i.test(discordCallback), false, "Callback diagnostics must not include token values.");
assert.equal(/searchParams\.set\(\s*["']cookie["']/i.test(discordCallback), false, "Callback diagnostics must not include cookie values.");
assert.equal(/searchParams\.set\(\s*["'](?:client_|session_)?secret["']/i.test(discordCallback), false, "Callback diagnostics must not include secret values.");
assert.equal(sanitizePulseActionUrl("/events/weekend-kill-race"), "/events/weekend-kill-race");
assert.equal(sanitizePulseActionUrl("/dashboard/events"), "/dashboard/events");
assert.equal(sanitizePulseActionUrl("/player/profile?gameServer=coast-1#game-account"), "/player/profile?gameServer=coast-1#game-account");
assert.equal(sanitizePulseActionUrl("/player/profile?gameServer=coast&next=x#game-account"), null);
assert.equal(sanitizePulseActionUrl("/events-evil"), null, "Sibling paths must not pass an internal route prefix check.");
assert.equal(sanitizePulseActionUrl("//evil.example/events"), null, "Protocol-relative URLs must be rejected.");
assert.equal(sanitizePulseActionUrl("javascript:alert(1)"), null, "javascript: URLs must be rejected.");
assert.equal(sanitizePulseActionUrl("data:text/html,test"), null, "data: URLs must be rejected.");
assert.equal(sanitizePulseActionUrl("https://dzn-network.pages.dev/events"), null, "Absolute external-style URLs must be rejected unless explicitly allowlisted.");

for (const route of [
  "functions/api/dzn-pulse/config.ts",
  "functions/api/dzn-pulse/notifications/index.ts",
  "functions/api/dzn-pulse/notifications/unread-count.ts",
  "functions/api/dzn-pulse/notifications/[notificationId]/read.ts",
  "functions/api/dzn-pulse/notifications/read-all.ts",
  "functions/api/dzn-pulse/notifications/clear-read.ts",
  "functions/api/dzn-pulse/event-popups/index.ts",
  "functions/api/dzn-pulse/event-popups/[campaignId]/dismiss.ts",
  "functions/api/dzn-pulse/summary.ts",
]) {
  assert.equal(existsSync(route), true, `Missing Pulse API route ${route}.`);
}

assert.equal(provider.includes("NOTIFICATION_POLL_MS = 60_000"), true, "Unread polling must be bounded.");
assert.equal(provider.includes("POPUP_POLL_MS = 60_000"), true, "Popup eligibility polling must be bounded.");
assert.equal(provider.includes("dzn:pulse:session-dismissals:v1"), true, "Session dismissal fallback key must be versioned.");
assert.equal(provider.includes("dzn:pulse:pending-dismissals:v1"), true, "Pending persisted dismissal fallback key must be versioned.");
assert.equal(provider.includes("data-dzn-pulse-bell"), true, "Bell focus restoration needs a stable selector.");
assert.equal(provider.includes("DznPulseDrawer"), true, "Provider must render the drawer.");
assert.equal(provider.includes("EventPopupManager"), true, "Provider must support popup manager mounting.");
assert.equal(provider.includes("AccountDecisionPopupManager"), true, "Provider must mount the player-link decision popup manager.");
assert.equal(provider.includes("enableAccountDecisionPopups = false"), true, "Nested Pulse providers must suppress account-decision popups by default.");
assert.equal(provider.includes("mounted && enabled && enableAccountDecisionPopups ? <AccountDecisionPopupManager />"), true, "Only an explicitly designated page-global provider may mount the decision popup manager.");
assert.equal(provider.includes("player_link_approved"), true, "Player-link approval notifications must be eligible for a website popup.");
assert.equal(provider.includes("player_link_rejected"), true, "Player-link rejection notifications must be eligible for a website popup.");
assert.equal(provider.includes("player_link_revoked"), true, "Player-link revocation notifications must be eligible for a website popup.");
assert.equal(provider.includes('new URLSearchParams({ account_decisions: "1", unread: "1", limit: "20" })'), true, "Decision popup polling must use the unread decision-specific private feed.");
assert.equal(provider.includes("page < 5"), true, "Decision popup polling must follow a bounded number of result pages.");
assert.equal(provider.includes("cursor = response.nextCursor"), true, "Decision popup polling must advance past already-seen decisions.");
assert.equal(service.includes("options.accountDecisionsOnly"), true, "The private feed must support decision-specific filtering independent of general news volume.");
assert.equal(service.includes("options.unreadOnly"), true, "The private feed must filter read decisions before pagination.");
assert.equal(service.includes("'player_link_approved', 'player_link_rejected', 'player_link_revoked'"), true, "Decision-specific filtering must cover every player-link decision type.");
assert.equal(provider.includes("credentials: \"include\""), true, "Decision popup polling must preserve authenticated private requests.");
assert.equal(provider.includes("dzn:pulse:account-decisions:v1"), true, "Decision popup session deduplication must use a versioned key.");
assert.equal(provider.includes("Array.from(seen).slice(-100)"), true, "Session dismissal memory must cover the complete five-page decision scan window.");
assert.equal(provider.includes("data-dzn-account-decision-popup"), true, "Decision popups need a stable rendered QA selector.");
assert.equal(provider.includes("const [mounted, setMounted] = useState(false)"), true, "Pulse provider must defer dynamic Pulse UI until after client hydration.");
assert.equal(provider.includes("enabled: mounted && enabled"), true, "Pulse context must not expose enabled state before hydration completes.");
assert.equal(provider.includes("mounted && enabled ? <DznPulseDrawer />"), true, "Pulse drawer must be client-mounted to avoid hydration drift.");
assert.equal(provider.includes("trapFocus"), true, "Drawer/popup must trap focus.");
assert.equal(provider.includes("markAllRead"), true, "Drawer must support mark-all-read.");
assert.equal(provider.includes("clearRead"), true, "Drawer must support clearing read notifications.");
assert.equal(provider.includes("popupInFlightRef"), true, "Popup polling must be in-flight guarded.");
assert.equal(provider.includes("unreadInFlightRef"), true, "Unread polling must be in-flight guarded.");
assert.equal(provider.includes("listRequestSeqRef"), true, "Notification list responses must be order protected.");
assert.equal(provider.includes("pendingListRefreshRef"), true, "Skipped list refreshes must be retried after the in-flight request completes.");
assert.equal(provider.includes("document.visibilityState === \"hidden\""), true, "Pulse polling must pause while the tab is hidden.");
assert.equal(provider.includes("flushPendingDismissals"), true, "Failed persisted dismissals must be retried safely.");
assert.equal(provider.includes("expiresAt: mode === \"snooze\""), true, "Local snooze fallback must expire rather than suppress forever.");
assert.equal(provider.includes("setInterval(run, POPUP_POLL_MS)"), true, "Popup manager must poll on the bounded cadence.");

assert.equal(pulsePage.includes("The heartbeat of the DZN Network"), true, "DZN Pulse page header copy must be present.");
assert.equal(pulsePage.includes("No live events right now."), true, "DZN Pulse page must include honest live-event empty state.");
assert.equal(pulsePage.includes("Same-Category Matching"), true, "DZN Pulse page must explain same-category matching.");
assert.equal(pulsePage.includes("/api/dzn-pulse/summary"), true, "DZN Pulse page must use the summary API.");
assert.equal(/<Link[^>]+href=["']\/["'][\s\S]{0,120}<DznLogo/.test(pulsePage), false, "DZN Pulse page must not wrap DznLogo in Link because DznLogo already renders an anchor.");

assert.equal(eventsPage.includes("DznPulseProvider enablePopups"), true, "Events shell must mount the Pulse provider with event popups.");
assert.equal(eventsPage.includes("enableAccountDecisionPopups"), false, "The events provider must defer account-decision popups to the visible global header.");
assert.equal(eventsPage.includes("PulseEventsSidebarItem"), true, "Events sidebar must include a feature-gated Pulse item.");
assert.equal(eventsPage.includes("PulseEventSpotlight"), true, "Events page must include a feature-gated visual enhancement.");
assert.equal(eventsPage.includes("ChallengeLaunchPreview"), true, "Challenges page must show the beta progression panel before verified matches are published.");
assert.equal(eventsPage.includes("PulseFeaturedMatchup"), false, "Challenges page must not manufacture a feature-gated matchup before a verified match exists.");
assert.equal(/<Link[^>]+href=["']\/["'][\s\S]{0,120}<DznLogo/.test(eventsPage), false, "Events pages must not wrap DznLogo in Link because DznLogo already renders an anchor.");
assert.equal(eventsPage.includes("shortClientTimeUntil"), false, "Events pages must not render Date.now-based relative labels during hydration.");
assert.equal(eventCountdown.includes("useState(() => Date.now())"), false, "Event detail countdown must not compute Date.now during the first render.");
assert.equal(eventCountdown.includes("emptyCountdownParts"), true, "Event detail countdown must use stable SSR/client placeholder parts.");
assert.equal(clientTimeUntil.includes("window.setTimeout(update, 0)"), true, "Event relative time labels must schedule the first dynamic update after hydration.");
assert.equal(clientTimeUntil.includes("setMounted(true)"), false, "Event relative time labels must not call setState synchronously inside effects.");
assert.equal(eventCountdown.includes("window.setTimeout(update, 0)"), true, "Event countdowns must schedule the first dynamic update after hydration.");
assert.equal(eventCountdown.includes("setMounted(true)"), false, "Event countdowns must not call setState synchronously inside effects.");
assert.equal(eventData.includes("Date.now()"), false, "Event fallback data must not use Date.now during module render.");
assert.equal(eventData.includes("BETA_GENERATED_AT"), true, "Event fallback data must use a deterministic beta timestamp.");
assert.equal(eventFormat.includes("shortTimeUntil"), false, "Event format helpers must not expose Date.now-based render helpers.");

assert.equal(dashboard.includes("DznPulseProvider enablePopups enableAccountDecisionPopups"), true, "The hidden-header dashboard must own account-decision popups.");
assert.equal(dashboard.includes("DznPulseBell"), true, "Dashboard must use the shared Pulse bell.");
assert.equal(siteHeader.includes("DznPulseProvider"), true, "Shared site header must mount the Pulse provider.");
assert.equal(siteHeader.includes("DznPulseProvider enableAccountDecisionPopups"), true, "The visible global header must own account-decision popups.");
assert.equal(siteHeader.includes("DznPulseBell"), true, "Shared site header must expose the Pulse bell for authenticated users.");

assert.equal(packageJson.includes("\"test:dzn-pulse\""), true, "Package scripts must include test:dzn-pulse.");
assert.equal(gitignore.includes("tmp/dzn-pulse-demo-seed.sql"), true, "Generated Pulse demo seed SQL must be ignored.");
assert.equal(gitignore.includes("tmp/dzn-pulse-*.patch"), true, "Pulse preflight patches must be ignored.");

async function testNotificationPaginationBoundary() {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, discord_id TEXT NOT NULL UNIQUE, username TEXT, avatar TEXT);
      CREATE TABLE linked_servers (id TEXT PRIMARY KEY, display_name TEXT, hostname TEXT, server_name TEXT, nitrado_service_name TEXT);
      CREATE TABLE competitive_events (id TEXT PRIMARY KEY, name TEXT);
      INSERT INTO users VALUES ('pulse-user','100','Pulse User',NULL);`);
    sqlite.exec(migration);
    const insert = sqlite.prepare(`INSERT INTO user_notifications
      (id,user_id,type,title,body,dedupe_key,created_at)
      VALUES (?,'pulse-user','player_link_approved','Approved','Decision',?,?)`);
    for (let index = 1; index <= 21; index += 1) {
      const suffix = String(index).padStart(2, "0");
      const minute = String(60 - index).padStart(2, "0");
      insert.run(`decision-${suffix}`, `decision-${suffix}`, `2026-09-24T12:${minute}:00.000Z`);
    }
    const prepare = (sql: string, bindings: unknown[] = []) => ({
      bind: (...values: unknown[]) => prepare(sql, values),
      all: async () => ({ results: sqlite.prepare(sql).all(...bindings) }),
      first: async <T>() => sqlite.prepare(sql).get(...bindings) as T | undefined ?? null,
      run: async () => {
        const result = sqlite.prepare(sql).run(...bindings) as { changes?: number };
        return { meta: { changes: Number(result.changes ?? 0) } };
      },
    });
    const env = {
      DZN_PULSE_ENABLED: "true",
      DB: {
        prepare,
        batch: async (statements: Array<{ run(): Promise<{ meta: { changes: number } }> }>) => Promise.all(statements.map((statement) => statement.run())),
      },
    } as unknown as Env;
    const user = { id: "pulse-user", discord_id: "100", username: "Pulse User", avatar: null } satisfies SessionUser;
    const first = await listUserNotifications(env, user, { accountDecisionsOnly: true, unreadOnly: true, limit: 20 });
    assert.equal(first.items.length, 20);
    assert.equal(first.items[19]?.id, "decision-20");
    assert.ok(first.nextCursor, "A 21-item feed must expose a second page.");
    const second = await listUserNotifications(env, user, { accountDecisionsOnly: true, unreadOnly: true, limit: 20, cursor: first.nextCursor });
    assert.deepEqual(second.items.map((item) => item.id), ["decision-21"], "Pagination must not skip the lookahead boundary row.");
    assert.equal(second.nextCursor, null);

    sqlite.prepare(`INSERT INTO user_notifications
      (id,user_id,type,title,body,dedupe_key,created_at)
      VALUES ('internal-delete-operation','pulse-user','internal_account_deletion_operation','Internal','Internal','internal-account-deletion-operation:test','2026-09-24T13:00:00.000Z')`).run();
    const visible = await listUserNotifications(env, user, { limit: 50 });
    assert.equal(visible.items.some((item) => item.id === "internal-delete-operation"), false, "Internal account-deletion operations must never appear in the player notification feed.");
    assert.equal(await countUnreadNotifications(env, user), 21, "Internal account-deletion operations must not inflate unread counts.");
    await clearReadNotifications(env, user);
    assert.notEqual(sqlite.prepare("SELECT id FROM user_notifications WHERE id = 'internal-delete-operation'").get(), undefined, "Clearing a player inbox must not remove an active internal account-deletion operation marker.");
  } finally {
    sqlite.close();
  }
}

const summaryQueries: string[] = [];
const emptyStatement = {
  bind: () => emptyStatement,
  all: async () => ({ results: [] }),
  first: async () => null,
  run: async () => ({ success: true }),
};
const emptyPreviewDb = {
  prepare: (query: string) => {
    summaryQueries.push(query);
    return emptyStatement;
  },
};
Promise.all([testNotificationPaginationBoundary(), getPulseSummary(
  { DZN_PULSE_ENABLED: "true", DB: emptyPreviewDb } as never,
  { id: "preview-user", email: "preview@example.test", name: "Preview User", role: "owner" } as never,
)]).then(([, emptyPreviewSummary]) => {
    assert.equal(emptyPreviewSummary.ok, true, "Authenticated Pulse summary must return a controlled empty-state payload.");
    assert.equal(emptyPreviewSummary.metrics.live_events, 0, "Empty preview summary must not fabricate live events.");
    assert.equal(emptyPreviewSummary.top_server, null, "Empty preview summary must not fabricate a top server.");
    assert.deepEqual(emptyPreviewSummary.monthly_rankings, [], "Empty preview summary must not fabricate rankings.");
    assert.equal(summaryQueries.some((query) => query.includes("LIMIT 8")), true, "Pulse summary event query must stay bounded.");
    assert.equal(summaryQueries.some((query) => query.includes("LIMIT 25")), true, "Pulse summary ranking query must stay bounded.");
    console.log("DZN Pulse tests passed.");
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
