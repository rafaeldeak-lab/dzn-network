import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { getCachedPublicAdmStatsSummary } from "../functions/_lib/public-adm-summary-cache";
import type { PublicAdmStatsSummary } from "../functions/_lib/server-stats";
import type { Env } from "../functions/_lib/types";

type Sqlite = {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): { get(...args: unknown[]): Record<string, unknown> | undefined; run(...args: unknown[]): unknown };
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

async function main() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`CREATE TABLE public_api_snapshots (
    snapshot_key TEXT PRIMARY KEY, access_level TEXT NOT NULL, payload_json TEXT NOT NULL,
    generated_at TEXT NOT NULL, expires_at TEXT, created_at TEXT, updated_at TEXT
  );
  CREATE TABLE linked_servers (id TEXT, status TEXT, listing_visibility TEXT, lifecycle_status TEXT, merged_into_server_id TEXT);
  CREATE TABLE kill_events (linked_server_id TEXT, victim_name TEXT, killer_name TEXT, distance REAL, occurred_at TEXT, created_at TEXT);
  CREATE TABLE player_events (linked_server_id TEXT, player_name TEXT, event_type TEXT, occurred_at TEXT, created_at TEXT);
  CREATE TABLE player_profiles (linked_server_id TEXT);
  CREATE TABLE build_events (linked_server_id TEXT, occurred_at TEXT, created_at TEXT);
  INSERT INTO linked_servers VALUES ('server', 'live', 'public', 'active_live', NULL);
  INSERT INTO player_events VALUES ('server', 'Ranger', 'player_connected', '2027-01-02T11:00:00Z', NULL);
  INSERT INTO kill_events VALUES ('server', 'Bandit', 'Ranger', 42, '2027-01-02T11:00:00Z', NULL);`);
  let canonicalPlayerQueries = 0;
  const db = {
    prepare(sql: string) {
      if (/FROM player_events\s+WHERE linked_server_id IN/i.test(sql)) canonicalPlayerQueries++;
      const statement = (values: unknown[] = []) => ({
        bind(...args: unknown[]) { return statement(args); },
        async first() { return sqlite.prepare(sql).get(...values) ?? null; },
        async run() { sqlite.prepare(sql).run(...values); return { success: true }; },
      });
      return statement();
    },
  } as unknown as D1Database;
  const env = { DB: db } as Env;
  let now = Date.parse("2027-01-02T12:00:00Z"), calls = 0;
  const summary = (kills: number): PublicAdmStatsSummary => ({
    killsTracked: kills, deathsTracked: 4, joinsTracked: 9, disconnectsTracked: 3,
    uniquePlayersTracked: 7, longestKill: 42, totalEventsTracked: 23, latestEventAt: null,
  });
  const calculate = async () => summary(++calls);
  const get = () => getCachedPublicAdmStatsSummary(env, { now: () => now, calculate });

  assert.equal((await get()).killsTracked, 1, "missing cache computes the canonical totals");
  assert.equal((await get()).killsTracked, 1, "a second request reuses the shared aggregate");
  assert.equal(calls, 1);
  now += 59_999;
  assert.equal((await get()).killsTracked, 1);
  now += 1;
  assert.equal((await get()).killsTracked, 2, "the aggregate expires after 60 seconds");
  sqlite.prepare("UPDATE public_api_snapshots SET payload_json = ?").run('{"killsTracked":999}');
  assert.equal((await get()).killsTracked, 3, "incomplete snapshots do not replace canonical totals");
  sqlite.prepare("UPDATE public_api_snapshots SET generated_at = ?").run(new Date(now + 1000).toISOString());
  assert.equal((await get()).killsTracked, 4, "future timestamps do not extend freshness");
  sqlite.exec("DELETE FROM public_api_snapshots");
  const realQuery = () => getCachedPublicAdmStatsSummary(env, { now: () => now });
  const actual = await realQuery();
  assert.equal(actual.killsTracked, 1);
  assert.equal(actual.joinsTracked, 1);
  assert.equal(canonicalPlayerQueries, 1, "the real canonical player query runs on a cold cache");
  assert.deepEqual(await realQuery(), actual);
  assert.equal(canonicalPlayerQueries, 1, "a warm cache avoids rerunning the real canonical player query");
  sqlite.exec("INSERT INTO player_events VALUES ('server', 'Ranger', 'player_connected', '2027-01-02T11:01:00Z', NULL)");
  now += 60_000;
  assert.equal((await realQuery()).joinsTracked, 2, "the canonical query picks up new events after expiry");
  assert.equal(canonicalPlayerQueries, 2);
  sqlite.exec("DROP TABLE public_api_snapshots");
  assert.equal((await get()).killsTracked, 5, "an unavailable snapshot store falls back to the canonical query");
  assert.ok(Number.isNaN((await getCachedPublicAdmStatsSummary(env, { calculate: async () => ({ ...summary(1), killsTracked: NaN }) })).killsTracked), "cache failure preserves existing live-query behaviour");
  sqlite.close();
  console.log("Public ADM summary cache tests passed (local SQLite; no production usage measured).");
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
