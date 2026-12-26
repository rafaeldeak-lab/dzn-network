import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { onRequestGet, onRequestPost } from "../functions/api/owner/autopilot-status";
import { hmacSha256 } from "../functions/_lib/crypto";
import type { Env, PagesContext } from "../functions/_lib/types";
import { parseAutopilotStatus, reportIsFresh } from "../lib/autopilot-status";
import { reportHostSnapshot, reportHostStatus } from "./autodev/host-status-reporter";

async function main() {
  const { DatabaseSync } = createRequire(`${process.cwd()}/package.json`)("node:sqlite") as {
    DatabaseSync: new (path: string) => { exec(sql: string): void; close(): void; prepare(sql: string): {
      run(...args: (string | number | null)[]): unknown; get(...args: (string | number | null)[]): unknown;
      all(...args: (string | number | null)[]): unknown[];
    } };
  };
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("migrations/0118_autopilot_status.sql", "utf8"));
  sqlite.exec("CREATE TABLE users (id TEXT, discord_id TEXT, username TEXT, avatar TEXT); CREATE TABLE sessions (user_id TEXT, session_token_hash TEXT, expires_at TEXT);");
  const hash = await hmacSha256("owner-session", "session-secret");
  const otherHash = await hmacSha256("other-session", "session-secret");
  sqlite.prepare("INSERT INTO users VALUES (?, ?, ?, ?)").run("owner", "111", "owner", null);
  sqlite.prepare("INSERT INTO users VALUES (?, ?, ?, ?)").run("other", "222", "other", null);
  sqlite.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("owner", hash, "2999-01-01 00:00:00");
  sqlite.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("other", otherHash, "2999-01-01 00:00:00");
  const db = {
    prepare(query: string) {
      const statement = sqlite.prepare(query);
      let args: (string | number | null)[] = [];
      const bound = {
        bind(...values: (string | number | null)[]) { args = values; return bound; },
        async first() { return statement.get(...args) ?? null; },
        async all() { return { success: true, results: statement.all(...args), meta: {} }; },
        async run() { statement.run(...args); return { success: true, meta: {} }; },
      };
      return bound;
    },
  };
  const runnerSecret = "r".repeat(48), watchdogSecret = "w".repeat(48);
  const env = { DB: db, SESSION_SECRET: "session-secret", DZN_PLATFORM_OWNER_DISCORD_IDS: "111",
    DZN_AUTOPILOT_RUNNER_STATUS_SECRET: runnerSecret, DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET: watchdogSecret } as unknown as Env;
  const context = (request: Request): PagesContext => ({ request, env, params: {}, data: {}, waitUntil() {}, next: async () => new Response() });
  const post = (component: string, secret: string, state: string) => onRequestPost(context(new Request("https://dzn.test/api/owner/autopilot-status", {
    method: "POST", headers: { authorization: `Bearer ${secret}`, "x-dzn-autopilot-component": component }, body: JSON.stringify({ state }),
  })));
  assert.equal((await post("runner", watchdogSecret, "ready")).status, 401);
  assert.equal((await post("watchdog", runnerSecret, "ready")).status, 401);
  env.DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET = runnerSecret;
  assert.equal((await post("runner", runnerSecret, "ready")).status, 401);
  env.DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET = watchdogSecret;
  env.DZN_AUTOPILOT_BROKER_STATUS_SECRET = runnerSecret;
  assert.equal((await post("runner", runnerSecret, "ready")).status, 401, "Broker and component credentials cannot be reused.");
  env.DZN_AUTOPILOT_BROKER_STATUS_SECRET = undefined;
  assert.equal((await post("runner", runnerSecret, "invented")).status, 400);
  assert.equal((await post("runner", runnerSecret, "x".repeat(300))).status, 400);
  assert.equal((await post("runner", runnerSecret, "ready")).status, 200);
  assert.equal((await post("watchdog", watchdogSecret, "blocked")).status, 200);
  const request = (cookie?: string) => new Request("https://dzn.test/api/owner/autopilot-status", { headers: cookie ? { cookie } : {} });
  assert.equal((await onRequestGet(context(request()))).status, 401);
  assert.equal((await onRequestGet(context(request("dzn_session=other-session")))).status, 403);
  const response = await onRequestGet(context(request("dzn_session=owner-session")));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const status = parseAutopilotStatus(await response.json());
  assert.equal(status?.runner?.state, "ready");
  assert.equal(status?.watchdog?.state, "blocked");
  assert.equal(reportIsFresh(status!.runner, Date.now()), true);
  assert.equal(reportIsFresh(status!.runner, Date.now() + 121_000), false);
  assert.equal(reportIsFresh(status!.runner, Date.now() - 121_000), false);
  assert.equal(parseAutopilotStatus({ runner: { state: "invented", receivedAt: new Date().toISOString() }, watchdog: null }), null);
  const originalFetch = globalThis.fetch;
  try {
    let sent = false;
    globalThis.fetch = async (input, init) => {
      sent = true;
      assert.equal(input, "https://dayz-network.com/api/owner/autopilot-status");
      assert.equal(init?.redirect, "error");
      assert.equal(new Headers(init?.headers).get("x-dzn-autopilot-component"), "runner");
      assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${runnerSecret}`);
      assert.deepEqual(JSON.parse(String(init?.body)), { state: "ready" });
      return new Response(null, { status: 200 });
    };
    assert.equal(await reportHostStatus("runner", "ready", "short"), false);
    assert.equal(sent, false);
    assert.equal(await reportHostStatus("runner", "ready", runnerSecret), false);
    assert.equal(sent, false, "Status must not send without the protected reservation store.");
    assert.equal(await reportHostStatus("runner", "ready", runnerSecret, { reserveFixedRequest: () => true }), false);
    assert.equal(sent, false, "A caller-supplied reservation callback cannot authorize a request.");
    const snapshot = { runner: new Date(Date.now() - 1_000).toISOString(), watchdog: null };
    assert.equal(await reportHostSnapshot(snapshot, runnerSecret, { reserveFixedRequest: () => true }), false);
    assert.equal(sent, false, "A caller-supplied snapshot reservation cannot authorize a request.");
    assert.equal(await reportHostSnapshot({ runner: new Date(Date.now() - 121_000).toISOString(), watchdog: null }, runnerSecret), false);
    assert.equal(await reportHostSnapshot({ runner: new Date(Date.now() + 60_000).toISOString(), watchdog: null }, runnerSecret), false);
    assert.equal(await reportHostSnapshot({ runner: null, watchdog: null }, runnerSecret), false);
    assert.equal(sent, false, "Stale, future and empty snapshots must not send.");
  } finally { globalThis.fetch = originalFetch; }
  sqlite.close();
  console.log("Autopilot component status authorization, storage and freshness passed.");
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
