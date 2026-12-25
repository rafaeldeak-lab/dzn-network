import assert from "node:assert/strict";
import { onRequestGet } from "../functions/api/servers/[serverId]/dashboard/live-stats";
import type { Env, PagesContext } from "../functions/_lib/types";

type ServerFixture = {
  id: string;
  userId: string;
  kills: number;
  deaths: number;
  joins: number;
  disconnects: number;
  uniquePlayers: number;
  longestKill: number;
  latestKillAt: string | null;
  latestPlayerAt: string | null;
};

const fixtures: Record<string, ServerFixture> = {
  nuketown: {
    id: "nuketown",
    userId: "owner-user",
    kills: 1657,
    deaths: 2449,
    joins: 2797,
    disconnects: 585,
    uniquePlayers: 443,
    longestKill: 84.6898,
    latestKillAt: "2026-06-24T06:47:00.000Z",
    latestPlayerAt: "2026-06-24T06:40:00.000Z",
  },
  pandora: {
    id: "pandora",
    userId: "owner-user",
    kills: 3,
    deaths: 9,
    joins: 195,
    disconnects: 0,
    uniquePlayers: 38,
    longestKill: 0,
    latestKillAt: "2026-06-23T10:00:00.000Z",
    latestPlayerAt: "2026-06-23T12:00:00.000Z",
  },
  warlords: {
    id: "warlords",
    userId: "owner-user",
    kills: 0,
    deaths: 0,
    joins: 0,
    disconnects: 0,
    uniquePlayers: 0,
    longestKill: 0,
    latestKillAt: null,
    latestPlayerAt: null,
  },
};
const FRESH_RANK_TIMESTAMP = new Date().toISOString();
const STALE_RANK_TIMESTAMP = new Date(Date.now() - (2 * 60 * 60 * 1000)).toISOString();

class MemoryD1 {
  constructor(
    private readonly userId = "owner-user",
    private readonly failRank = false,
    private readonly legacyRankSchema = false,
    private readonly rankTimestamp: string | null = FRESH_RANK_TIMESTAMP,
  ) {}

  prepare(sql: string) {
    return new MemoryD1Statement(this, sql);
  }

  first(sql: string, bindings: unknown[]) {
    const normalized = sql.replace(/\s+/g, " ");
    const serverId = String(bindings.at(-1) ?? "");
    const server = fixtures[serverId];

    if (normalized.includes("FROM sessions") && normalized.includes("JOIN users")) {
      return { id: this.userId, discord_id: "owner-discord", username: "Owner", avatar: null };
    }

    if (normalized.includes("FROM linked_servers") && normalized.includes("user_id")) {
      return server ? { id: server.id, user_id: server.userId, guild_id: `${server.id}-guild` } : null;
    }

    if (normalized.includes("AS player_events") && normalized.includes("AS stats_active")) {
      return {
        kills: server?.kills ?? 0,
        deaths: server?.deaths ?? 0,
        ranked_deaths: (server?.kills ?? 0) + (serverId === 'nuketown' ? 5 : 0),
        ranked_joins: (server?.joins ?? 0) - (serverId === 'pandora' ? 1 : 0),
        joins: server?.joins ?? 0,
        disconnects: server?.disconnects ?? 0,
        player_events: (server?.joins ?? 0) + (server?.disconnects ?? 0),
        unique_players: server?.uniquePlayers ?? 0,
        longest_kill: server?.longestKill ?? 0,
        latest_kill_at: server?.latestKillAt ?? null,
        latest_player_event_at: server?.latestPlayerAt ?? null,
        build_events: 0,
        latest_build_at: null,
        stats_active: server && (server.kills || server.joins || server.uniquePlayers || server.latestKillAt || server.latestPlayerAt) ? 1 : 0,
      };
    }

    if (normalized.includes("FROM server_public_cache")) {
      if (this.failRank) throw new Error("rank snapshot unavailable");
      if (this.legacyRankSchema && normalized.includes("network_rank_updated_at")) {
        throw new Error("no such column: network_rank_updated_at");
      }
      const rank = rankFixtures().find((row) => `${row.id}-guild` === String(bindings[0]))?.rank ?? null;
      return {
        network_rank: rank,
        network_rank_updated_at: this.rankTimestamp,
        updated_at: "2026-06-24T06:51:00.000Z",
      };
    }

    if (normalized.includes("COUNT(*) AS kills") && normalized.includes("FROM kill_events")) {
      return {
        kills: server?.kills ?? 0,
        kill_deaths: server?.deaths ?? 0,
        longest_kill: server?.longestKill ?? 0,
      };
    }

    if (normalized.includes("event_type = 'player_connected'") && normalized.includes("other_deaths")) {
      return {
        joins: server?.joins ?? 0,
        disconnects: server?.disconnects ?? 0,
        other_deaths: 0,
        total: (server?.joins ?? 0) + (server?.disconnects ?? 0),
      };
    }

    if (normalized.includes("COUNT(*) AS total FROM player_profiles")) {
      return { total: server?.uniquePlayers ?? 0 };
    }

    if (normalized.includes("COUNT(*) AS total FROM build_events")) {
      return { total: 0 };
    }

    if (normalized.includes("MAX(COALESCE(occurred_at, created_at)) AS latest_at FROM kill_events")) {
      return { latest_at: server?.latestKillAt ?? null };
    }

    if (normalized.includes("MAX(COALESCE(occurred_at, created_at)) AS latest_at FROM player_events")) {
      return { latest_at: server?.latestPlayerAt ?? null };
    }

    if (normalized.includes("MAX(COALESCE(occurred_at, created_at)) AS latest_at FROM build_events")) {
      return { latest_at: null };
    }

    if (normalized.includes("END AS active")) {
      return { active: server && (server.kills || server.joins || server.uniquePlayers || server.latestKillAt || server.latestPlayerAt) ? 1 : 0 };
    }

    if (normalized.includes("WITH server_scope")) {
      const rank = rankFixtures().find((row) => row.id === serverId)?.rank ?? null;
      return { rank };
    }

    return null;
  }

