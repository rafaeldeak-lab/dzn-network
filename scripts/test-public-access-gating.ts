import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DznLandingPage } from "../components/dzn/dzn-landing-page";

import { applyLeaderboardsAccess, applyServerLeaderboardAccess } from "../functions/_lib/public-leaderboards";
import { applyHomeStatsAccess, buildPublicBuildEventLeaderboardRows, getRecentActivity } from "../functions/api/public/home-stats";
import { applyServerReviewsAccess } from "../functions/api/public/server-reviews";
import { applyPublicServerAccess, publicListingStatus, resolvePublicStatsActive } from "../functions/api/public/servers";
import { getPublicServerArchive } from "../functions/api/public/server-archive";
import { isProtectedAppPagePath } from "../functions/_middleware";
import { stripPublicUrl } from "../lib/public-display-text";

type Sqlite = {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...values: unknown[]): { changes: number; lastInsertRowid: number | bigint };
    get(...values: unknown[]): Record<string, unknown> | undefined;
    all(...values: unknown[]): Record<string, unknown>[];
  };
  close(): void;
};

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (file: string) => Sqlite };

async function assertHistoricalArchiveVisibility() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`CREATE TABLE linked_servers (id TEXT PRIMARY KEY, public_slug TEXT, server_name TEXT, status TEXT, lifecycle_status TEXT, listing_visibility TEXT, merged_into_server_id TEXT);
    INSERT INTO linked_servers VALUES
      ('legacy', 'pandora-dayz', 'PANDORA DayZ', 'live', 'legacy_offline', 'public', NULL),
      ('finished', 'retired', 'Retired Server', 'live', 'final_sync_complete', 'public', NULL),
      ('hidden', 'private', 'Private Server', 'live', 'legacy_offline', 'hidden', NULL),
      ('archived', 'hidden', 'Archived Server', 'archived', 'legacy_offline', 'public', NULL),
      ('merged', 'merged', 'Merged Server', 'live', 'legacy_offline', 'public', 'legacy'),
      ('paused', 'paused', 'Paused Server', 'live', 'token_needs_resave', 'public', NULL),
      ('live', 'live', 'Live Server', 'live', 'active_live', 'public', NULL);`);
  const env = { DB: { prepare: (sql: string) => ({ all: async () => ({ results: sqlite.prepare(sql).all() }) }) } } as unknown as Parameters<typeof getPublicServerArchive>[0];
  try {
    const servers = await getPublicServerArchive(env);
    assert.deepEqual(servers.map((server) => server.slug).sort(), ["pandora-dayz", "retired"]);
    assert.deepEqual(Object.keys(servers[0]).sort(), ["name", "slug"], "Archive must not expose private server or player fields.");
  } finally { sqlite.close(); }
}

assert.equal(isProtectedAppPagePath("/servers"), false, "Public server discovery must be reachable before Discord login.");
assert.equal(isProtectedAppPagePath("/servers/profile"), false, "Public server profiles must retain their redacted preview route.");
assert.equal(isProtectedAppPagePath("/leaderboards"), false, "Public leaderboard previews must be reachable before Discord login.");
assert.equal(isProtectedAppPagePath("/dashboard"), true, "Dashboard routes must remain authenticated.");
assert.equal(isProtectedAppPagePath("/player/profile"), true, "Personal player routes must remain authenticated.");
assert.equal(
  isProtectedAppPagePath("/owner"),
  true,
  "Every owner page must begin with the shared login gate; individual owner functions can add stricter authorization where required.",
);

async function assertRecentActivityIgnoresSyncRows() {
  const sqlite = new DatabaseSync(":memory:");
  const db = {
    prepare(sql: string) {
      const statement = (values: unknown[]) => ({
        bind: (...bindings: unknown[]) => statement(bindings),
        all: async () => ({ results: sqlite.prepare(sql).all(...values), success: true }),
      });
      return statement([]);
    },
  } as Parameters<typeof getRecentActivity>[0];

  sqlite.exec(`
    CREATE TABLE linked_servers (
      id TEXT PRIMARY KEY, display_name TEXT, hostname TEXT, server_name TEXT, nitrado_service_name TEXT,
      public_slug TEXT, status TEXT, lifecycle_status TEXT, listing_visibility TEXT, merged_into_server_id TEXT,
      created_at TEXT
    );
    CREATE TABLE kill_events (
      id TEXT PRIMARY KEY, linked_server_id TEXT, killer_name TEXT, victim_name TEXT, weapon TEXT, distance REAL,
      occurred_at TEXT, created_at TEXT
    );
    CREATE TABLE player_events (
      id TEXT PRIMARY KEY, linked_server_id TEXT, event_type TEXT, player_name TEXT, occurred_at TEXT, created_at TEXT
    );
    CREATE TABLE build_events (
      id TEXT PRIMARY KEY, linked_server_id TEXT, event_type TEXT, player_name TEXT, tool TEXT, build_part TEXT,
      target_object TEXT, placed_object TEXT, placed_class TEXT, occurred_at TEXT, created_at TEXT
    );
    CREATE TABLE sync_runs (
      id TEXT PRIMARY KEY, linked_server_id TEXT, status TEXT, finished_at TEXT
    );
    INSERT INTO linked_servers VALUES (
      'live-server', 'NukeTown Deathmatch', NULL, NULL, NULL, 'nuketown', 'live', 'active_live', 'public', NULL,
      '2026-01-01T00:00:00.000Z'
    );
    INSERT INTO player_events VALUES (
      'genuine-player-event', 'live-server', 'player_connected', 'Real Player', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
    );
  `);
  for (let index = 0; index < 9; index += 1) {
    sqlite.prepare("INSERT INTO sync_runs VALUES (?, 'live-server', 'completed', ?)")
      .run(`newer-sync-${index}`, `2026-01-01T00:0${index + 1}:00.000Z`);
  }

  try {
    const recentActivity = await getRecentActivity(db);
    assert.equal(recentActivity.length, 2, "Genuine activity must remain available even when newer sync runs exist.");
    assert.deepEqual(recentActivity.map((activity) => activity.source).sort(), ["player", "server"]);
    assert.equal(recentActivity.some((activity) => activity.title === "Real Player connected"), true);
  } finally {
    sqlite.close();
  }
}


