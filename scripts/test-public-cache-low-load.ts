import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { readPublicApiCache, writePublicApiCache } from "../functions/_lib/public-api-cache";
import { onRequest as serversRequest } from "../functions/api/public/servers";
import { onRequest as leaderboardRequest } from "../functions/api/public/leaderboards";
import type { Env } from "../functions/_lib/types";

type SqliteDatabase = {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): {
    run(...values: unknown[]): unknown;
    get(...values: unknown[]): Record<string, unknown> | undefined;
  };
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => SqliteDatabase };
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(readFileSync("migrations/0028_public_stats_snapshots.sql", "utf8"));
sqlite.exec(readFileSync("migrations/0029_public_api_snapshots.sql", "utf8"));
const statements: string[] = [];
const prepare = (sql: string, bindings: unknown[] = []) => {
  statements.push(sql);
  return {
    bind: (...values: unknown[]) => prepareBound(sql, values),
    run: async () => sqlite.prepare(sql).run(...bindings),
    first: async () => sqlite.prepare(sql).get(...bindings) ?? null,
  };
};
const prepareBound = (sql: string, bindings: unknown[]) => ({
  run: async () => sqlite.prepare(sql).run(...bindings),
  first: async () => sqlite.prepare(sql).get(...bindings) ?? null,
});
const env = { DB: { prepare } } as unknown as Env;

async function main() {
  try {
    const payload = { servers: [{ name: "Example", public_profile_href: "/players/old" }] };
    await writePublicApiCache(env, "servers:full", payload, "2026-12-30T12:00:00.000Z", "full", { schemaProvisioned: true });
    const full = await readPublicApiCache<typeof payload>(env, "servers:full", { schemaProvisioned: true });
    assert.deepEqual(full?.payload, { servers: [{ name: "Example" }] }, "Snapshots must still strip volatile profile links.");
    assert.equal(await readPublicApiCache(env, "servers:preview", { schemaProvisioned: true }), null, "Preview and full snapshots stay separate.");
    assert.ok(statements.every((sql) => !/\b(CREATE|ALTER|DROP)\b/i.test(sql)), "Provisioned cache paths must not run schema writes.");
    assert.equal(statements.filter((sql) => /^\s*INSERT/i.test(sql)).length, 1);
    await checkOverloadFallback(serversRequest, "servers", { servers: [{ linked_server_id: "fixture-server" }] });
    await checkOverloadFallback(leaderboardRequest, "leaderboards", { top_servers: [{ server_id: "fixture-server" }] });
    console.log("Public cache read/write isolation and low-load checks passed.");
  } finally {
    sqlite.close();
  }
}

async function checkOverloadFallback(handler: typeof serversRequest, surface: string, cachedPayload: object) {
  const calls: string[] = [];
  const fakeDb = { prepare(sql: string) {
    calls.push(sql);
    return {
      bind(key: string) {
        return { async first() {
          if (sql.includes("public_api_snapshots") && key === `${surface}:preview`) {
            return { payload_json: JSON.stringify(cachedPayload), generated_at: "2026-12-30T12:00:00.000Z" };
          }
          return null;
        } };
      },
      async all() { throw new Error("simulated database overload"); },
    };
  } };
  const response = await handler({ request: new Request(`https://example.test/api/public/${surface}`), env: { DB: fakeDb } } as never);
  const body = await response.json() as { source?: string; stale?: boolean; fallback_reason?: string };
  assert.equal(body.source, "snapshot", `${surface} should serve its last-good snapshot during an overload.`);
  assert.equal(body.stale, true);
  assert.equal(body.fallback_reason, "live_query_failed_using_snapshot");
  assert.ok(calls.every((sql) => !/\b(CREATE|ALTER|DROP)\b/i.test(sql)), `${surface} fallback must not attempt DDL.`);
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