  all() {
    return [];
  }
}

class MemoryD1Statement {
  private bindings: unknown[] = [];

  constructor(private readonly db: MemoryD1, private readonly sql: string) {}

  bind(...bindings: unknown[]) {
    this.bindings = bindings;
    return this;
  }

  async first<T>() {
    return this.db.first(this.sql, this.bindings) as T | null;
  }

  async all<T>() {
    return { results: this.db.all() as T[] };
  }

  async run() {
    return { success: true };
  }
}

function score(server: ServerFixture) {
  const syncBonus = server.kills || server.joins || server.uniquePlayers ? 25 : 0;
  return Math.max(0, (server.kills * 10) + (server.uniquePlayers * 5) + ((server.joins - (server.id === 'pandora' ? 1 : 0)) * 2) + Math.round(server.longestKill) + syncBonus - ((server.kills + (server.id === 'nuketown' ? 5 : 0)) * 2));
}

function rankFixtures() {
  return Object.values(fixtures)
    .map((server) => ({ ...server, score: score(server) }))
    .sort((a, b) => b.score - a.score || b.kills - a.kills)
    .map((server, index) => ({ id: server.id, rank: index + 1 }));
}

function makeContext(serverId: string, db: MemoryD1, cookie = "dzn_session=test-session"): PagesContext {
  return {
    request: new Request(`https://dzn.test/api/servers/${serverId}/dashboard/live-stats`, {
      headers: cookie ? { cookie } : undefined,
    }),
    env: {
      DB: db,
      SESSION_SECRET: "unit-test-secret",
    } as unknown as Env,
    params: { serverId },
    waitUntil: () => undefined,
    next: () => Promise.resolve(new Response(null)),
    data: {},
  };
}

async function readJson(response: Response) {
  return await response.json() as {
    ok: boolean;
    server_id?: string;
    source?: string;
    generated_at?: string;
    latest_event_at?: string | null;
    rank_source?: string;
    rank_generated_at?: string | null;
    rank_stale?: boolean;
    stats?: {
      kills: number;
      deaths: number;
      joins: number;
      disconnects: number;
      unique_players: number;
      longest_kill: number;
      total_events_tracked: number;
      score: number;
      score_label: string;
      rank: number | null;
    };
    error_code?: string;
  };
}