const baseServer = {
  linked_server_id: "pandora",
  public_slug: "pandora-dayz",
  server_name: "PANDORA DayZ",
  server_type: "PVP",
  tags_json: JSON.stringify(["Factions", "Events", "KOS", "Weekend Raids"]),
  status: "live",
  nitrado_service_name: "PANDORA DayZ",
  guild_name: "Pandora",
  guild_icon_url: null,
  adm_status: "Connected",
  stats_sync: "Active",
  player_slots: 22,
  max_players: 22,
  current_players: 6,
  platform: "PlayStation",
  map_name: "Chernarus",
  mission: null,
  server_status: "online",
  is_online: true,
  last_sync_at: "2026-05-17T10:00:00.000Z",
  server_status_confirmed_at: "2026-05-17T10:01:00.000Z",
  metadata_last_checked_at: "2026-05-17T10:01:00.000Z",
  player_count_last_checked_at: "2026-05-17T10:01:00.000Z",
  player_count_source: "nitrado",
  player_count_status: "fresh",
  public_short_description: "High action PvP server.",
  public_description: "A detailed community description that public preview users can read in shortened form.",
  public_discord_invite: "https://discord.gg/pandora",
  public_website_url: "https://pandora.example/rules",
  public_rules: "No cheating.",
  public_language: "English",
  public_region_label: "EU",
  public_listing_updated_at: "2026-05-17T09:00:00.000Z",
  advert_banner_url: null,
  advert_banner_alt: null,
  owner_announcement: null,
  fresh_wipe_promo: null,
  gallery_images: [],
  created_at: "2026-05-01T09:00:00.000Z",
  total_kills: 20,
  total_deaths: 8,
  total_joins: 80,
  total_disconnects: 72,
  unique_players: 14,
  longest_kill: 120.4,
  kd: 2.5,
  kd_label: "2.50",
  rank: 1,
  score: 430,
  score_label: "430",
  score_breakdown: {
    kills_points: 200,
    unique_players_points: 70,
    joins_points: 160,
    longest_kill_points: 120,
    sync_bonus: 25,
    death_penalty: 16,
    final_score: 430,
  },
  stats_sync_active: true,
  average_rating: 4.8,
  review_count: 23,
  rating_breakdown: { 5: 20, 4: 3, 3: 0, 2: 0, 1: 0 },
  advertising: {
    is_featured: false,
    featured_until: null,
    is_boosted: false,
    last_bumped_at: null,
    boosted_until: null,
    boosted_time_left_label: null,
    badge_label: null,
  },
  plan_key: "pro",
  premium_status: "premium",
  visibility_weight: 4,
  visibilityWeight: 4,
  discoveryScore: 640,
  visibilityTier: "premium",
  isFeaturedEligible: true,
  isSpotlightEligible: true,
  visibilityExplanation: {
    summary: "Pro visibility for discovery surfaces.",
    factors: ["Pro discovery priority (weight 4)"],
    fairness: "Visibility affects discovery only and does not change competitive leaderboard rank.",
  },
  reputation: {
    tier: "Diamond",
    score: 1000,
    nextTier: "Legendary",
    nextTierScore: 1450,
    progressToNextTier: 69,
    visibilityWeight: 4,
    premiumStatus: "premium",
    sources: {
      serverAge: 25,
      activityConsistency: 100,
      uniquePlayers: 60,
      seasonalParticipation: 0,
      achievementCount: 80,
      championshipWins: 0,
      communityGrowth: 60,
      premiumMultiplier: 1.08,
    },
  },
  achievement_showcase: {
    topEarnedBadges: [],
    crownBadges: [],
    seasonalTrophies: [],
    founderBadges: [],
    premiumBadges: [],
  },
  recent_events: [
    {
      source: "kill",
      event_type: "kill",
      label: "Kill confirmed",
      player_name: null,
      killer_name: "Player A",
      victim_name: "Player B",
      weapon: "M4-A1",
      distance: 90,
      occurred_at: "2026-05-17T10:02:00.000Z",
      created_at: "2026-05-17T10:02:00.000Z",
    },
  ],
  top_players: [
    {
      rank: 1,
      player_name: "Player A",
      player_id: null,
      server_name: "PANDORA DayZ",
      server_slug: "pandora-dayz",
      kills: 9,
      deaths: 1,
      kd: 9,
      kd_label: "9.00",
      longest_kill: 90,
      last_seen: "2026-05-17T10:02:00.000Z",
    },
  ],
  pvp_leaderboard: [],
} satisfies Parameters<typeof applyPublicServerAccess>[0];

const previewServer = applyPublicServerAccess(baseServer, false);
assert.equal(previewServer.is_locked, true);
assert.equal(previewServer.access_level, "preview");
assert.equal(previewServer.public_discord_invite, null);
assert.equal(previewServer.public_website_url, null);
assert.equal(previewServer.public_rules, null);
assert.equal(previewServer.platform, baseServer.platform);
assert.equal(previewServer.map_name, baseServer.map_name);
assert.equal(previewServer.public_short_description, baseServer.public_short_description);
assert.equal(previewServer.public_description, baseServer.public_description);
assert.equal(previewServer.server_status_confirmed_at, baseServer.server_status_confirmed_at, "Guests may see last verified status evidence.");
assert.equal(previewServer.last_sync_at, null, "Private operational timestamps must not be used as guest freshness evidence.");
assert.equal(previewServer.network_status?.last_sync_at, null);
assert.equal(JSON.stringify(previewServer).includes("https://discord.gg/pandora"), false, "The configured invite remains outside the guest payload.");
assert.equal(JSON.stringify(previewServer).includes("Player A"), false, "Detailed player rows and events remain outside the guest payload.");
assert.equal(previewServer.current_players, 6);
assert.equal(previewServer.unique_players, 0);
assert.equal(previewServer.kd_label, "Login required");
assert.equal(previewServer.recent_events.length, 0);
assert.equal(previewServer.top_players?.length, 0);
assert.equal(previewServer.pvp_leaderboard?.length, 0);
assert.equal(previewServer.network_status?.public_listing, "Active");
assert.equal(previewServer.stats_sync_active, true, "Signed-out previews retain truthful aggregate sync availability while locking detailed stats.");
assert.equal(JSON.stringify(previewServer).includes("reviewer_discord_id"), false);

assert.equal(publicListingStatus("pending", false), "Setup pending");
assert.equal(publicListingStatus("live", false), "Active");
assert.equal(publicListingStatus("pending", true), "Historical");
assert.equal(resolvePublicStatsActive(false, false, "Active"), true, "Fresh ADM evidence must keep the public sync boolean active when a cached rank snapshot is stale.");
assert.equal(resolvePublicStatsActive(false, false, "Pending"), false, "A pending server must not be promoted by a negative rank snapshot.");
assert.equal(resolvePublicStatsActive(true, true, "Active"), false, "Historical server records must remain inactive regardless of cached rank or ADM state.");
const pendingSetupPreview = applyPublicServerAccess({
  ...baseServer,
  status: "pending",
  lifecycle: {
    status: "active_live",
    label: "Setup incomplete",
    message: "This server has not completed its setup checks.",
    owner_action: null,
    historical: false,
  },
  network_status: {
    adm_status: "Needs Review",
    stats_sync: "Not Started",
    public_listing: "Setup pending",
    last_sync_at: null,
  },
}, false);
assert.equal(pendingSetupPreview.network_status?.public_listing, "Setup pending", "Pending setup must never be relabelled as an active public listing.");

const historicalPreviewServer = applyPublicServerAccess({
  ...baseServer,
  status: "historical",
  lifecycle: {
    status: "token_needs_resave",
    label: "Offline / Sync Paused",
    message: "DZN is not showing this as an active live server. Historical stats are preserved while live verification is paused.",
    owner_action: null,
    historical: true,
  },
  current_players: null,
  is_online: false,
  stats_sync_active: false,
  network_status: {
    adm_status: "Connected",
    stats_sync: "Active",
    public_listing: "Historical",
    last_sync_at: null,
  },
}, false);
assert.equal(historicalPreviewServer.network_status?.public_listing, "Historical");
assert.equal(historicalPreviewServer.lifecycle?.owner_action, null);
assert.equal(historicalPreviewServer.stats_sync_active, false, "Historical server records must not present active sync availability.");
assert.equal(historicalPreviewServer.stats_sync, "Historical");
assert.equal(historicalPreviewServer.adm_status, "Historical");
assert.equal(historicalPreviewServer.network_status?.stats_sync, "Historical");
assert.equal(historicalPreviewServer.server_status, null);
assert.equal(historicalPreviewServer.total_kills, baseServer.total_kills, "Historical aggregate stats remain visible.");
const historicalFullServer = applyPublicServerAccess({ ...baseServer, lifecycle: historicalPreviewServer.lifecycle }, true);
assert.equal(historicalFullServer.stats_sync, "Historical");
assert.equal(historicalFullServer.adm_status, "Historical");
assert.equal(historicalFullServer.is_online, false);
assert.equal(historicalFullServer.current_players, null);
assert.equal(historicalFullServer.total_kills, baseServer.total_kills);

