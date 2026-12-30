import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { applyLeaderboardsAccess, getPublicLeaderboardsPayload, calculateKd, calculateServerScore, calculateServerScoreBreakdown, filterRankedPublicServersByMode, getPublicServerLeaderboardById, mergePublicPlayerRows, normalizePublicLeaderboardMode, rankLongestKills, rankPublicPlayers, selectLatestKill, type PublicLeaderboardServer } from "../functions/_lib/public-leaderboards";
import { RANKED_DEATHS_SQL, RANKED_JOINS_SQL, PLAYER_RANKED_DEATHS_JOIN } from "../functions/_lib/ranked-deaths";
import { rankServers } from "../functions/_lib/server-ranking";
import { formatPublicServerName } from "../lib/public-display-text";
import type { Env } from "../functions/_lib/types";

const leaderboardPage = readFileSync("app/leaderboards/page.tsx", "utf8");
assert.match(leaderboardPage, /payload\.is_locked\s*\? \{ label: "Player rankings", value: "Locked" \}\s*:\s*\{ label: "Ranked Players", value: String\(totalPlayers\) \}/, "Anonymous leaderboard headers must show that player rankings are locked instead of implying there are zero ranked players.");
assert.match(leaderboardPage, /survivalHeaders = \["Rank", "Player", "Server", "Time alive", "Kills", "Total deaths", "Ranked K\/D"\]/);
assert.match(leaderboardPage, /headers=\{survival \? survivalHeaders : \["Rank", "Player", "Server", "Kills", "Ranked deaths", "Ranked K\/D", "Longest"\]\}/, "Player leaderboard tables must identify ranked death and K/D scopes.");
assert.match(leaderboardPage, /headers=\{\["Rank", "Server", "Mode", "Players", "Kills", "Total deaths", "Ranked K\/D", "Score"\]\}/, "Server leaderboard summaries must identify total-death scope.");
assert.match(leaderboardPage, /headers=\{\["Rank", "Server", "Mode", "Players", "Kills", "Ranked K\/D", "Score"\]\}/, "Full server ranking must identify ranked K/D scope.");

type SqliteRow = Record<string, unknown>;
type SqliteDatabase = {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): {
    all(...values: unknown[]): SqliteRow[];
    get(...values: unknown[]): SqliteRow | undefined;
    run(...values: unknown[]): { changes: number | bigint };
  };
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (path: string) => SqliteDatabase;
};