async function main() {
  const unauthenticated = await onRequestGet(makeContext("nuketown", new MemoryD1(), ""));
  assert.equal(unauthenticated.status, 403, "Live stats must reject unauthenticated requests.");

  const crossOwner = await onRequestGet(makeContext("nuketown", new MemoryD1("other-user")));
  assert.equal(crossOwner.status, 403, "Live stats must reject cross-owner requests.");

  for (const serverId of ["nuketown", "pandora", "warlords"] as const) {
    const response = await onRequestGet(makeContext(serverId, new MemoryD1()));
    assert.equal(response.status, 200, `${serverId} owner request should succeed.`);
    assert.match(response.headers.get("cache-control") ?? "", /private, no-store, no-cache, must-revalidate/);

    const body = await readJson(response);
    const expected = fixtures[serverId];
    assert.equal(body.ok, true);
    assert.equal(body.server_id, serverId);
    assert.equal(body.source, "canonical-adm-events");
    assert.equal(body.rank_source, "leaderboard_snapshot");
    assert.equal(body.rank_generated_at, FRESH_RANK_TIMESTAMP);
    assert.equal(body.rank_stale, false);
    assert.equal(typeof body.generated_at, "string");
    assert.equal(body.latest_event_at, [expected.latestKillAt, expected.latestPlayerAt].filter(Boolean).sort().at(-1) ?? null);
    assert.equal(body.stats?.kills, expected.kills);
    assert.equal(body.stats?.deaths, expected.deaths);
    assert.equal(body.stats?.joins, expected.joins);
    assert.equal(body.stats?.disconnects, expected.disconnects);
    assert.equal(body.stats?.unique_players, expected.uniquePlayers);
    assert.equal(body.stats?.longest_kill, expected.longestKill);
    assert.equal(body.stats?.total_events_tracked, expected.kills + expected.joins + expected.disconnects);
    assert.equal(body.stats?.score, score(expected));
    assert.equal(body.stats?.score_label, String(score(expected)));
    assert.equal(body.stats?.rank, rankFixtures().find((row) => row.id === serverId)?.rank ?? null);
  }

  const rankFailureResponse = await onRequestGet(makeContext("nuketown", new MemoryD1("owner-user", true)));
  assert.equal(rankFailureResponse.status, 200, "Rank lookup failure must not fail canonical live stats.");
  const rankFailureBody = await readJson(rankFailureResponse);
  assert.equal(rankFailureBody.ok, true);
  assert.equal(rankFailureBody.stats?.kills, fixtures.nuketown.kills);
  assert.equal(rankFailureBody.stats?.rank, null);
  assert.equal(rankFailureBody.rank_source, "unavailable");
  assert.equal(rankFailureBody.rank_generated_at, null);
  assert.equal(rankFailureBody.rank_stale, true);

  const legacySchemaResponse = await onRequestGet(makeContext("nuketown", new MemoryD1("owner-user", false, true)));
  assert.equal(legacySchemaResponse.status, 200, "A pre-migration cache schema must still return the stored rank.");
  const legacySchemaBody = await readJson(legacySchemaResponse);
  assert.equal(legacySchemaBody.stats?.rank, rankFixtures().find((row) => row.id === "nuketown")?.rank ?? null);
  assert.equal(legacySchemaBody.rank_generated_at, "2026-06-24T06:51:00.000Z");
  assert.equal(legacySchemaBody.rank_stale, false);

  const uninitializedRankResponse = await onRequestGet(makeContext("nuketown", new MemoryD1("owner-user", false, false, null)));
  assert.equal(uninitializedRankResponse.status, 200, "A migrated cache row without a rank timestamp must still return its stored rank.");
  const uninitializedRankBody = await readJson(uninitializedRankResponse);
  assert.equal(uninitializedRankBody.stats?.rank, rankFixtures().find((row) => row.id === "nuketown")?.rank ?? null);
  assert.equal(uninitializedRankBody.rank_generated_at, null);
  assert.equal(uninitializedRankBody.rank_stale, true);

  const staleRankResponse = await onRequestGet(makeContext("nuketown", new MemoryD1("owner-user", false, false, STALE_RANK_TIMESTAMP)));
  assert.equal(staleRankResponse.status, 200, "An older durable rank snapshot must not fail canonical live stats.");
  const staleRankBody = await readJson(staleRankResponse);
  assert.equal(staleRankBody.stats?.rank, rankFixtures().find((row) => row.id === "nuketown")?.rank ?? null);
  assert.equal(staleRankBody.rank_generated_at, STALE_RANK_TIMESTAMP);
  assert.equal(staleRankBody.rank_stale, true, "An older durable rank snapshot must be reported as stale.");

  console.log("Dashboard live-stats endpoint tests passed.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