const fullServer = applyPublicServerAccess(baseServer, true);
assert.equal(fullServer.is_locked, false);
assert.equal(fullServer.current_players, 6);
assert.equal(fullServer.max_players, 22);
assert.equal(fullServer.public_discord_invite, "https://discord.gg/pandora");
assert.equal(fullServer.recent_events.length, 1);
assert.equal(fullServer.top_players?.length, 1);

const homePreview = applyHomeStatsAccess({
  totals: {
    serversLinked: 4,
    players_online: 3,
    currentPlayersOnline: 3,
    killsTracked: 55,
    totalEventsTracked: 120,
    recentEventsCount: 12,
  },
  network_pulse: {
    active_servers: 2,
    events: 120,
    top_server: { server_name: "Hidden top" },
    best_kd: 4.2,
    current_event: { title: "Hidden event" },
  },
  topServers: [{ server_name: "One" }, { server_name: "Two" }, { server_name: "Three" }, { server_name: "Four" }],
  topPlayers: [{ player_name: "Hidden" }],
  recentActivity: [
    { source: "kill", title: "Player A eliminated Player B", serverName: "PANDORA" },
    { source: "server", title: "PANDORA activity synced", serverName: "PANDORA" },
    { source: "build", title: "Player built wall", serverName: "NukeTown" },
    { source: "sync", title: "Another row", serverName: "Warlords" },
  ],
  top_build_servers: [{ server_name: "Hidden build" }],
  event_leaderboard: { title: "Hidden event" },
  map_nodes: [{ name: "Hidden map node", latitude: 10, longitude: 20 }],
  syncHealth: { active: 2, pending: 1 },
}, false);
assert.equal(homePreview.is_locked, true);
assert.equal(homePreview.loggedIn, false);
assert.equal(homePreview.previewMode, true);
assert.equal(homePreview.sections.topServers.reason, "login_required");
assert.equal(homePreview.sections.recentActivity.reason, "login_required");
assert.equal(homePreview.sections.liveGlobeTracker.reason, "login_required");
assert.equal(homePreview.topServers.length, 3);
assert.equal(JSON.stringify(homePreview.topServers[0]).includes("Login required"), true);
assert.equal(homePreview.topPlayers.length, 0);
assert.equal(homePreview.recentActivity.length, 3);
assert.equal(homePreview.recentActivity[0].title, "PANDORA activity synced");
assert.equal(JSON.stringify(homePreview.recentActivity).includes("Player A"), false);
assert.equal(homePreview.totals.players_online, 3);
assert.equal(homePreview.totals.currentPlayersOnline, 3);
assert.equal(homePreview.totals.killsTracked, 55);
assert.equal(homePreview.totals.totalEventsTracked, 120);
assert.equal(homePreview.totals.recentEventsCount, 12);
assert.equal(homePreview.network_pulse.events, 120);
assert.equal(homePreview.network_pulse.top_server, null);
assert.equal(homePreview.network_pulse.current_event, null);
assert.equal(homePreview.map_nodes.length, 1);
assert.equal(homePreview.syncHealth.active, 2);
assert.equal(homePreview.top_build_servers.length, 0);
assert.equal(homePreview.event_leaderboard, null);

const homeFull = applyHomeStatsAccess({
  totals: { players_online: 3 },
  network_pulse: { top_server: { server_name: "Pandora" }, current_event: { title: "Build War" } },
  topServers: [{ server_name: "One", score_label: "230" }],
  topPlayers: [{ player_name: "Visible" }],
  recentActivity: [{
    source: "kill",
    title: "REINHARTFESTRAUS eliminated xAKA-MINI_KickAs with M4-A1",
    serverName: "NukeTown DEATHMATCH",
    killerName: "REINHARTFESTRAUS",
    victimName: "xAKA-MINI_KickAs",
    weapon: "M4-A1",
    distance: 41.6,
  }],
  top_build_servers: [{ server_name: "Visible build" }],
  event_leaderboard: { title: "Visible event" },
  map_nodes: [{ name: "Visible map node" }],
  syncHealth: { active: 2, pending: 1 },
}, true);
assert.equal(homeFull.is_locked, false);
assert.equal(homeFull.access_level, "full");
assert.equal(homeFull.loggedIn, true);
assert.equal(homeFull.previewMode, false);
assert.equal(homeFull.sections.topServers.locked, false);
assert.equal(homeFull.sections.topServers.reason, null);
assert.equal(homeFull.recentActivity[0].title, "REINHARTFESTRAUS eliminated xAKA-MINI_KickAs with M4-A1");
assert.equal(homeFull.recentActivity[0].weapon, "M4-A1");
assert.equal(homeFull.recentActivity[0].distance, 41.6);
assert.equal(homeFull.map_nodes.length, 1);

const buildLeaderboardRows = buildPublicBuildEventLeaderboardRows(
  Array.from({ length: 8 }, (_, index) => ({
    rank: 99,
    server_id: `build-server-${index}`,
    server_name: `Build Server ${index}`,
    slug: `build-server-${index}`,
    structures_built: index === 0 ? 25 : 40 - index,
    build_items_placed: 0,
    storage_items_placed: 0,
    traps_placed: 0,
    build_score: index === 0 ? 500 : 600 - index,
    top_builder_name: null,
    top_builder_count: 0,
    last_build_at: `2026-05-17T1${index % 10}:00:00.000Z`,
  })).concat([
    {
      rank: 99,
      server_id: "tie-structures-high",
      server_name: "Tie High",
      slug: "tie-high",
      structures_built: 55,
      build_items_placed: 0,
      storage_items_placed: 0,
      traps_placed: 0,
      build_score: 590,
      top_builder_name: null,
      top_builder_count: 0,
      last_build_at: "2026-05-17T08:00:00.000Z",
    },
    {
      rank: 99,
      server_id: "tie-structures-low",
      server_name: "Tie Low",
      slug: "tie-low",
      structures_built: 12,
      build_items_placed: 0,
      storage_items_placed: 0,
      traps_placed: 0,
      build_score: 590,
      top_builder_name: null,
      top_builder_count: 0,
      last_build_at: "2026-05-17T09:00:00.000Z",
    },
    ...Array.from({ length: 4 }, (_, index) => ({
      rank: 99,
      server_id: `low-build-server-${index}`,
      server_name: `Low Build Server ${index}`,
      slug: `low-build-server-${index}`,
      structures_built: index + 1,
      build_items_placed: 0,
      storage_items_placed: 0,
      traps_placed: 0,
      build_score: 10 - index,
      top_builder_name: null,
      top_builder_count: 0,
      last_build_at: `2026-05-17T07:0${index}:00.000Z`,
    })),
  ]),
  new Map([
    ["build-server-1", {
      full_walls_built: 12,
      watchtowers_built: 3,
      gates_fence_kits_built: 7,
      storage_expansion_built: 5,
    }],
  ]),
);
assert.equal(buildLeaderboardRows.length, 10);
assert.equal(buildLeaderboardRows[0].server_id, "build-server-1");
assert.equal(buildLeaderboardRows[0].rank, 1);
assert.equal(buildLeaderboardRows[0].full_walls_built, 12);
assert.equal(buildLeaderboardRows[0].watchtowers_built, 3);
assert.equal(buildLeaderboardRows[0].gates_fence_kits_built, 7);
assert.equal(buildLeaderboardRows[0].storage_expansion_built, 5);
assert.equal(buildLeaderboardRows.findIndex((row) => row.server_id === "tie-structures-high") < buildLeaderboardRows.findIndex((row) => row.server_id === "tie-structures-low"), true);
assert.equal(JSON.stringify(buildLeaderboardRows).includes("undefined"), false);
assert.equal(JSON.stringify(buildLeaderboardRows).includes("null"), true);
assert.equal(JSON.stringify(buildLeaderboardRows).includes("NaN"), false);

