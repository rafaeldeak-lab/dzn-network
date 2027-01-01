import proCommand from "../docs/discord/dzn-pro-command.json";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import command from "../docs/discord/dzn-find-command.json";
import statsCommand from "../docs/discord/dzn-stats-command.json";
import profileCommand from "../docs/discord/dzn-profile-command.json";
import eventsCommand from "../docs/discord/dzn-events-command.json";
import { DZN_HELP_APP } from "../functions/_lib/dzn-help-release";
import { releaseDznFind } from "../functions/_lib/dzn-find-release";
import { onRequest } from "../functions/api/owner/discord/release-find";
import type { Env, PagesContext } from "../functions/_lib/types";

type Statement = { get(...values: (string | number)[]): Record<string, unknown> | undefined; run(...values: (string | number)[]): unknown };
type Sqlite = { exec(sql: string): void; prepare(sql: string): Statement };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };
function budget() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("migrations/0128_discord_find_budget.sql", "utf8"));
  sqlite.exec("CREATE TABLE public_api_snapshots (snapshot_key TEXT PRIMARY KEY, access_level TEXT, payload_json TEXT, generated_at TEXT)");
  sqlite.prepare("INSERT INTO public_api_snapshots VALUES (?, ?, ?, ?)").run("servers:preview", "preview", JSON.stringify({ ok: true, access_level: "preview", servers: [] }), new Date().toISOString());
  const db = { prepare(sql: string) { const stmt = sqlite.prepare(sql); return { async first() { return stmt.get() ?? null; },
    bind(...values: (string | number)[]) { return { async first() { return stmt.get(...values) ?? null; } }; } }; } } as unknown as D1Database;
  return { db, sqlite, locked: () => sqlite.prepare("SELECT registration_locked AS value FROM discord_find_budget WHERE id = 1").get()?.value };
}
const help = { id: "1582393425624436867", application_id: DZN_HELP_APP, name: "dzn-help", type: 1,
  description: "Get DZN Network setup and support links privately.", contexts: [0], integration_types: [0] };
