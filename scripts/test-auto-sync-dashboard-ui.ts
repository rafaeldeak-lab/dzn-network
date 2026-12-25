import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function readSource(path: string) {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

const dashboardSource = readSource("components/onboarding/dashboard.tsx");
const healthApiSource = readSource("functions/api/servers/[serverId]/dashboard/health.ts");

const autoSurfaceStart = dashboardSource.indexOf("function AutoSyncDashboard");
const autoSurfaceEnd = dashboardSource.indexOf("function LastSyncDetails");
assert.notEqual(autoSurfaceStart, -1, "AutoSyncDashboard component must exist");
assert.notEqual(autoSurfaceEnd, -1, "AutoSyncDashboard slice end must exist");
assert.ok(autoSurfaceEnd > autoSurfaceStart, "AutoSyncDashboard slice must be valid");

const autoSurface = dashboardSource.slice(autoSurfaceStart, autoSurfaceEnd);

for (const forbidden of [
  "Check ADM Files",
  "Verify ADM Automation",
  "Backfill Missing ADM Now",
  "Recover Stuck Sync Locks",
  "Upload ADM Files",
  "Paste ADM Log Text",
  "Import ADM Files Now",
  "Optional exact ADM filename",
  "Show ADM Technical Diagnostics",
  "Manual fallback",
  "Manual confirmation",
  "Manual ADM Imports",
  "Previous Import Attempts",
  "Import Diagnostics",
  "Run Auto-Sync Now",
  "Run Manual Sync",
]) {
  assert.equal(autoSurface.includes(forbidden), false, `Owner Auto Sync surface must not render ${forbidden}`);
}

const overviewQuickActionsStart = dashboardSource.indexOf('title="Quick Actions"');
const overviewQuickActionsEnd = dashboardSource.indexOf('title="Sync Health"', overviewQuickActionsStart);
assert.notEqual(overviewQuickActionsStart, -1, "Overview Quick Actions panel must exist");
assert.notEqual(overviewQuickActionsEnd, -1, "Overview Sync Health panel must exist after Quick Actions");
const overviewQuickActions = dashboardSource.slice(overviewQuickActionsStart, overviewQuickActionsEnd);
assert.equal(overviewQuickActions.includes("Run Manual Sync"), false, "Normal owner overview must not render Run Manual Sync");

for (const required of [
  "AUTO SYNC ACTIVE",
  "WAITING FOR READABLE ADM",
  "NITRADO FILE SERVICE WAITING",
  "Awaiting first sync",
]) {
  assert.equal(dashboardSource.includes(required), true, `Owner Auto Sync status formatter should include ${required}`);
}

for (const required of [
  "Server Overview",
  "Automation Status",
  "Important Auto Health",
  "Live Sync Stats",
  "Recent Synced Events",
  "Recent Sync Runs",
  "AutomaticAdmImportJobPanel",
  "DZN automatically discovers, retries, and imports ADM data without manual action.",
  "No manual action required",
  "DZN retries unreadable ADM files automatically",
]) {
  assert.equal(autoSurface.includes(required), true, `Owner Auto Sync surface should render ${required}`);
}

assert.equal(autoSurface.includes("Nitrado Logs: Monitoring"), true);
assert.equal(dashboardSource.includes('label="Game Server" value={gameServerStatus} tone={gameServerStatusTone}'), true, "Dashboard overview must show the current Nitrado game-server state rather than the DZN listing state as the server signal.");
assert.match(dashboardSource, /const gameServerStatus = formatNitradoServerStatus\(server\)/);
assert.ok(dashboardSource.includes('if (!publicServerStatusEvidence(server.server_status_confirmed_at)?.isFresh) return "Unknown";'), "A player-count check must never certify a game-server status.");
assert.ok(dashboardSource.includes('nitradoStatusLabel(server.server_status) ?? "Unknown"'), "Owner and public status labels must use the same provider mapping.");
assert.equal(dashboardSource.includes('statsSyncActive ? "ADM Synced" : `Listing ${formatServerStatus(server.status)}`'), true, "Dashboard must distinguish ADM sync health from public-listing state.");
assert.equal(dashboardSource.includes("function getGameServerStatusTone"), true, "Game-server state must use an explicit presentation tone.");
assert.equal(dashboardSource.includes("NITRADO_UPSTREAM_DOWN"), true);
assert.equal(dashboardSource.includes("formatDueOrDashboardDate"), true);
assert.equal(dashboardSource.includes("isAdmSuccessActivityMessage"), true);
assert.equal(dashboardSource.includes('label={state.latestClassifiedError ? "Latest Classified Error" : "Latest Activity"}'), true);
assert.equal(dashboardSource.includes("manualActionRequired: false"), true);
assert.equal(dashboardSource.includes("NITRADO_UNAUTHORIZED"), true);
assert.equal(dashboardSource.includes("manualActionRequired: true"), true);

assert.equal(dashboardSource.includes('activeTab !== "sync-health" && !normalizedServerCategory'), false, "Dashboard must not render a shared category banner outside Sync Health.");
assert.equal(dashboardSource.includes("ServerCategoryReminderBanner"), false, "Dashboard must not include the removed global category banner component.");
assert.equal(dashboardSource.includes("Set your server category to join events and matchmaking."), false, "Dashboard overview must not show the old global category warning.");
assert.equal(dashboardSource.includes("Set your server category to enter category-matched events."), true, "Event Hub must keep its contextual category warning.");
assert.equal(dashboardSource.includes('<SetupCheck label="Server Category"'), true, "Setup Progress must still show Server Category when missing.");
assert.equal(dashboardSource.includes('activeTab === "discord-posts" || activeTab === "sync-health" ? "hidden"'), true);

assert.equal(healthApiSource.includes("autoSync"), true);
assert.equal(healthApiSource.includes("manualActionRequired"), true);
assert.equal(healthApiSource.includes("retryMode: \"automatic\""), true);
assert.equal(healthApiSource.includes("Nitrado Log Files"), true);
assert.equal(healthApiSource.includes("currentLiveAdm.healthy"), true);
assert.equal(healthApiSource.includes("backlog_status"), true);
assert.equal(healthApiSource.includes("isSuccessfulAdmActivity"), true);
assert.equal(healthApiSource.includes("COALESCE(current_line, 0) >= COALESCE(total_lines, 0)"), true);
assert.equal(healthApiSource.includes("DZN found the latest ADM but Nitrado has not made it readable yet. Auto-sync will retry automatically."), true);
assert.equal(healthApiSource.includes("Reduce Log Output is disabled"), false);

console.log("Auto Sync dashboard owner UI checks passed.");