const emptyBuildLeaderboardRows = buildPublicBuildEventLeaderboardRows([
  {
    rank: 1,
    server_id: "empty",
    server_name: "Empty",
    slug: null,
    structures_built: 0,
    build_items_placed: 0,
    storage_items_placed: 0,
    traps_placed: 0,
    build_score: 0,
    top_builder_name: null,
    top_builder_count: 0,
    last_build_at: null,
  },
]);
assert.equal(emptyBuildLeaderboardRows.length, 0);

const homeFullBuild = applyHomeStatsAccess({
  totals: { players_online: 3 },
  network_pulse: { top_server: null, current_event: null },
  topServers: [],
  topPlayers: [],
  recentActivity: [],
  top_build_servers: [],
  event_leaderboard: {
    event_type: "build",
    title: "Build Tracking Leaderboard",
    subtitle: "Live build intelligence across connected servers",
    refresh_label: "Refreshes every 5 minutes",
    rows: buildLeaderboardRows,
  },
  map_nodes: [],
  syncHealth: { active: 0, pending: 0 },
}, true);
assert.equal(homeFullBuild.event_leaderboard.rows.length, 10);
assert.equal(homeFullBuild.event_leaderboard.rows[0].server_id, "build-server-1");

const leaderboardPreview = applyLeaderboardsAccess({
  ok: true,
  top_servers: Array.from({ length: 4 }, (_, index) => ({
    rank: index + 1,
    server_id: `server-${index + 1}`,
    server_name: `Server ${index + 1}`,
    slug: `server-${index + 1}`,
    mode: "PVP",
    category: "pvp",
    kills: 10,
    deaths: 2,
    kd: 5,
    kd_label: "5.00",
    longest_kill: 100,
    unique_players: 10,
    joins: 10,
    stats_sync_active: true,
    score: 100,
    score_label: "100",
    score_breakdown: baseServer.score_breakdown,
  })),
  top_players: baseServer.top_players,
  best_overall_kill: {
    player_name: "Player A",
    victim_name: "Player B",
    server_name: "PANDORA DayZ",
    server_slug: "pandora-dayz",
    weapon: "M4-A1",
    distance: 90,
    occurred_at: "2026-05-17T10:02:00.000Z",
  },
  latest_kill: null,
  personal_best_kills: [
    {
      rank: 1,
      player_name: "Player A",
      victim_name: "Player B",
      server_name: "PANDORA DayZ",
      server_slug: "pandora-dayz",
      weapon: "M4-A1",
      distance: 90,
      occurred_at: "2026-05-17T10:02:00.000Z",
    },
  ],
  longest_kills: [],
  build_leaderboard: [],
  updated_at: "2026-05-17T10:02:00.000Z",
}, false);
assert.equal(leaderboardPreview.is_locked, true);
assert.equal(leaderboardPreview.top_servers.length, 3);
assert.equal(leaderboardPreview.top_players.length, 0);
assert.equal(leaderboardPreview.best_overall_kill, null);
assert.equal(leaderboardPreview.personal_best_kills.length, 0);
assert.equal(leaderboardPreview.top_servers[0].score_breakdown, null);

const serverLeaderboardPreview = applyServerLeaderboardAccess({ ok: true, players: baseServer.top_players }, false);
assert.equal(serverLeaderboardPreview.is_locked, true);
assert.equal(serverLeaderboardPreview.players.length, 0);

const reviewPreview = applyServerReviewsAccess({
  average_rating: 4.8,
  review_count: 23,
  rating_breakdown: { 5: 20, 4: 3, 3: 0, 2: 0, 1: 0 },
  reviews: [
    {
      id: "review-1",
      reviewer_name: "Reviewer",
      reviewer_avatar_url: null,
      rating: 5,
      title: "Great",
      body: "A clean review body.",
      created_at: "2026-05-17T10:02:00.000Z",
      updated_at: "2026-05-17T10:02:00.000Z",
    },
  ],
}, false);
assert.equal(reviewPreview.is_locked, true);
assert.equal(reviewPreview.review_count, 23);
assert.equal(reviewPreview.reviews.length, 0);
assert.equal(JSON.stringify(reviewPreview).includes("reviewer_discord_id"), false);

