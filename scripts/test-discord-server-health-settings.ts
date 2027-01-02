import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { hmacSha256 } from "../functions/_lib/crypto";
import { handleHealthAlertSettings } from "../functions/api/servers/[serverId]/health-alerts";
import type { Env, PagesContext } from "../functions/_lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const sql = new DatabaseSync(":memory:");
sql.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, discord_id TEXT, username TEXT, avatar TEXT);
  CREATE TABLE sessions (session_token_hash TEXT, user_id TEXT, expires_at TEXT);
  CREATE TABLE linked_servers (id TEXT PRIMARY KEY, user_id TEXT, guild_id TEXT, discord_guild_id TEXT, status TEXT, merged_into_server_id TEXT);
  CREATE TABLE discord_guilds (id TEXT, guild_id TEXT, owner_user_id TEXT);`);
sql.exec(readFileSync("migrations/0129_discord_server_health_alerts.sql", "utf8"));
const guild = "123456789012345671", channelId = "123456789012345672";
sql.exec("INSERT INTO users VALUES ('owner','123456789012345673','owner',NULL),('other','123456789012345674','other',NULL)");
sql.prepare("INSERT INTO linked_servers VALUES ('s','owner',?,'g','live',NULL)").run(guild);
sql.prepare("INSERT INTO discord_guilds VALUES ('g',?,'owner')").run(guild);
const db = { prepare(query: string) { const stmt = sql.prepare(query); return { bind(...args: unknown[]) { return {
  async first() { return stmt.get(...args) ?? null; }, async run() { return { success: true, meta: stmt.run(...args) }; },
}; } }; } } as unknown as D1Database;
const env = { DB: db, SESSION_SECRET: "test-session-secret" } as Env;
const channel = { channel_id: channelId, channel_type: "text", permission_source: "guild_roles", can_view: true,
  can_send: true, can_embed: true, can_read_history: true, can_post: true };
const verify = async () => channel as never;
function context(cookie: string, method: string, body?: unknown, origin = "https://dzn.test"): PagesContext {
  return { request: new Request("https://dzn.test/api/servers/s/health-alerts", { method,
    headers: { cookie: `dzn_session=${cookie}`, origin, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), env, params: { serverId: "s" },
    waitUntil: () => {}, next: async () => new Response(), data: {} };
}
async function run() {
  sql.prepare("INSERT INTO sessions VALUES (?, ?, '2999-01-01 00:00:00'), (?, ?, '2999-01-01 00:00:00')")
    .run(await hmacSha256("owner-token", "test-session-secret"), "owner", await hmacSha256("other-token", "test-session-secret"), "other");
  const enable = { enabled: true, channel_id: channelId };
  assert.equal((await handleHealthAlertSettings(context("missing", "GET"), verify)).status, 401);
  assert.equal((await handleHealthAlertSettings(context("other-token", "POST", enable), verify)).status, 404);
  assert.equal((await handleHealthAlertSettings(context("owner-token", "POST", enable, "https://evil.test"), verify)).status, 403);
  assert.equal((await handleHealthAlertSettings(context("owner-token", "POST", enable), async () => null)).status, 409);
  const changedOwner = async () => { sql.exec("UPDATE discord_guilds SET owner_user_id='other'"); return channel as never; };
  assert.equal((await handleHealthAlertSettings(context("owner-token", "POST", enable), changedOwner)).status, 409);
  sql.exec("UPDATE discord_guilds SET owner_user_id='owner'");
  assert.equal((await handleHealthAlertSettings(context("owner-token", "POST", enable), verify)).status, 200);
  const read = await handleHealthAlertSettings(context("owner-token", "GET"), verify);
  assert.deepEqual(await read.json(), { enabled: true, channel_id: channelId, monitoring_available: false, delivery_attention: false });
  assert.equal((await handleHealthAlertSettings(context("owner-token", "POST", { enabled: false }), verify)).status, 200);
  assert.deepEqual(await (await handleHealthAlertSettings(context("owner-token", "GET"), verify)).json(), { enabled: false, channel_id: null, monitoring_available: false, delivery_attention: false });
  console.log("Discord health settings: session, owner, origin, channel verification and opt-out checks passed with fixtures.");
}
void run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => sql.close());