const finder = { ...command, id: "123456789012345679", application_id: DZN_HELP_APP };
const grant = { scope: "applications.commands.update", token_type: "Bearer", access_token: "test-bearer" };
type Reply = [number, unknown];
function flow(replies: Reply[], inspectOnly = false) {
  const store = budget();
  const calls: Array<{ url: string; method: string; body: string }> = [];
  const send: typeof fetch = async (input, init) => {
    const url = String(input); const method = init?.method ?? "GET"; const body = String(init?.body ?? "");
    assert.match(url, /^https:\/\/discord\.com\/api\/v10\//);
    assert.equal(init?.redirect, "manual");
    calls.push({ url, method, body });
    assert.ok(replies.length, "unexpected Discord request");
    const [status, data] = replies.shift()!;
    return Response.json(data, { status });
  };
  const execute = () => releaseDznFind({ appId: DZN_HELP_APP, clientId: DZN_HELP_APP, clientSecret: "test-secret", db: store.db, inspectOnly, send });
  return { store, calls, execute };
}

async function main() {
  const success = flow([[200, grant], [200, [help]], [201, finder], [200, finder], [200, [help, finder]]]);
  assert.deepEqual(await success.execute(), { ok: true, changed: true, commandId: finder.id });
  assert.deepEqual(success.calls.map((x) => x.method), ["POST", "GET", "POST", "GET", "GET"]);
  assert.deepEqual(JSON.parse(success.calls[2].body), command);
  assert.doesNotMatch(success.calls[2].body, /test-secret|test-bearer/);
  assert.equal(success.store.locked(), 0);

  const existing = flow([[200, grant], [200, [finder, help]]]);
  assert.deepEqual(await existing.execute(), { ok: true, changed: false, commandId: finder.id });
  assert.equal(existing.calls.length, 2); assert.equal(existing.store.locked(), 0);
  const stats = { ...statsCommand, id: "123456789012345681", application_id: DZN_HELP_APP };
  const coexist = flow([[200, grant], [200, [finder, help, stats]]], true);
  assert.deepEqual(await coexist.execute(), { ok: true, changed: false, commandId: finder.id });
  const profile = { ...profileCommand, id: "123456789012345682", application_id: DZN_HELP_APP };
  const events = { ...eventsCommand, id: "123456789012345683", application_id: DZN_HELP_APP };
  const pro = { ...proCommand, id: "123456789012345684", application_id: DZN_HELP_APP };
  assert.deepEqual(await flow([[200, grant], [200, [finder, help, stats, profile, events, pro]]], true).execute(), { ok: true, changed: false, commandId: finder.id });
  assert.deepEqual(await flow([[200, grant], [200, [finder, help, stats, profile, events, { ...pro, description: "wrong" }]]], true).execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  assert.deepEqual(await flow([[200, grant], [200, [finder, help, stats, profile, events]]], true).execute(), { ok: true, changed: false, commandId: finder.id });
  assert.deepEqual(await flow([[200, grant], [200, [finder, help, stats, profile, { ...events, description: "wrong" }]]], true).execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  assert.deepEqual(await flow([[200, grant], [200, [finder, help, stats, profile]]], true).execute(), { ok: true, changed: false, commandId: finder.id });
  assert.deepEqual(await flow([[200, grant], [200, [finder, help, stats, { ...profile, description: "wrong" }]]], true).execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  const unexpectedStats = flow([[200, grant], [200, [finder, help, { ...stats, description: "unexpected" }]]], true);
  assert.deepEqual(await unexpectedStats.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  const inspect = flow([[200, grant], [200, [help]]], true);
  assert.deepEqual(await inspect.execute(), { ok: true, changed: false, commandId: null });
  assert.deepEqual(inspect.calls.map((x) => x.method), ["POST", "GET"]); assert.equal(inspect.store.locked(), 0);
  const missingSnapshot = flow([[200, grant], [200, [help]]]);
  missingSnapshot.store.sqlite.exec("DELETE FROM public_api_snapshots");
  assert.deepEqual(await missingSnapshot.execute(), { ok: false, reason: "SNAPSHOT_UNAVAILABLE" });
  assert.equal(missingSnapshot.calls.length, 0); assert.equal(missingSnapshot.store.locked(), 0);
  for (const list of [[], [help, help], [help, { ...finder, description: "other" }], [help, { name: "unknown" }]]) {
    const conflict = flow([[200, grant], [200, list]]);
    assert.deepEqual(await conflict.execute(), { ok: false, reason: "COMMAND_CONFLICT" });
    assert.equal(conflict.calls.length, 2); assert.equal(conflict.store.locked(), 0);
  }
  const ambiguous = flow([[200, grant], [200, [help]], [500, {}]]);
  assert.deepEqual(await ambiguous.execute(), { ok: false, reason: "NOT_CONFIRMED" });
  assert.equal(ambiguous.store.locked(), 1, "uncertain provider writes must remain locked");
  assert.deepEqual(await ambiguous.execute(), { ok: false, reason: "RELEASE_LOCKED" });
  assert.equal(ambiguous.calls.length, 3, "uncertain writes cannot be automatically retried");
  const lockedInspect = await releaseDznFind({ appId: DZN_HELP_APP, clientId: DZN_HELP_APP, clientSecret: "test", db: ambiguous.store.db, inspectOnly: true,
    send: async () => { throw new Error("must not call Discord"); } });
  assert.deepEqual(lockedInspect, { ok: false, reason: "RELEASE_LOCKED" });
  const wrongReadback = flow([[200, grant], [200, [help]], [201, finder], [200, { ...finder, id: "123456789012345680" }]]);
  assert.deepEqual(await wrongReadback.execute(), { ok: false, reason: "NOT_CONFIRMED" });
  assert.equal(wrongReadback.store.locked(), 1);
  const unavailable = flow([[500, {}]]);
  assert.deepEqual(await unavailable.execute(), { ok: false, reason: "PROVIDER_UNAVAILABLE" });
  assert.equal(unavailable.store.locked(), 0);
  assert.deepEqual(await releaseDznFind({ appId: "wrong", clientId: DZN_HELP_APP, clientSecret: "test" }), { ok: false, reason: "CREDENTIAL_MISMATCH" });
  assert.deepEqual(await releaseDznFind({ appId: DZN_HELP_APP, clientId: DZN_HELP_APP, clientSecret: "test" }), { ok: false, reason: "BUDGET_UNAVAILABLE" });

  const route = "https://dayz-network.com/api/owner/discord/release-find";
  const invoke = (request: Request, enabled?: string) => onRequest({ request, env: { DZN_DISCORD_FIND_RELEASE_ENABLED: enabled } } as unknown as PagesContext);
  assert.equal((await invoke(new Request(route))).status, 404);
  assert.equal((await invoke(new Request(route.replace("dayz-network.com", "dzn-network.pages.dev")), "true")).status, 404);
  assert.equal((await invoke(new Request(route, { method: "DELETE" }), "true")).status, 405);
  assert.equal((await invoke(new Request(route, { method: "POST" }), "true")).status, 401);
  const owner = "123456789012345670";
  const ownerStore = budget();
  const ownerDb = { prepare: (sql: string) => sql.includes("FROM sessions") ?
    ({ bind: () => ({ first: async () => ({ id: "mock-user", discord_id: owner, username: "mock", avatar: null }) }) }) :
    ownerStore.db.prepare(sql) } as unknown as Env["DB"];
  const ownerRequest = (origin: string, body: string) => new Request(route, { method: "POST", body, headers: {
    cookie: "dzn_session=mock-browser-session", origin, "content-type": "application/x-www-form-urlencoded",
  } });
  const context = (request: Request) => ({ request, params: {}, data: {}, waitUntil: () => {}, next: async () => new Response(), env: {
    DZN_DISCORD_FIND_RELEASE_ENABLED: "true", DZN_PLATFORM_OWNER_DISCORD_IDS: owner, SESSION_SECRET: "mock-only-session-key",
    DZN_DISCORD_INTERACTIONS_APP_ID: DZN_HELP_APP, DZN_DISCORD_INTERACTIONS_PUBLIC_KEY: "a".repeat(64),
    DISCORD_CLIENT_ID: DZN_HELP_APP, DISCORD_CLIENT_SECRET: "test-secret", DB: ownerDb,
  } } as unknown as PagesContext);
  assert.equal((await onRequest(context(ownerRequest("https://other.example", "confirm=release")))).status, 403);
  assert.equal((await onRequest(context(ownerRequest("https://dayz-network.com", "confirm=release&extra=x")))).status, 403);
  const priorFetch = globalThis.fetch;
  const calls: string[] = [];
  const replies: Reply[] = [[200, grant], [200, [help]], [201, finder], [200, finder], [200, [help, finder]]];
  try {
    globalThis.fetch = async (input, init) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      assert.match(String(input), /^https:\/\/discord\.com\/api\/v10\//);
      assert.ok(replies.length, "unexpected owner route request");
      const [status, value] = replies.shift()!;
      return Response.json(value, { status });
    };
    const response = await onRequest(context(ownerRequest("https://dayz-network.com", "confirm=release")));
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Discord confirmed the finder command and the existing help command/);
    assert.deepEqual(calls.map((value) => value.split(" ")[0]), ["POST", "GET", "POST", "GET", "GET"]);
    assert.equal(ownerStore.locked(), 0);
  } finally { globalThis.fetch = priorFetch; }
  console.log("Finder release: owner boundary, exact single command, conflict handling and durable uncertainty lock passed.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
