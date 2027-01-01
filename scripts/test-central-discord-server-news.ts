import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { publishCentralServerNews } from "../functions/_lib/central-discord-server-news";
import type { Env } from "../functions/_lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const sql = new DatabaseSync(":memory:");
sql.exec(`CREATE TABLE linked_servers (id TEXT PRIMARY KEY, server_name TEXT, created_at TEXT, listing_visibility TEXT,
  status TEXT, lifecycle_status TEXT, merged_into_server_id TEXT);
  CREATE TABLE discord_announcement_posts (id TEXT PRIMARY KEY, event_type TEXT, channel_id TEXT, dedupe_key TEXT UNIQUE,
  status TEXT, created_at TEXT, updated_at TEXT, message_id TEXT, failure_reason TEXT);`);
const db = { prepare(query: string) { const stmt = sql.prepare(query); return { bind(...args: unknown[]) { return {
  async first() { return stmt.get(...args) ?? null; },
  async run() { return { success: true, meta: stmt.run(...args) }; },
}; } }; } } as unknown as D1Database;
const env = { DB: db, DISCORD_BOT_TOKEN: "fixture-token", DZN_SERVER_NEWS_ENABLED: "true",
  DZN_SERVER_NEWS_FROM: "2027-01-01T00:00:00.000Z", DZN_DISCORD_OPT_IN_PINGS_ENABLED: "true" } as Env;
const now = new Date("2027-01-02T00:00:00.000Z");
const channel = { channel_id: "1588570036551950488", permission_source: "bot", can_view: true, can_send: true,
  can_embed: true, can_read_history: true, can_post: true,
  permission_diagnostics: { bot_has_administrator: false, effective_channel_permissions: String(1 << 17) } };
const verify = async () => channel as never;
const role = "1588577574999695411";
let calls = 0, mismatch = false, fail = false, sent: Record<string, unknown> | null = null;
const request: typeof fetch = async (target, init) => {
  if (String(target).endsWith("/roles")) return Response.json([{ id: role, name: mismatch ? "wrong" : "DZN Server News", managed: false, permissions: "0", mentionable: false }]);
  calls++;
  if (fail) throw new Error("simulated disconnect");
  sent = JSON.parse(String(init?.body));
  return Response.json({ id: "1588616853494833346", channel_id: channel.channel_id });
};
const options = { now, verify, request };
async function run() {
  const insert = sql.prepare("INSERT INTO linked_servers VALUES (?,?,?,?,?,?,NULL)");
  insert.run("old", "Old server", "2026-12-31T00:00:00.000Z", "public", "live", "active_live");
  insert.run("hidden", "Hidden server", "2027-01-01T01:00:00.000Z", "hidden", "live", "active_live");
  insert.run("pending", "Pending server", "2027-01-01T02:00:00.000Z", "public", "pending", "active_live");
  assert.equal((await publishCentralServerNews(env, options)).reason, "no_new_listing");
  insert.run("new", "DayZ @everyone <test>", "2027-01-01T03:00:00.000Z", "public", "live", "active_live");
  mismatch = true;
  assert.equal((await publishCentralServerNews(env, options)).reason, "opt_in_ping_not_verified");
  assert.equal(calls, 0);
  mismatch = false;
  assert.equal((await publishCentralServerNews(env, options)).status, "sent");
  assert.equal(calls, 1);
  assert.deepEqual((sent as unknown as { allowed_mentions: unknown }).allowed_mentions, { parse: [], roles: [role] });
  assert.doesNotMatch(JSON.stringify((sent as unknown as { embeds: unknown }).embeds), /@everyone|<test>/);
  assert.equal((await publishCentralServerNews(env, options)).reason, "no_new_listing");
  insert.run("bad/id", "Invalid id", "2027-01-01T03:10:00.000Z", "public", "live", "active_live");
  insert.run("long", "A".repeat(300), "2027-01-01T03:20:00.000Z", "public", "live", "active_live");
  assert.equal((await publishCentralServerNews(env, options)).status, "sent");
  assert.doesNotMatch(JSON.stringify((sent as unknown as { embeds: unknown }).embeds), /A{121}/);
  insert.run("empty", "@<>[]", "2027-01-01T03:30:00.000Z", "public", "live", "active_live");
  assert.equal((await publishCentralServerNews(env, options)).status, "sent");
  assert.match(JSON.stringify((sent as unknown as { embeds: unknown }).embeds), /A DayZ server/);
  insert.run("second", "Second server", "2027-01-01T04:00:00.000Z", "public", "live", "active_live");
  fail = true;
  assert.equal((await publishCentralServerNews(env, options)).reason, "delivery_uncertain");
  fail = false;
  assert.equal((await publishCentralServerNews(env, options)).reason, "previous_delivery_unconfirmed");
  assert.equal(calls, 4);
  assert.equal((await publishCentralServerNews({ ...env, DZN_SERVER_NEWS_FROM: undefined } as Env, options)).reason, "not_configured");
  console.log("Server news: local SQLite and simulated Discord tested; no live message sent.");
}
void run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => sql.close());
