import proCommand from "../docs/discord/dzn-pro-command.json";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import profileCommand from "../docs/discord/dzn-profile-command.json";
import findCommand from "../docs/discord/dzn-find-command.json";
import statsCommand from "../docs/discord/dzn-stats-command.json";
import eventsCommand from "../docs/discord/dzn-events-command.json";
import { DZN_HELP_APP } from "../functions/_lib/dzn-help-release";
import { releaseDznProfile } from "../functions/_lib/dzn-profile-release";
import { onRequest } from "../functions/api/owner/discord/release-profile";
import type { PagesContext } from "../functions/_lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const help = { id: "1582393425624436867", application_id: DZN_HELP_APP, name: "dzn-help", type: 1,
  description: "Get DZN Network setup and support links privately.", contexts: [0], integration_types: [0] };
const finder = { ...findCommand, id: "123456789012345679", application_id: DZN_HELP_APP };
const stats = { ...statsCommand, id: "123456789012345681", application_id: DZN_HELP_APP };
const profile = { ...profileCommand, id: "123456789012345682", application_id: DZN_HELP_APP };
const events = { ...eventsCommand, id: "123456789012345683", application_id: DZN_HELP_APP };
const pro = { ...proCommand, id: "123456789012345684", application_id: DZN_HELP_APP };
const grant = { scope: "applications.commands.update", token_type: "Bearer", access_token: "test-bearer" };
type Reply = [number, unknown];
function flow(replies: Reply[], inspectOnly = false) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("migrations/0128_discord_find_budget.sql", "utf8"));
  sqlite.exec("CREATE TABLE users (id TEXT, discord_id TEXT); CREATE TABLE player_public_profiles (user_id TEXT, handle TEXT, status TEXT); CREATE TABLE player_profile_privacy_preferences (user_id TEXT, public_profile_enabled INTEGER)");
  const db = { prepare(query: string) { const stmt = sqlite.prepare(query); return { async first() { return stmt.get() ?? null; },
    bind(...values: unknown[]) { return { async first() { return stmt.get(...values) ?? null; } }; } }; } } as unknown as D1Database;
  const calls: Array<{ method: string; body: string }> = [];
  const send: typeof fetch = async (input, init) => {
    assert.match(String(input), /^https:\/\/discord\.com\/api\/v10\//);
    assert.equal(init?.redirect, "manual"); calls.push({ method: init?.method ?? "GET", body: String(init?.body ?? "") });
    assert.ok(replies.length); const [status, value] = replies.shift()!; return Response.json(value, { status });
  };
  return { calls, sqlite, db, execute: () => releaseDznProfile({ appId: DZN_HELP_APP, clientId: DZN_HELP_APP, clientSecret: "test-secret", db, inspectOnly, send }),
    locked: () => sqlite.prepare("SELECT registration_locked AS value FROM discord_find_budget WHERE id=1").get()?.value };
}
async function main() {
  assert.deepEqual(await flow([[200, grant], [200, [help, finder, stats, profile, events, pro]]], true).execute(), { ok: true, changed: false, commandId: profile.id });
  assert.deepEqual(await flow([[200, grant], [200, [help, finder, stats, profile, events, { ...pro, description: "wrong" }]]], true).execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  const success = flow([[200, grant], [200, [help, finder, stats]], [201, profile], [200, profile], [200, [help, finder, stats, profile]]]);
  assert.deepEqual(await success.execute(), { ok: true, changed: true, commandId: profile.id });
  assert.deepEqual(success.calls.map((x) => x.method), ["POST", "GET", "POST", "GET", "GET"]);
  assert.deepEqual(JSON.parse(success.calls[2].body), profileCommand); assert.equal(success.locked(), 0);
  const existing = flow([[200, grant], [200, [help, finder, stats, profile]]]);
  assert.deepEqual(await existing.execute(), { ok: true, changed: false, commandId: profile.id });
  assert.deepEqual(await flow([[200, grant], [200, [help, finder, stats, profile, events]]]).execute(), { ok: true, changed: false, commandId: profile.id });
  assert.deepEqual(await flow([[200, grant], [200, [help, finder, stats, profile, { ...events, description: "wrong" }]]]).execute(), { ok: false, reason: "COMMAND_CONFLICT" });
  const inspect = flow([[200, grant], [200, [help, finder, stats]]], true);
  assert.deepEqual(await inspect.execute(), { ok: true, changed: false, commandId: null });
  for (const entries of [[help, finder], [help, finder, stats, { ...profile, description: "changed" }], [help, finder, stats, { name: "unexpected" }]]) {
    const conflict = flow([[200, grant], [200, entries]]);
    assert.deepEqual(await conflict.execute(), { ok: false, reason: "COMMAND_CONFLICT" }); assert.equal(conflict.locked(), 0);
  }
  const uncertain = flow([[200, grant], [200, [help, finder, stats]], [500, {}]]);
  assert.deepEqual(await uncertain.execute(), { ok: false, reason: "NOT_CONFIRMED" }); assert.equal(uncertain.locked(), 1);
  assert.deepEqual(await uncertain.execute(), { ok: false, reason: "RELEASE_LOCKED" });
  const route = "https://dayz-network.com/api/owner/discord/release-profile";
  const invoke = (request: Request, enabled?: string) => onRequest({ request, env: { DZN_DISCORD_PROFILE_RELEASE_ENABLED: enabled } } as unknown as PagesContext);
  assert.equal((await invoke(new Request(route))).status, 404);
  assert.equal((await invoke(new Request(route.replace("dayz-network.com", "dzn-network.pages.dev")), "true")).status, 404);
  assert.equal((await invoke(new Request(route, { method: "POST" }), "true")).status, 401);
  const ownerId = "123456789012345670", store = flow([]);
  const ownerDb = { prepare: (query: string) => query.includes("FROM sessions") ?
    ({ bind: () => ({ first: async () => ({ id: "mock-user", discord_id: ownerId, username: "mock", avatar: null }) }) }) :
    store.db.prepare(query) } as unknown as D1Database;
  const ownerRequest = (origin: string, body: string) => new Request(route, { method: "POST", body, headers: {
    cookie: "dzn_session=mock-browser-session", origin, "content-type": "application/x-www-form-urlencoded",
  } });
  const context = (request: Request) => ({ request, env: { DZN_DISCORD_PROFILE_RELEASE_ENABLED: "true",
    DZN_PLATFORM_OWNER_DISCORD_IDS: ownerId, SESSION_SECRET: "mock-only-session-key", DZN_DISCORD_INTERACTIONS_APP_ID: DZN_HELP_APP,
    DZN_DISCORD_INTERACTIONS_PUBLIC_KEY: "a".repeat(64), DISCORD_CLIENT_ID: DZN_HELP_APP, DISCORD_CLIENT_SECRET: "test-secret", DB: ownerDb,
  } } as unknown as PagesContext);
  assert.equal((await onRequest(context(ownerRequest("https://other.example", "confirm=release")))).status, 403);
  assert.equal((await onRequest(context(ownerRequest("https://dayz-network.com", "confirm=release&extra=x")))).status, 403);
  const prior = globalThis.fetch, replies: Reply[] = [[200, grant], [200, [help, finder, stats]], [201, profile], [200, profile], [200, [help, finder, stats, profile]]];
  try {
    globalThis.fetch = async (input, init) => { assert.match(String(input), /^https:\/\/discord\.com\/api\/v10\//); assert.equal(init?.redirect, "manual");
      assert.ok(replies.length); const [status, value] = replies.shift()!; return Response.json(value, { status }); };
    const response = await onRequest(context(ownerRequest("https://dayz-network.com", "confirm=release")));
    assert.equal(response.status, 200); assert.match(await response.text(), /Discord confirmed the profile command/);
    assert.equal(store.locked(), 0); assert.equal(replies.length, 0);
  } finally { globalThis.fetch = prior; }
  console.log("Profile registration: exact command, prior commands, uncertainty lock and owner boundary passed.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