const homepageSource = readFileSync("components/dzn/dzn-landing-page.tsx", "utf8");
const networkOverviewBlock = homepageSource.slice(
  homepageSource.indexOf("function NetworkOverview"),
  homepageSource.indexOf("function NetworkPulse"),
);
const loggedOutNavBlock = homepageSource.slice(
  homepageSource.indexOf("const loggedOutNavItems"),
  homepageSource.indexOf("const fallbackTopServers"),
);
const siteHeaderSource = readFileSync("components/site-header.tsx", "utf8");
const signupPageSource = readFileSync("app/signup/page.tsx", "utf8");
const pricingPageSource = readFileSync("app/pricing/page.tsx", "utf8");
const landingRenderBlock = homepageSource.slice(
  homepageSource.indexOf("export function DznLandingPage"),
  homepageSource.indexOf("function HomeAliveBackground"),
);
const heroBlock = homepageSource.slice(
  homepageSource.indexOf("function HeroDashboard"),
  homepageSource.indexOf("function HomepagePreviewUnlock"),
);
const previewBannerBlock = homepageSource.slice(
  homepageSource.indexOf("function HomepagePreviewUnlock"),
  homepageSource.indexOf("function LockedPreviewPanel"),
);
const lockedPreviewPanelBlock = homepageSource.slice(
  homepageSource.indexOf("function LockedPreviewPanel"),
  homepageSource.indexOf("function TopServersPanel"),
);
const topServersPanelBlock = homepageSource.slice(
  homepageSource.indexOf("function TopServersPanel"),
  homepageSource.indexOf("function RecentActivityPanel"),
);
const recentActivityPanelBlock = homepageSource.slice(
  homepageSource.indexOf("function RecentActivityPanel"),
  homepageSource.indexOf("function LiveMapPanel"),
);
const activityRowsBlock = homepageSource.slice(
  homepageSource.indexOf("function buildActivityRows"),
  homepageSource.indexOf("function formatServerDisplayName"),
);
const publicDisplayFormattingBlock = homepageSource.slice(
  homepageSource.indexOf("function formatActivityDisplay"),
  homepageSource.indexOf("function formatNumber"),
);
const bottomCtaBlock = homepageSource.slice(
  homepageSource.indexOf("function BottomCta"),
  homepageSource.indexOf("function PanelShell"),
);
const buildLeaderboardBlock = homepageSource.slice(
  homepageSource.indexOf("function BuildTrackingLeaderboard"),
  homepageSource.indexOf("function BottomCta"),
);
const featureCardsBlock = homepageSource.slice(
  homepageSource.indexOf("const featureCards"),
  homepageSource.indexOf("const previewConversionSteps"),
);
const previewConversionStepsBlock = homepageSource.slice(
  homepageSource.indexOf("const previewConversionSteps"),
  homepageSource.indexOf("function useHomeStats"),
);
const featureStripBlock = homepageSource.slice(
  homepageSource.indexOf("function FeatureStrip"),
  homepageSource.indexOf("function PricingUpgradeSection"),
);
const pricingUpgradeBlock = homepageSource.slice(
  homepageSource.indexOf("function PricingUpgradeSection"),
  homepageSource.indexOf("function GameModeGrid"),
);
const loggedOutHeaderBlock = siteHeaderSource.slice(
  siteHeaderSource.indexOf("const loggedOutHeaderLinks"),
  siteHeaderSource.indexOf("const starterHeaderLinks"),
);
const starterHeaderBlock = siteHeaderSource.slice(
  siteHeaderSource.indexOf("const starterHeaderLinks"),
  siteHeaderSource.indexOf("const proHeaderLinks"),
);
const proHeaderBlock = siteHeaderSource.slice(
  siteHeaderSource.indexOf("const proHeaderLinks"),
  siteHeaderSource.indexOf("let pageHeaderAuthState"),
);
const globalsSource = readFileSync("app/globals.css", "utf8");
const recentActivityCssBlock = globalsSource.slice(
  globalsSource.indexOf(".dzn-recent-activity-list"),
  globalsSource.indexOf(".dzn-game-modes-section"),
);
const homeStatsSource = readFileSync("functions/api/public/home-stats.ts", "utf8");
const publicDisplayTextSource = readFileSync("lib/public-display-text.ts", "utf8");
const pageMiddlewareSource = readFileSync("functions/_middleware.ts", "utf8");
const routesPatchSource = readFileSync("scripts/patch-pages-routes.mjs", "utf8");
const staticRoutesSource = readFileSync("public/_routes.json", "utf8");
const productionSmokeSource = readFileSync("scripts/autodev/production-smoke.ts", "utf8");
const publicAccessPolicyDoc = readFileSync("docs/PUBLIC_ACCESS_POLICY.md", "utf8");
const publicNetworkSource = readFileSync("components/network/public-network.tsx", "utf8");
const leaderboardsPageSource = readFileSync("app/leaderboards/page.tsx", "utf8");
const onboardingApiSource = readFileSync("components/onboarding/api.ts", "utf8");
const buildLeaderboardCssBlock = globalsSource.slice(
  globalsSource.indexOf(".dzn-build-leaderboard"),
  globalsSource.indexOf(".dzn-game-modes-section"),
);
const featureCardsCssBlock = globalsSource.slice(
  globalsSource.indexOf(".dzn-feature-grid"),
  globalsSource.indexOf(".dzn-top-servers-panel"),
);
const pricingModalCssBlock = globalsSource.slice(
  globalsSource.indexOf(".dzn-pricing-modal-backdrop"),
  globalsSource.indexOf(".dzn-home-bg-image"),
);
const pricingEntryCssBlock = globalsSource.slice(
  globalsSource.indexOf(".dzn-pricing-entry"),
  globalsSource.indexOf(".dzn-pricing-modal-backdrop"),
);
const heroCssBlock = globalsSource.slice(
  globalsSource.indexOf(".dzn-home-hero-card"),
  globalsSource.indexOf(".dzn-home-panel"),
);
const reducedMotionBlock = globalsSource.slice(globalsSource.indexOf("@media (prefers-reduced-motion: reduce)"));
const buildImageAssets = [
  "public/dzn/build/full-walls.webp",
  "public/dzn/build/watchtower.webp",
  "public/dzn/build/gates-fence.webp",
  "public/dzn/build/storage-expansion.webp",
  "public/dzn/build/build-hero.webp",
];
for (const asset of buildImageAssets) {
  assert.equal(existsSync(asset), true);
  assert.equal(statSync(asset).size > 1000, true);
}
assert.equal(homepageSource.includes("Players Online"), true);
assert.equal(homepageSource.includes("currentPlayersOnline"), true);
assert.equal(homepageSource.includes("playersOnline"), true);
assert.equal(homepageSource.includes("total slots"), false);
assert.equal(homepageSource.includes("`${formatNumber(currentPlayersOnline)} /"), false);
assert.equal(networkOverviewBlock.includes("maxPlayersCapacity"), false);
assert.equal(networkOverviewBlock.toLowerCase().includes("capacity"), false);
assert.equal(networkOverviewBlock.toLowerCase().includes("slots"), false);
assert.equal(loggedOutNavBlock.includes("Dashboard"), false);
assert.equal(loggedOutNavBlock.includes("Add Your Server"), false);
assert.equal(loggedOutNavBlock.includes("Servers"), false);
assert.equal(loggedOutNavBlock.includes("Leaderboards"), false);
assert.equal(loggedOutNavBlock.includes("Stats"), false);
assert.equal(loggedOutNavBlock.includes("Events"), false);
assert.equal(homepageSource.includes("function Navbar"), false);
assert.equal(landingRenderBlock.includes("authenticated={authState.status === \"logged_in\"}"), true);
assert.equal(landingRenderBlock.includes("checkingAccount={authState.status === \"loading\"}"), true);
assert.equal(/>\s*Checking\s*</.test(siteHeaderSource), false);
assert.equal(siteHeaderSource.includes("login?returnTo="), true);
assert.equal(siteHeaderSource.includes("href=\"/setup\""), true);
assert.equal((siteHeaderSource.match(/Add Your Server/g) ?? []).length, 1);
assert.equal(loggedOutHeaderBlock.includes("Features"), true);
assert.equal(loggedOutHeaderBlock.includes("Network"), true);
assert.equal(loggedOutHeaderBlock.includes("Pricing"), true);
assert.equal(loggedOutHeaderBlock.includes("Leaderboards"), false);
assert.equal(loggedOutHeaderBlock.includes("Servers"), true);
assert.equal(loggedOutHeaderBlock.includes("Player Hub"), false);
assert.equal(loggedOutHeaderBlock.includes("Stats"), false);
assert.equal(loggedOutHeaderBlock.includes("Events"), false);
assert.equal(loggedOutHeaderBlock.includes("Dashboard"), false);
assert.equal(loggedOutHeaderBlock.includes("Add Your Server"), false);
assert.equal(signupPageSource.includes("hideNavActions"), true, "Signup must use the simplified logged-out auth header.");
assert.equal(starterHeaderBlock.includes("Player Hub"), true);
assert.equal(starterHeaderBlock.includes("Leaderboards"), true);
assert.equal(starterHeaderBlock.includes("Servers"), true);
assert.equal(starterHeaderBlock.includes("Stats"), false);
assert.equal(starterHeaderBlock.includes("Events"), true);
assert.equal(proHeaderBlock.includes("Player Hub"), true);
assert.equal(proHeaderBlock.includes("Leaderboards"), true);
assert.equal(proHeaderBlock.includes("Servers"), true);
assert.equal(proHeaderBlock.includes("Stats"), true);
assert.equal(proHeaderBlock.includes("Events"), true);
assert.equal(siteHeaderSource.includes("data-auth-state"), true);
assert.equal(siteHeaderSource.includes("checking-public"), true);
assert.equal(siteHeaderSource.includes("aria-busy={authProbePending}"), true);
assert.equal(siteHeaderSource.includes("authProbePending ?"), true);
for (const route of ["/dashboard", "/dzn-pulse", "/events", "/player", "/seasons", "/setup", "/test"]) {
  assert.equal(pageMiddlewareSource.includes(`"${route}"`), true, `Protected app page middleware must include ${route}.`);
  assert.equal(routesPatchSource.includes(`"${route}"`), true, `Pages route patcher must include exact ${route}.`);
  assert.equal(staticRoutesSource.includes(`"${route}"`), true, `Static routes file must include exact ${route}.`);
  assert.equal(publicAccessPolicyDoc.includes(`\`${route}\``), true, `Public access policy doc must describe ${route}.`);
}
for (const route of ["/leaderboards", "/servers"]) {
  assert.equal(pageMiddlewareSource.includes(`"${route}"`), false, `Public preview middleware must not require login for ${route}.`);
  assert.equal(routesPatchSource.includes(`"${route}"`), true, `Pages route patcher must include exact ${route}.`);
  assert.equal(staticRoutesSource.includes(`"${route}"`), true, `Static routes file must include exact ${route}.`);
  assert.equal(publicAccessPolicyDoc.includes(`\`${route}\``), true, `Public access policy doc must describe ${route}.`);
}
for (const route of ["/dashboard/*", "/dzn-pulse/*", "/events/*", "/leaderboards/*", "/player/*", "/seasons/*", "/servers/*", "/setup/*", "/test/*"]) {
  assert.equal(routesPatchSource.includes(`"${route}"`), true, `Pages route patcher must include nested ${route}.`);
  assert.equal(staticRoutesSource.includes(`"${route}"`), true, `Static routes file must include nested ${route}.`);
}
assert.equal(pageMiddlewareSource.includes("getSessionUser(env, request)"), true);
assert.equal(pageMiddlewareSource.includes("loginUrl.searchParams.set(\"returnTo\", `${url.pathname}${url.search}`)"), true);
assert.equal(pageMiddlewareSource.includes("return redirect(`${loginUrl.pathname}${loginUrl.search}`)"), true);
assert.equal(pageMiddlewareSource.includes("isPageNavigationMethod(request.method)"), true);
assert.equal(routesPatchSource.includes("\"/api/*\""), true);
assert.equal(routesPatchSource.includes("\"/owner\""), true);
assert.equal(routesPatchSource.includes("\"/owner/*\""), true);
assert.equal(productionSmokeSource.includes("Protected app page redirected logged-out navigation to login."), true);
assert.equal(productionSmokeSource.includes("Public preview route returned 200 without requiring sign-in."), true);
assert.equal(productionSmokeSource.includes("[\"/servers\", \"/leaderboards\"]"), true);
assert.equal(productionSmokeSource.includes("[\"/dashboard\", \"/events\", \"/setup\", \"/dzn-pulse\", \"/seasons\"]"), true);
assert.equal(publicNetworkSource.includes("function isRedactedPublicNetworkCache"), true);
assert.equal(publicNetworkSource.includes("server.access_level === \"preview\" && server.is_locked === true"), true);
assert.equal(publicNetworkSource.includes("window.localStorage.removeItem(publicNetworkCacheKey(slug))"), true);
assert.equal(leaderboardsPageSource.includes("normalized.access_level !== \"preview\" || normalized.is_locked !== true"), true);
assert.equal(leaderboardsPageSource.includes("window.localStorage.removeItem(LEADERBOARD_LAST_GOOD_KEY)"), true);
assert.equal(onboardingApiSource.includes("dzn:lastGoodLeaderboard"), true);
assert.equal(onboardingApiSource.includes("dzn:lastGoodPublicNetwork:"), true);
assert.equal(pricingUpgradeBlock.includes('href="/pricing"'), true);
assert.equal(pricingUpgradeBlock.includes("PAYMENT_COPY.starterOffer"), true);
assert.equal(pricingUpgradeBlock.includes('role="dialog"'), false);
assert.equal(pricingPageSource.includes("window.location.replace"), false, "Pricing remains a dedicated page");
assert.equal(pricingPageSource.includes("PricingCheckout"), true);
assert.equal(pricingPageSource.includes("PAYMENT_FAQS"), true);
assert.equal(pricingPageSource.includes('canonical: "/pricing"'), true);
assert.equal(publicAccessPolicyDoc.includes("`/pricing`"), true);
assert.equal(globalsSource.includes("dzn-beta-ticker"), false, "Pricing CSS must not retain retired beta-notice exceptions.");
assert.equal(pricingEntryCssBlock.includes("url(\"/media/dzn-cinematic-survivor.png\")"), true);
assert.equal(pricingEntryCssBlock.includes("grid-template-columns: minmax(0, 1.12fr) minmax(360px, 0.88fr);"), true);
assert.equal(pricingEntryCssBlock.includes(".dzn-pricing-quick-answers__grid"), true);
assert.equal(pricingEntryCssBlock.includes("grid-template-columns: repeat(2, minmax(0, 1fr));"), true);
assert.equal(pricingEntryCssBlock.includes("max-width: 860px;"), true);
assert.equal(pricingEntryCssBlock.includes(".dzn-pricing-trust-strip"), true);
assert.equal(pricingEntryCssBlock.includes(".dzn-pricing-answer-card--gold"), true);
assert.equal(pricingModalCssBlock.includes("z-index: 120;"), true);
assert.equal(pricingModalCssBlock.includes("overscroll-behavior: contain;"), true);
assert.equal(pricingModalCssBlock.includes("100dvh"), true);
assert.equal(heroBlock.includes("dzn-home-energy-beam"), false, "Retired laser beam must not obscure homepage artwork.");
assert.equal(heroBlock.includes('className="dzn-home-hero-atmosphere" aria-hidden="true"'), true);
assert.equal(heroCssBlock.includes("isolation: isolate;"), true);
assert.equal(heroCssBlock.includes("pointer-events: none;"), true);
assert.equal(heroCssBlock.includes("mask-image: linear-gradient"), true, "Decorative movement must remain away from hero copy.");
assert.equal(globalsSource.includes("@keyframes dznHomeMistNear"), true);
assert.equal(globalsSource.includes("@keyframes dznHomeMistFar"), true);
assert.equal(reducedMotionBlock.includes(".dzn-home-hero-mist"), true);
assert.equal(reducedMotionBlock.includes(".dzn-home-hero-airlight"), true);
assert.equal(landingRenderBlock.includes("isPreviewMode ? ("), true);
assert.match(landingRenderBlock, /const isLoggedIn = authState\.status === "logged_in";/);
assert.match(landingRenderBlock, /isPublicHomeStatsPreview\(liveStats\.data\) \? liveStats\.data : emptyHomeStats/);
assert.match(landingRenderBlock, /<GameModeGrid counts=\{displayHomeStats\.gameModes\} dataPending=\{homeStatsPending\}/);
assert.match(homepageSource, /dataPending \? "Syncing" : formatModeServerCount\(count\)/);
assert.match(homepageSource, /if \(typeof window === "undefined" \|\| !isPublicHomeStatsPreview\(value\)\) return;/);
const initialHomepageHtml = renderToStaticMarkup(createElement(DznLandingPage));
assert.doesNotMatch(initialHomepageHtml, /Synchronizing server competition telemetry|z-\[90\]/, "SSR must not cover the homepage with a startup splash.");
assert.doesNotMatch(initialHomepageHtml, /dzn-home-bg[^;]*dzn-cinematic-survivor\.png/, "The homepage must not fetch the original 2 MB PNG.");
assert.match(initialHomepageHtml, /dzn-cinematic-survivor-home\.webp/);
assert.match(initialHomepageHtml, /<section[^>]*>\s*<div[^>]*style="opacity:1;transform:none"/, "The first hero panel must be visible before hydration.");
const homeBackground = readFileSync("public/media/dzn-cinematic-survivor-home.webp");
assert.equal(homeBackground.toString("ascii", 8, 12), "WEBP");
assert.ok(homeBackground.length < 300_000, "The homepage background must stay below 300 kB.");