// Real scoring SQL on a tiny, isolated log. The server gets two joins and
// one PvP plus one suicide denominator, independent of environmental deaths.
{
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE linked_servers(id TEXT);
      CREATE TABLE player_profiles(linked_server_id TEXT, player_id TEXT, player_name TEXT);
      CREATE TABLE kill_events(linked_server_id, victim_name, victim_id, occurred_at, created_at);
      CREATE TABLE adm_raw_events(linked_server_id, source_service_id, source_adm_file, source_line_number, event_type, raw_line);
      CREATE TABLE player_events(linked_server_id, source_service_id, source_adm_file, source_line_number, event_type, player_id, player_name, occurred_at, created_at, raw_line);
      INSERT INTO linked_servers VALUES ('a');
      INSERT INTO player_profiles VALUES ('a','1','Solo');
      INSERT INTO kill_events VALUES ('a','Solo','1',NULL,NULL),('b','Solo','1',NULL,NULL);
      INSERT INTO player_events VALUES
        ('a','svc','adm',1,'player_connected','1','Solo','2026-10-25T11:45:00Z',NULL,NULL),
        ('a','svc','adm',2,'player_died_stats','1','Solo','2026-10-25T11:55:00Z',NULL,NULL),
        ('a','svc','adm',4,'player_connected','1','Solo','2026-10-25T11:55:20Z',NULL,NULL),
        ('a','svc','adm',5,'player_killed_environment','1','Solo','2026-10-25T11:59:00Z',NULL,NULL),
        ('a','svc','adm',6,'player_connected','1','Solo','2026-10-25T11:59:30Z',NULL,NULL),
        ('a','svc','adm',7,'player_suicide','1','Solo','2026-10-25T12:30:00Z',NULL,NULL),
        ('a','svc','adm',8,'player_connected','1','Solo','2026-10-25T13:30:00Z',NULL,NULL);
      INSERT INTO adm_raw_events VALUES ('a','svc','adm',3,'player_killed_environment','Player "Solo" (DEAD) (id=1 pos=<1, 2, 3>) bled out');
    `);
    const counts = () => db.prepare(`SELECT ${RANKED_DEATHS_SQL} AS deaths, ${RANKED_JOINS_SQL} AS joins FROM linked_servers`).get();
    assert.deepEqual({ ...counts() }, { deaths: 2, joins: 2 });
    assert.equal(db.prepare(`SELECT ranked_deaths.deaths FROM player_profiles ${PLAYER_RANKED_DEATHS_JOIN}`).get()?.deaths, 2);
    db.exec("UPDATE adm_raw_events SET source_service_id='other'");
    assert.equal(counts()?.joins, 3);
    db.exec("UPDATE player_events SET player_id='2' WHERE source_line_number=6");
    assert.equal(counts()?.joins, 4);
  } finally {
    db.close();
  }
}

const players = rankPublicPlayers([
  {
    playerName: "xAKA-MINI_KickAs",
    serverName: "NukeTown DEATHMATCH",
    serverSlug: "nuketown-deathmatch",
    kills: 8,
    deaths: 2,
    longestKill: 17.4068,
    lastSeen: "2026-05-15T19:58:08.000Z",
  },
  {
    playerName: "Netfl1xAndK1II",
    serverName: "NukeTown DEATHMATCH",
    serverSlug: "nuketown-deathmatch",
    kills: 2,
    deaths: 8,
    longestKill: 6.96356,
    lastSeen: "2026-05-15T19:54:58.000Z",
  },
]);

assert.equal(players.length, 2);
assert.equal(players[0].rank, 1);
assert.equal(players[0].player_name, "xAKA-MINI_KickAs");
assert.equal(players[0].kills, 8);
assert.equal(players[0].deaths, 2);
assert.equal(players[0].kd, 4);
assert.equal(players[0].kd_label, "4.00");
assert.equal(players[0].longest_kill, 17.4);
assert.equal(players[1].kd, 0.25);

assert.deepEqual(calculateKd(0, 0), { value: null, label: "Awaiting data" });
assert.deepEqual(calculateKd(4, 0), { value: 4, label: "Flawless" });
assert.deepEqual(calculateKd(2, 8), { value: 0.25, label: "0.25" });

const publicLeaderboardSource = readFileSync("functions/_lib/public-leaderboards.ts", "utf8");
assert.match(publicLeaderboardSource, /COALESCE\(death_stats\.deaths, 0\) AS deaths/, "Every kill-ranked player must carry their full death total before the result limit is applied.");
assert.match(publicLeaderboardSource, /GROUP BY death_events\.linked_server_id, COALESCE\(death_events\.victim_id, lower\(death_events\.victim_name\)\)/, "Death totals must be grouped by the same server-scoped player identity used by the ranking.");

const topPlayerWithDeathsOutsideTheDeathTopTen = mergePublicPlayerRows([
  {
    linked_server_id: "nuketown",
    player_key: "aka-mini",
    player_name: "xAKA-MINI_KickAs",
    server_name: "NUKETOWN DEATHMATCH- HTTPS:/DAYZ-NETWORK.COM",
    server_slug: "nuketown-deathmatch",
    kills: 114,
    deaths: 62,
    longest_kill: 47.6,
    last_seen: "2026-10-25T14:00:00.000Z",
  },
], []);
assert.equal(topPlayerWithDeathsOutsideTheDeathTopTen[0]?.deaths, 62, "Kill leaders must keep their exact deaths even when they are absent from a separately ranked death list.");
assert.equal(rankPublicPlayers(topPlayerWithDeathsOutsideTheDeathTopTen, 10)[0]?.kd_label, "1.84");
assert.equal(formatPublicServerName("NUKETOWN DEATHMATCH- HTTPS:/DAYZ-NETWORK.COM"), "NukeTown Deathmatch", "Malformed single-slash URLs must not leak into public server labels.");

const killRows = [
  {
    player_key: "6UDi_1JJT6kT7ZWKpdbggtlbhidMn3_vtINTDfoBY9Q=",
    player_name: "xAKA-MINI_KickAs",
    victim_name: "Netfl1xAndK1II",
    server_name: "NukeTown DEATHMATCH",
    server_slug: "nuketown-deathmatch",
    weapon: "M4-A1",
    distance: 9.97779,
    occurred_at: "2026-05-15T19:47:32.000Z",
  },
  {
    player_key: "A05lJnolLduFHYUSGaa0K81g7ZfYn5Y62WY3lwWfoKk=",
    player_name: "Netfl1xAndK1II",
    victim_name: "xAKA-MINI_KickAs",
    server_name: "NukeTown DEATHMATCH",
    server_slug: "nuketown-deathmatch",
    weapon: "M4-A1",
    distance: 6.96356,
    occurred_at: "2026-05-15T19:45:34.000Z",
  },
  {
    player_key: "6UDi_1JJT6kT7ZWKpdbggtlbhidMn3_vtINTDfoBY9Q=",
    player_name: "xAKA-MINI_KickAs",
    victim_name: "Netfl1xAndK1II",
    server_name: "NukeTown DEATHMATCH",
    server_slug: "nuketown-deathmatch",
    weapon: "M4-A1",
    distance: 17.4068,
    occurred_at: "2026-05-15T19:54:19.000Z",
  },
  {
    player_key: "runner_9_5",
    player_name: "runner_9_5",
    victim_name: "femboi_fkcerxX",
    server_name: "NukeTown DEATHMATCH",
    server_slug: "nuketown-deathmatch",
    weapon: "M4-A1",
    distance: 2.4,
    occurred_at: "2026-05-15T19:59:19.000Z",
  },
];

const longestKills = rankLongestKills(killRows);

assert.equal(longestKills[0].player_name, "xAKA-MINI_KickAs");
assert.equal(longestKills[0].distance, 17.4);
assert.equal(longestKills[0].weapon, "M4-A1");
assert.equal(longestKills.filter((kill) => kill.player_name === "xAKA-MINI_KickAs").length, 1);
assert.equal(new Set(longestKills.map((kill) => kill.player_name)).size, longestKills.length);

const latestKill = selectLatestKill(killRows);
assert.equal(latestKill?.player_name, "runner_9_5");
assert.equal(latestKill?.victim_name, "femboi_fkcerxX");

const score = calculateServerScore({
  kills: 11,
  deaths: 11,
  longestKill: 17.4068,
  uniquePlayers: 9,
  joins: 22,
  statsSyncActive: true,
});
assert.equal(score, 219);

const scoreBreakdown = calculateServerScoreBreakdown({
  kills: 11,
  deaths: 11,
  longestKill: 17.4068,
  uniquePlayers: 9,
  joins: 22,
  statsSyncActive: true,
});
assert.deepEqual(scoreBreakdown, {
  kills_points: 110,
  unique_players_points: 45,
  joins_points: 44,
  longest_kill_points: 17,
  sync_bonus: 25,
  death_penalty: 22,
  final_score: 219,
});

const rankedServers = rankServers([
  { id: "low", kills: 2, deaths: 1, uniquePlayers: 1, joins: 0, longestKill: 10, statsSyncActive: true, lastActivityAt: "2026-05-15T19:00:00.000Z" },
  { id: "high", kills: 11, deaths: 11, uniquePlayers: 9, joins: 22, longestKill: 17.4068, statsSyncActive: true, lastActivityAt: "2026-05-15T20:00:00.000Z" },
]);
assert.equal(rankedServers[0].id, "high");
assert.equal(rankedServers[0].rank, 1);
assert.equal(rankedServers[0].score, 219);

const tiedServers = rankServers([
  { id: "kd", kills: 10, deaths: 2, uniquePlayers: 0, joins: 0, longestKill: 0, statsSyncActive: false, lastActivityAt: "2026-05-15T19:00:00.000Z" },
  { id: "kills", kills: 11, deaths: 7, uniquePlayers: 0, joins: 0, longestKill: 0, statsSyncActive: false, lastActivityAt: "2026-05-15T18:00:00.000Z" },
]);
assert.equal(tiedServers[0].id, "kills");

const noDataServer = rankServers([
  { id: "pending", kills: 0, deaths: 0, uniquePlayers: 0, joins: 0, longestKill: 0, statsSyncActive: false, lastActivityAt: null },
])[0];
assert.equal(noDataServer.score_label, "Pending");

const globallyRankedServers: PublicLeaderboardServer[] = Array.from({ length: 12 }, (_, index) => ({
  rank: index + 1,
  server_id: `server-${index + 1}`,
  server_name: `Server ${index + 1}`,
  slug: `server-${index + 1}`,
  mode: index === 10 ? "DEATHMATCH" : "SURVIVAL",
  category: index === 10 ? "deathmatch" : "survival",
  kills: 120 - index,
  deaths: 40,
  kd: 3,
  kd_label: "3.00",
  longest_kill: 100,
  unique_players: 20,
  joins: 50,
  stats_sync_active: true,
  score: 1000 - index,
  score_label: String(1000 - index),
  score_breakdown: null,
}));
const deathmatchOutsideTopTen = filterRankedPublicServersByMode(globallyRankedServers, "deathmatch", 10);
assert.equal(deathmatchOutsideTopTen.length, 1, "Mode filtering must use the complete bounded ranked-server set.");
assert.equal(deathmatchOutsideTopTen[0].rank, 11, "Mode filtering must preserve the server's global rank.");
assert.equal(filterRankedPublicServersByMode(globallyRankedServers, "all", 10).length, 10);
const canonicalCategoryDiffersFromDisplayMode: PublicLeaderboardServer = {
  ...globallyRankedServers[0],
  mode: "HARDCORE",
  category: "pvp",
};
assert.equal(filterRankedPublicServersByMode([canonicalCategoryDiffersFromDisplayMode], "pvp", 10).length, 1, "Mode filters must use the canonical server category.");
assert.equal(filterRankedPublicServersByMode([canonicalCategoryDiffersFromDisplayMode], "survival", 10).length, 0, "Display mode must not override the canonical category.");
const modes = ["deathmatch", "pvp", "pve", "pvp_pve", "survival"] as const;
const modeRows = modes.map((category) => ({ ...canonicalCategoryDiffersFromDisplayMode, category }));
for (const mode of modes) {
  assert.deepEqual(filterRankedPublicServersByMode(modeRows, mode, 10).map((row) => row.category), [mode]);
}
assert.equal(normalizePublicLeaderboardMode("Official Survival"), "survival");
assert.equal(normalizePublicLeaderboardMode("PvP / PvE"), "pvp_pve");
assert.equal(normalizePublicLeaderboardMode("PvP"), "pvp");
assert.equal(normalizePublicLeaderboardMode("unsupported"), "all");

assert.equal(rankPublicPlayers([]).length, 0);

const pandoraScopedPlayers = rankPublicPlayers([
  {
    playerName: "PandoraAce",
    serverName: "Pandora DayZ",
    serverSlug: "pandora-dayz",
    kills: 3,
    deaths: 1,
    longestKill: 42,
    lastSeen: "2026-05-15T20:15:00.000Z",
  },
]);

assert.equal(pandoraScopedPlayers.length, 1);
assert.equal(pandoraScopedPlayers[0].server_slug, "pandora-dayz");
assert.equal(pandoraScopedPlayers.some((player) => player.server_slug === "nuketown-deathmatch"), false);

const nuketownScopedPlayers = rankPublicPlayers([
  {
    playerName: "xAKA-MINI_KickAs",
    serverName: "NukeTown DEATHMATCH",
    serverSlug: "nuketown-deathmatch",
    kills: 8,
    deaths: 2,
    longestKill: 17.4068,
    lastSeen: "2026-05-15T19:58:08.000Z",
  },
]);

assert.equal(nuketownScopedPlayers.length, 1);
assert.equal(nuketownScopedPlayers[0].server_slug, "nuketown-deathmatch");
assert.equal(nuketownScopedPlayers.some((player) => player.server_slug === "pandora-dayz"), false);

const sameNameDifferentServers = rankPublicPlayers([
  {
    playerName: "SharedPlayer",
    serverName: "Pandora DayZ",
    serverSlug: "pandora-dayz",
    kills: 1,
    deaths: 3,
    longestKill: 11,
    lastSeen: "2026-05-15T21:00:00.000Z",
  },
  {
    playerName: "SharedPlayer",
    serverName: "NukeTown DEATHMATCH",
    serverSlug: "nuketown-deathmatch",
    kills: 6,
    deaths: 1,
    longestKill: 18,
    lastSeen: "2026-05-15T22:00:00.000Z",
  },
]);

assert.equal(sameNameDifferentServers.length, 2);
assert.equal(new Set(sameNameDifferentServers.map((player) => player.server_slug)).size, 2);
assert.equal(sameNameDifferentServers.find((player) => player.server_slug === "pandora-dayz")?.kills, 1);
assert.equal(sameNameDifferentServers.find((player) => player.server_slug === "nuketown-deathmatch")?.kills, 6);

const solo = { kills: 0, deaths: 2, rankedDeaths: 0, joins: 2, uniquePlayers: 1, longestKill: 0, statsSyncActive: true };
assert.equal(calculateServerScore(solo), 34);
assert.equal(calculateServerScore({ ...solo, joins: 3, rankedJoins: 2 }), 34, 'A respawn earns no join points.');
assert.equal(calculateServerScore({ ...solo, deaths: 99 }), 34);
assert.equal(calculateServerScore({ ...solo, rankedDeaths: 1 }), 32);
assert.equal(calculateServerScoreBreakdown(solo).death_penalty, 0);
assert.equal(rankServers([{...solo, id:"a"}, {...solo, id:"b",deaths:0}])[0].id, "a");
void testLeaderboardStatParity().then(
  () => console.log("Public leaderboard ranking tests passed."),
  (error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  },
);

async function testLeaderboardStatParity() {
  const leaderboardStatParityFixture = createLeaderboardStatParityFixture();
  try {
    const { sqlite, env } = leaderboardStatParityFixture;
    // The busy server wins globally. Its automatic mode must never override
    // the selected category, even if the identity-link table is unavailable.
    sqlite.exec(`
      ALTER TABLE linked_servers ADD COLUMN server_category TEXT;
      ALTER TABLE linked_servers ADD COLUMN server_mode TEXT;
      ALTER TABLE linked_servers ADD COLUMN server_type TEXT;
      ALTER TABLE linked_servers ADD COLUMN updated_at TEXT;
      ALTER TABLE linked_servers ADD COLUMN created_at TEXT;
      ALTER TABLE kill_events ADD COLUMN weapon TEXT;
      CREATE TABLE server_stats(linked_server_id TEXT, last_event_at TEXT);
      CREATE TABLE sync_runs(linked_server_id TEXT, status TEXT);
      CREATE TABLE adm_sync_state(linked_server_id TEXT, last_sync_status TEXT);
      CREATE TABLE adm_raw_events(linked_server_id TEXT, source_service_id TEXT, source_adm_file TEXT, source_line_number INTEGER, raw_line TEXT, event_type TEXT);
      ALTER TABLE player_events ADD COLUMN source_service_id TEXT;
      ALTER TABLE player_events ADD COLUMN source_adm_file TEXT;
      ALTER TABLE player_events ADD COLUMN source_line_number INTEGER;
      ALTER TABLE player_events ADD COLUMN raw_line TEXT;
      ALTER TABLE player_profiles ADD COLUMN favourite_weapon TEXT;
      UPDATE linked_servers SET server_category='deathmatch', server_mode='SURVIVAL';
      INSERT INTO linked_servers(id, status, listing_visibility, lifecycle_status, server_name, public_slug, server_type)
        VALUES ('solo', 'live', 'public', 'active_live', 'Campfire', 'campfire', 'Official Survival');
      INSERT INTO player_profiles(id,linked_server_id,player_id,player_name)
        VALUES ('a','solo','solo-1','Solo'),('b','nuketown','dm-1','Arena'),('c','solo','solo-2','JustJoined');
      INSERT INTO player_events(linked_server_id,player_id,player_name,event_type)
        VALUES ('solo','solo-1','Solo','player_died_stats');
    `);
    for (const column of ["kills", "deaths", "longest_kill_distance", "highest_killstreak", "total_time_alive_seconds", "headshots", "combat_logs_count", "rage_quits_count", "spawn_kills_count"]) {
      sqlite.exec(`ALTER TABLE player_profiles ADD COLUMN ${column} INTEGER DEFAULT 0`);
    }
    sqlite.exec("UPDATE player_profiles SET total_time_alive_seconds=10101 WHERE id='b'; UPDATE player_profiles SET total_time_alive_seconds=5400, deaths=1 WHERE id='a'");
    sqlite.exec(readFileSync("migrations/0011_build_events_and_event_stats.sql", "utf8"));
    let activeMetrics = 0;
    let peakMetrics = 0;
    let metricQueries = 0;
    const measuredEnv = { ...env, DB: { prepare(sql: string) {
      const statement = env.DB!.prepare(sql);
      if (!sql.includes(" AS metric_value")) return statement;
      return { bind(...args: unknown[]) {
        const bound = statement.bind(...args);
        return { async all() {
          activeMetrics += 1;
          peakMetrics = Math.max(peakMetrics, activeMetrics);
          metricQueries += 1;
          try { await new Promise((resolve) => setTimeout(resolve, 1)); return await bound.all(); }
          finally { activeMetrics -= 1; }
        } };
      } };
    } } } as unknown as Env;
    const scoped = await getPublicLeaderboardsPayload(measuredEnv, true, { mode: "survival" });
    assert.ok(peakMetrics <= 2, `Expected at most two telemetry queries at once, got ${peakMetrics}.`);
    assert.ok(metricQueries >= 11 && metricQueries <= 22, `Expected one query per metric, allowing missing-link fallback; got ${metricQueries}.`);
    assert.deepEqual(scoped.top_servers.map(s => [s.slug, s.rank, s.deaths, s.ranked_deaths]), [["campfire", 2, 1, 0]]);
    assert.equal(scoped.best_overall_kill, null);
    assert.equal(scoped.latest_kill, null);
    assert.deepEqual(scoped.top_players, []);
    assert.deepEqual(scoped.personal_best_kills, []);
    assert.deepEqual(scoped.build_leaderboard.map(row => row.slug), ["campfire"]);
    assert.deepEqual(scoped.player_leaderboards.total_survival_time_alive.map(p => [p.rank,p.player_name,p.total_time_alive_seconds,p.kd_label]), [[1,"Solo",5400,"Awaiting data"]]);
    assert.deepEqual(scoped.selected_metric_leaderboard, scoped.player_leaderboards.total_kills, "The selected board must reuse the identical computed metric board.");
    for (const rows of Object.values(scoped.player_leaderboards)) assert.ok(rows.every(row => row.server_slug === "campfire"));
    const directory = await getPublicLeaderboardsPayload(env, true, { mode: "survival", directory: "players", metric: "total_survival_time_alive" });
    assert.deepEqual(directory.top_players, scoped.player_leaderboards.total_survival_time_alive);
    const guestSql: string[] = [];
    const guestEnv = { ...env, DB: { prepare(sql: string) { guestSql.push(sql); return env.DB!.prepare(sql); } } } as unknown as Env;
    const preview = await getPublicLeaderboardsPayload(guestEnv, false, { mode: "survival" });
    assert.deepEqual(preview.player_leaderboards.total_survival_time_alive, []);
    assert.deepEqual(preview.top_servers, scoped.top_servers.map((server) => ({ ...server, score_breakdown: null })));
    assert.deepEqual({ ...preview, updated_at: null }, { ...applyLeaderboardsAccess(scoped, false), updated_at: null }, "The fast guest response must match the existing redacted contract.");
    assert.equal(guestSql.length, 1, "A guest overview needs only the server ranking query.");
    assert.doesNotMatch(guestSql.join("\n"), /CREATE\s+(TABLE|INDEX)/i, "Guest leaderboard requests must not attempt schema writes.");
    let failedMetricAttempts = 0;
    const failingEnv = { ...env, DB: { prepare(sql: string) {
      if (!sql.includes(" AS metric_value")) return env.DB!.prepare(sql);
      return { bind() { return { async all() {
        failedMetricAttempts += 1;
        if (failedMetricAttempts === 1) throw new Error("simulated metric failure");
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { results: [] };
      } }; } };
    } } } as unknown as Env;
    await assert.rejects(getPublicLeaderboardsPayload(failingEnv, true, { mode: "survival" }), /simulated metric failure/);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(failedMetricAttempts, 2, "A failed metric must stop the queue after the two in-flight queries settle.");
    const other = await getPublicLeaderboardsPayload(env, true, { mode: "deathmatch" });
    assert.equal(other.best_overall_kill?.distance, 47.6);
    assert.equal(other.top_players[0]?.server_slug, "nuketown-deathmatch");
    sqlite.exec(`
      CREATE TABLE player_game_identity_links(linked_server_id TEXT, player_profile_id TEXT, player_id TEXT, discord_id TEXT, status TEXT, revoked_at TEXT);
      CREATE TABLE users(id TEXT, discord_id TEXT, avatar TEXT);
      CREATE TABLE player_public_profiles(user_id TEXT, handle TEXT, status TEXT);
      CREATE TABLE player_profile_privacy_preferences(user_id TEXT, public_profile_enabled INTEGER);
      CREATE TABLE player_public_discord_identity_preferences(user_id TEXT, enabled INTEGER);
      UPDATE player_profiles SET player_id='aka-mini' WHERE id='b';
      INSERT INTO player_game_identity_links VALUES ('nuketown','b','aka-mini','fixture-discord','active',NULL);
      INSERT INTO users VALUES ('fixture-user','fixture-discord',NULL);
      INSERT INTO player_public_profiles VALUES ('fixture-user','fixture-player','active');
      INSERT INTO player_profile_privacy_preferences VALUES ('fixture-user',1);
      INSERT INTO player_public_discord_identity_preferences VALUES ('fixture-user',0);
      INSERT INTO kill_events(id,linked_server_id,killer_id,killer_name,victim_id,victim_name,distance,occurred_at,created_at)
        VALUES ('latest-fixture','nuketown','aka-mini','xAKA-MINI_KickAs','v','Victim',1.5,NULL,'2026-12-30T17:00:00Z');
    `);
    const linked = await getPublicLeaderboardsPayload(env, true, { mode: "deathmatch" });
    assert.equal(linked.latest_kill?.player_name, "xAKA-MINI_KickAs");
    assert.equal(linked.latest_kill?.distance, 1.5);
    assert.equal(linked.latest_kill?.player_public_profile_href, "/players/fixture-player");
    assert.equal(linked.best_overall_kill?.distance, 47.6, "The latest event must not replace the longest-kill result.");
    assert.equal(linked.personal_best_kills[0]?.player_public_profile_href, "/players/fixture-player");
    sqlite.exec("UPDATE player_profile_privacy_preferences SET public_profile_enabled=0 WHERE user_id='fixture-user'");
    const hidden = await getPublicLeaderboardsPayload(env, true, { mode: "deathmatch" });
    assert.equal(hidden.latest_kill?.player_public_profile_href, null, "Disabled public profiles must not be linked from latest kills.");
    assert.equal(hidden.personal_best_kills[0]?.player_public_profile_href, null, "Disabled public profiles must not be linked from records.");
    for (const mode of ["pvp","pve","pvp_pve"] as const) {
      const empty = await getPublicLeaderboardsPayload(env, true, { mode });
      assert.deepEqual(empty.top_servers, []);
      assert.equal(empty.latest_kill, null);
      assert.deepEqual(empty.player_leaderboards.total_survival_time_alive, []);
    }
    sqlite.exec("DELETE FROM kill_events WHERE id='latest-fixture'");
    const compactPlayers = await getPublicServerLeaderboardById(leaderboardStatParityFixture.env, "nuketown", 10);
    const fullPlayers = await getPublicServerLeaderboardById(leaderboardStatParityFixture.env, "nuketown", 250);
    const compactLeader = compactPlayers.find((player) => player.player_name === "xAKA-MINI_KickAs");
    const fullLeader = fullPlayers.find((player) => player.player_name === "xAKA-MINI_KickAs");

    assert.equal(compactLeader?.kills, 114, "The compact leaderboard fixture must retain its highest kill leader.");
    assert.equal(compactLeader?.deaths, 63, "The compact leaderboard must retain a kill leader's complete death total outside the death Top 10.");
    assert.equal(compactLeader?.kd_label, "1.81");
    assert.deepEqual(
      { kills: compactLeader?.kills, deaths: compactLeader?.deaths, kd: compactLeader?.kd_label },
      { kills: fullLeader?.kills, deaths: fullLeader?.deaths, kd: fullLeader?.kd_label },
      "Compact and full server leaderboards must expose identical stats for their shared players.",
    );
    const zeroDeathAttackers = fullPlayers
      .filter((player) => player.player_name.startsWith("Attacker "))
      .sort((left, right) => left.player_name.localeCompare(right.player_name));
    assert.equal(zeroDeathAttackers.length, 62, "Multiple killers without deaths must remain distinct leaderboard rows.");
    assert.ok(zeroDeathAttackers.every((player) => player.kills === 1 && player.deaths === 0 && player.kd_label === "Flawless"));
  } finally {
    leaderboardStatParityFixture.close();
  }
}

function createLeaderboardStatParityFixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE linked_servers (
      id TEXT PRIMARY KEY,
      status TEXT,
      listing_visibility TEXT,
      merged_into_server_id TEXT,
      lifecycle_status TEXT,
      display_name TEXT,
      hostname TEXT,
      server_name TEXT,
      nitrado_service_name TEXT,
      public_slug TEXT
    );
    CREATE TABLE kill_events (
      id TEXT PRIMARY KEY,
      linked_server_id TEXT,
      killer_id TEXT,
      killer_name TEXT,
      victim_id TEXT,
      victim_name TEXT,
      distance REAL,
      occurred_at TEXT,
      created_at TEXT
    );
    CREATE TABLE player_events(linked_server_id TEXT, player_id TEXT, player_name TEXT, event_type TEXT, occurred_at TEXT, created_at TEXT);
    CREATE TABLE player_profiles (
      id TEXT PRIMARY KEY,
      linked_server_id TEXT,
      player_id TEXT,
      player_name TEXT,
      discord_id TEXT,
      last_seen_at TEXT,
      updated_at TEXT,
      created_at TEXT
    );
    INSERT INTO linked_servers (
      id, status, listing_visibility, merged_into_server_id, lifecycle_status,
      display_name, server_name, public_slug
    ) VALUES (
      'nuketown', 'live', 'public', NULL, 'active_live',
      'NUKETOWN DEATHMATCH- HTTPS:/DAYZ-NETWORK.COM', 'NukeTown Deathmatch', 'nuketown-deathmatch'
    );
  `);

  const insertKill = sqlite.prepare(`
    INSERT INTO kill_events (
      id, linked_server_id, killer_id, killer_name, victim_id, victim_name, distance, occurred_at, created_at
    ) VALUES (?, 'nuketown', ?, ?, ?, ?, ?, ?, ?)
  `);
  let eventIndex = 0;
  const insert = (killerId: string, killerName: string, victimId: string, victimName: string, distance = 10) => {
    eventIndex += 1;
    const occurredAt = `2026-10-25T14:${String(eventIndex % 60).padStart(2, "0")}:00.000Z`;
    insertKill.run(`event-${eventIndex}`, killerId, killerName, victimId, victimName, distance, occurredAt, occurredAt);
  };

  for (let index = 0; index < 114; index += 1) {
    insert("aka-mini", "xAKA-MINI_KickAs", `target-${index}`, `Target ${index}`, 47.6);
  }
  for (let index = 0; index < 62; index += 1) {
    insert(`attacker-${index}`, `Attacker ${index}`, "aka-mini", "xAKA-MINI_KickAs");
  }
  for (let playerIndex = 0; playerIndex < 10; playerIndex += 1) {
    for (let deathIndex = 0; deathIndex < 63 + playerIndex; deathIndex += 1) {
      insert(`heavy-killer-${playerIndex}`, `Heavy Killer ${playerIndex}`, `heavy-victim-${playerIndex}`, `Heavy Victim ${playerIndex}`);
    }
  }

  sqlite.exec(`
    INSERT INTO player_events VALUES
      ('nuketown', 'aka-mini', 'xAKA-MINI_KickAs', 'player_suicide', '2026-10-25T15:00:00Z', NULL),
      ('nuketown', 'aka-mini', 'xAKA-MINI_KickAs', 'player_died_stats', '2026-10-25T15:00:00Z', NULL),
      ('nuketown', 'aka-mini', 'xAKA-MINI_KickAs', 'player_killed_environment', '2026-10-25T16:00:00Z', NULL),
      ('other', 'aka-mini', 'xAKA-MINI_KickAs', 'player_suicide', '2026-10-25T15:00:00Z', NULL);
  `);
  const prepare = (sql: string, bindings: unknown[] = []) => ({
    bind: (...values: unknown[]) => prepare(sql, values),
    run: async () => sqlite.prepare(sql).run(...bindings),
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...bindings) as T[], success: true }),
    first: async <T>() => sqlite.prepare(sql).get(...bindings) as T | null,
  });
  return {
    sqlite,
    env: { DB: { prepare } } as unknown as Env,
    close: () => sqlite.close(),
  };
}