assert.match(initialHomepageHtml, /Recent activity unlocks after Discord login/);
assert.match(initialHomepageHtml, /Global server nodes, sync status, and live map intelligence unlock after Discord login/);
assert.doesNotMatch(initialHomepageHtml, /Loading live DZN operational globe|0 SERVERS|dzn-game-mode-count/i);
assert.equal(landingRenderBlock.includes("<NetworkOverview homeStats={displayHomeStats} dataPending={homeStatsPending} />"), true);
assert.equal(landingRenderBlock.includes("unlockHomeStatsForLoggedIn"), true);
assert.equal(homepageSource.includes("function useHomepageAuth"), true);
assert.equal(homepageSource.includes("Homepage Auth Debug"), true);
assert.equal(homepageSource.includes("DZN HOMEPAGE AUTH STATE ALIGNED"), true);
assert.equal(homepageSource.includes("Live stats temporarily unavailable"), false);
assert.equal(homepageSource.includes("Awaiting first synced ADM data"), false);
assert.equal(homepageSource.includes("Awaiting ADM data"), false);
assert.equal(homepageSource.includes("Syncing latest ADM rankings"), true);
assert.equal(homepageSource.includes("hasAdmData"), true);
assert.equal(homepageSource.includes("everSyncedAdm"), true);
assert.equal(homepageSource.includes("Checking last synced ADM data"), false);
assert.equal(homepageSource.includes("Network stats syncing. Latest server data is being refreshed."), false);
assert.equal(homepageSource.includes("DZN LOGGED OUT PREVIEW ACCESS TIGHTENED"), true);
assert.equal(homepageSource.includes("DZN LOGGED OUT CTA CLEANUP COMPLETE"), true);
assert.equal(homepageSource.includes("DZN HOMEPAGE ADD SERVER CTA DEDUPED"), true);
assert.equal((homepageSource.match(/href="\/login\?returnTo=\/"/g) ?? []).length, 1);
assert.equal((homepageSource.match(/Add Your Server/g) ?? []).length, 1);
assert.equal(siteHeaderSource.includes("Login"), true);
assert.equal(heroBlock.includes("Login with Discord"), true);
assert.equal(heroBlock.includes("Join DZN Discord"), true);
assert.equal(heroBlock.includes("View Leaderboards"), true);
assert.equal(heroBlock.includes("Add Your Server"), true);
assert.equal(previewConversionStepsBlock.includes("Start Setup"), true);
assert.equal(previewConversionStepsBlock.includes("Compare Plans"), true);
assert.equal(previewConversionStepsBlock.includes("Join Community"), true);
assert.equal(previewConversionStepsBlock.includes("href: \"/login?returnTo=/setup\""), true);
assert.equal(previewConversionStepsBlock.includes("href: \"/pricing\""), true);
assert.equal(previewConversionStepsBlock.includes("href: DZN_PUBLIC_DISCORD_INVITE_URL"), true);
assert.equal(previewBannerBlock.includes("dzn-preview-conversion"), true);
assert.equal(previewBannerBlock.includes("dzn-preview-conversion__steps"), true);
assert.equal(previewBannerBlock.includes("previewConversionSteps.map"), true);
assert.equal(previewBannerBlock.includes("Build your DZN profile in minutes."), true);
assert.equal(previewBannerBlock.includes("Starter trial for eligible accounts"), true);
assert.equal(previewBannerBlock.includes("Login with Discord"), false);
assert.equal(previewBannerBlock.includes("href=\"/login?returnTo=/\""), false);
assert.equal(lockedPreviewPanelBlock.includes("Login to unlock"), false);
assert.equal(lockedPreviewPanelBlock.includes("href="), false);
assert.equal(lockedPreviewPanelBlock.includes("<Lock className=\"h-4 w-4\" />"), true);
assert.equal(lockedPreviewPanelBlock.includes("Login required"), true);
assert.equal(topServersPanelBlock.includes("/login?returnTo=/leaderboards"), false);
assert.equal(topServersPanelBlock.includes("dzn-top-servers-view--static"), true);
assert.equal(homepageSource.includes("DZN RECENT ACTIVITY SPACING FIXED"), true);
assert.equal(homepageSource.includes("DZN BUILD TRACKING LEADERBOARD UPGRADED"), true);
assert.equal(homepageSource.includes("DZN BUILD LEADERBOARD IMAGE ASSETS FIXED"), true);
assert.equal(homepageSource.includes("DZN BUILD LEADERBOARD COMPACT POLISH READY"), true);
assert.equal(homepageSource.includes("DZN BUILD LEADERBOARD TOP TEN POLISHED"), true);
assert.equal(homepageSource.includes("DZN HOMEPAGE FEATURE CARDS POLISHED"), true);
assert.equal(featureCardsBlock.includes("GLOBAL SERVER LEADERBOARDS"), true);
assert.equal(featureCardsBlock.includes("SERVER CATEGORIES"), true);
assert.equal(featureCardsBlock.includes("FACTION WARS"), true);
assert.equal(featureCardsBlock.includes("SERVER ANALYTICS"), true);
assert.equal(featureCardsBlock.includes("SERVER VS SERVER EVENTS"), true);
assert.equal((featureCardsBlock.match(/key: "/g) ?? []).length, 5);
assert.equal(featureCardsBlock.includes("accent: \"purple\""), true);
assert.equal(featureCardsBlock.includes("accent: \"cyan\""), true);
assert.equal(featureCardsBlock.includes("accent: \"red\""), true);
assert.equal(featureCardsBlock.includes("accent: \"green\""), true);
assert.equal(featureCardsBlock.includes("accent: \"violet\""), true);
assert.equal(featureCardsBlock.includes("Trophy"), true);
assert.equal(featureCardsBlock.includes("Server"), true);
assert.equal(featureCardsBlock.includes("Swords"), true);
assert.equal(featureCardsBlock.includes("BarChart3"), true);
assert.equal(featureCardsBlock.includes("Shield"), true);
assert.equal(featureStripBlock.includes("dzn-feature-grid"), true);
assert.equal(featureStripBlock.includes("dzn-feature-card dzn-feature-card--${feature.accent}"), true);
assert.equal(featureStripBlock.includes("dzn-feature-card__icon"), true);
assert.equal(featureStripBlock.includes("dzn-feature-card__locked"), true);
assert.equal(featureStripBlock.includes("{locked ? ("), true);
assert.equal(featureStripBlock.includes("Login Required"), true);
assert.equal(featureStripBlock.includes("Login with Discord"), false);
assert.equal(featureStripBlock.includes("href=\"/login?returnTo=/\""), false);
assert.equal(featureCardsCssBlock.includes("grid-template-columns: repeat(5, minmax(0, 1fr));"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-feature-card--purple"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-feature-card--cyan"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-feature-card--red"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-feature-card--green"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-feature-card--violet"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-feature-card__locked"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-preview-conversion"), true);
assert.equal(featureCardsCssBlock.includes("grid-template-columns: minmax(0, 0.9fr) minmax(460px, 1.1fr);"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-preview-conversion__steps"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-preview-conversion__step--gold"), true);
assert.equal(featureCardsCssBlock.includes(".dzn-preview-conversion__step--cyan"), true);
assert.equal(featureCardsCssBlock.includes("@media (max-width: 1180px)"), true);
assert.equal(featureCardsCssBlock.includes("@media (max-width: 760px)"), true);
assert.equal(homepageSource.includes("DZN BUILD IMAGE ASSET MISSING:"), true);
assert.equal(homepageSource.includes("preloadBuildLeaderboardImages"), true);
assert.equal(homepageSource.includes("BUILD_LEADERBOARD_IMAGE_PATHS"), true);
assert.equal(homeStatsSource.includes("event_type: \"build\""), true);
assert.equal(homeStatsSource.includes("Build Tracking Leaderboard"), true);
assert.equal(homeStatsSource.includes("Refreshes every 5 minutes"), true);
assert.equal(homeStatsSource.includes(".slice(0, 10)"), true);
assert.equal(homeStatsSource.includes("full_walls_built"), true);
assert.equal(homeStatsSource.includes("watchtowers_built"), true);
assert.equal(homeStatsSource.includes("gates_fence_kits_built"), true);
assert.equal(homeStatsSource.includes("storage_expansion_built"), true);
assert.equal(buildLeaderboardBlock.includes("BuildTrackingLeaderboard"), true);
assert.equal(buildLeaderboardBlock.includes("dzn-build-breakdown-grid"), true);
assert.equal(buildLeaderboardBlock.includes("dzn-build-table"), true);
assert.equal(buildLeaderboardBlock.includes("dzn-build-table-row"), true);
assert.equal(buildLeaderboardBlock.includes("dzn-build-rank-badge"), true);
assert.equal(buildLeaderboardBlock.includes("dzn-build-rank-card"), true);
assert.equal(buildLeaderboardBlock.includes("dzn-build-rank-shield"), false);
assert.equal(buildLeaderboardBlock.includes("getBuildRankTone"), true);
assert.equal(buildLeaderboardBlock.includes("dzn-build-table-row--rank-${rankTone}"), true);
assert.equal(buildLeaderboardBlock.includes("Top Server"), true);
assert.equal(buildLeaderboardBlock.includes("View Full Stats"), true);
assert.equal(buildLeaderboardBlock.includes("ChevronRight"), true);
assert.equal(buildLeaderboardBlock.includes("rows.slice(0, 10)"), true);
assert.equal(buildLeaderboardBlock.includes("BUILD_IMAGE_ASSETS.walls"), true);
assert.equal(buildLeaderboardBlock.includes("BUILD_IMAGE_ASSETS.watchtower"), true);
assert.equal(buildLeaderboardBlock.includes("BUILD_IMAGE_ASSETS.gates"), true);
assert.equal(buildLeaderboardBlock.includes("BUILD_IMAGE_ASSETS.storage"), true);
assert.equal(buildLeaderboardBlock.includes("BUILD_IMAGE_ASSETS.hero"), true);
assert.equal(homepageSource.includes("/dzn/build/full-walls.webp"), true);
assert.equal(homepageSource.includes("/dzn/build/watchtower.webp"), true);
assert.equal(homepageSource.includes("/dzn/build/gates-fence.webp"), true);
assert.equal(homepageSource.includes("/dzn/build/storage-expansion.webp"), true);
assert.equal(homepageSource.includes("/dzn/build/build-hero.webp"), true);
assert.equal(buildLeaderboardBlock.includes("--build-card-image"), true);
assert.equal(buildLeaderboardBlock.includes("--build-hero-image"), true);
assert.equal(buildLeaderboardCssBlock.includes("dzn-build-breakdown-card--walls"), true);
assert.equal(buildLeaderboardCssBlock.includes("dzn-build-breakdown-card--watchtowers"), true);
assert.equal(buildLeaderboardCssBlock.includes("dzn-build-breakdown-card--gates"), true);
assert.equal(buildLeaderboardCssBlock.includes("dzn-build-breakdown-card--storage"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-rank-badge"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-rank-badge--one"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-rank-badge--two"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-rank-badge--three"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-table-row--rank-one"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-table-row--rank-two"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-table-row--rank-three"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-row-action"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-table-metric"), true);
assert.equal(buildLeaderboardCssBlock.includes(".dzn-build-rank-shield"), false);
assert.equal(buildLeaderboardCssBlock.includes("var(--build-card-image"), true);
assert.equal(buildLeaderboardCssBlock.includes("var(--build-hero-image"), true);
assert.equal(buildLeaderboardCssBlock.includes("background-size: cover;"), true);
assert.equal(buildLeaderboardCssBlock.includes("url(\"/dzn/build/full-walls.webp\")"), true);
assert.equal(buildLeaderboardCssBlock.includes("url(\"/dzn/build/watchtower.webp\")"), true);
assert.equal(buildLeaderboardCssBlock.includes("url(\"/dzn/build/gates-fence.webp\")"), true);
assert.equal(buildLeaderboardCssBlock.includes("url(\"/dzn/build/storage-expansion.webp\")"), true);
assert.equal(buildLeaderboardCssBlock.includes("url(\"/dzn/build/build-hero.webp\")"), true);
assert.equal(buildLeaderboardCssBlock.includes("fence-spike"), false);
assert.equal(buildLeaderboardCssBlock.includes("watchtower-silhouette"), false);
assert.equal(buildLeaderboardCssBlock.includes("storage-silhouette"), false);
assert.equal(buildLeaderboardCssBlock.includes("plain geometric fake background"), false);
assert.equal(recentActivityPanelBlock.includes("dzn-recent-activity-row"), true);
assert.equal(recentActivityPanelBlock.includes("dzn-recent-activity-title"), true);
assert.equal(recentActivityPanelBlock.includes("dzn-recent-activity-meta"), true);
assert.equal(recentActivityPanelBlock.includes("truncate"), false);
assert.equal(activityRowsBlock.includes("formatKillActivityDisplay"), true);
assert.equal(activityRowsBlock.includes("killerName"), true);
assert.equal(activityRowsBlock.includes("victimName"), true);
assert.equal(activityRowsBlock.includes("weapon"), true);
assert.equal(activityRowsBlock.includes("distance"), true);
assert.equal(activityRowsBlock.includes('activity.source !== "sync"'), true, "Public activity must omit repeated internal sync-completed noise.");
assert.equal(activityRowsBlock.includes("Server sync active"), false, "Public activity must not fabricate operational filler when no player or server activity exists.");
assert.equal(publicDisplayTextSource.includes("function stripPublicUrl"), true, "Public server names must remove pasted URLs before rendering.");
assert.equal(publicDisplayFormattingBlock.includes("function toReadablePublicText"), true, "Public server names must be normalized into readable text.");
assert.equal(publicDisplayFormattingBlock.includes("formatServerDisplayName(cleanActivityText(activity.serverName"), true, "Activity metadata must use the same server-name formatter as the leaderboard.");
assert.equal(stripPublicUrl("NukeTown Deathmatch - https://dayz-network.com"), "NukeTown Deathmatch");
assert.equal(stripPublicUrl("NukeTown Deathmatch - discord.gg/dzn-network"), "NukeTown Deathmatch");
assert.equal(stripPublicUrl("NukeTown Deathmatch - www.example.org/rules"), "NukeTown Deathmatch");
assert.equal(recentActivityCssBlock.includes("grid-template-columns: 2.375rem minmax(0, 1fr) auto;"), true);
assert.equal(recentActivityCssBlock.includes("min-width: 0;"), true);
assert.equal(recentActivityCssBlock.includes("-webkit-line-clamp: 2;"), true);
assert.equal(recentActivityCssBlock.includes("overflow-wrap: anywhere;"), true);
assert.equal(recentActivityCssBlock.includes("white-space: nowrap;"), true);
assert.equal(homeStatsSource.includes("killerName: row.source === \"kill\" ? row.killer_name : null"), true);
assert.equal(homeStatsSource.includes("distance: row.source === \"kill\" ? finiteNumber(row.distance) : null"), true);
assert.equal(bottomCtaBlock.includes("Login with Discord"), false);
assert.equal(bottomCtaBlock.includes("Add Your Server"), false);
assert.equal(bottomCtaBlock.includes("href=\"#features\""), true);
assert.equal(bottomCtaBlock.includes("/login?returnTo=/setup"), false);
assert.equal(homepageSource.includes("dzn-preview-locked-panel__button"), false);

Promise.all([assertRecentActivityIgnoresSyncRows(), assertHistoricalArchiveVisibility()])
  .then(() => console.log("Public access gating tests passed."))
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
