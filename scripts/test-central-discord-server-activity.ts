import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { publishCentralServerActivity } from "../functions/_lib/central-discord-server-activity";
import type { Env } from "../functions/_lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const sql = new DatabaseSync(":memory:");
sql.exec(`CREATE TABLE linked_servers (id TEXT PRIMARY KEY, server_name TEXT, created_at TEXT, listing_visibility TEXT,
  status TEXT, lifecycle_status TEXT, merged_into_server_id TEXT, public_listing_updated_at TEXT);
  CREATE TABLE server_ad_bump_events (id TEXT PRIMARY KEY, linked_server_id TEXT, bump_type TEXT, created_at TEXT);
  CREATE TABLE discord_announcement_posts (id TEXT PRIMARY KEY, event_type TEXT, channel_id TEXT, dedupe_key TEXT UNIQUE,
  status TEXT, created_at TEXT, updated_at TEXT, message_id TEXT, failure_reason TEXT, server_id TEXT);`);
const db = { prepare(query: string) { const stmt = sql.prepare(query); return { bind(...args: unknown[]) { return {
  async first() { return stmt.get(...args) ?? null; }, async run() { return { success: true, meta: stmt.run(...args) }; },
}; } }; } } as unknown as D1Database;
const env = { DB: db, DISCORD_BOT_TOKEN: "fixture-token", DZN_SERVER_NEWS_ENABLED: "true",
  DZN_SERVER_ACTIVITY_FROM: "2027-01-01T00:00:00.000Z", DZN_DISCORD_OPT_IN_PINGS_ENABLED: "true" } as Env;
const now = new Date("2027-01-02T00:00:00.000Z"), role = "1588577574999695411";
const channel = { channel_id: "1588570036551950488", permission_source: "bot", can_view: true, can_send: true,
  can_embed: true, can_read_history: true, can_post: true,
  permission_diagnostics: { bot_has_administrator: false, effective_channel_permissions: String(1 << 17) } };
const verify = async () => channel as never;
let calls = 0, fail = false, rejectRole = false, race: (() => void) | null = null;
const bodies: Array<{ content: string; allowed_mentions: unknown; embeds: Array<{ title: string; description: string }> }> = [];
const request: typeof fetch = async (target, init) => {
  if (String(target).endsWith("/roles")) {
    if (race) { const action = race; race = null; action(); }
    return Response.json([{ id: role, name: rejectRole ? "wrong" : "DZN Server News", managed: false, permissions: "0", mentionable: false }]);
  }
  calls++;
  if (fail) throw new Error("simulated disconnect");
  bodies.push(JSON.parse(String(init?.body)));
  return Response.json({ id: "1588616853494833346", channel_id: channel.channel_id });
};
const options = { now, verify, request };
async function run() {
  const server = sql.prepare("INSERT INTO linked_servers VALUES (?,?,'2026-12-01T00:00:00.000Z',?,?,'active_live',NULL,?)");
  server.run("old", "Old server", "public", "live", "2026-12-31T00:00:00.000Z");
  server.run("hidden", "Hidden server", "hidden", "live", "2027-01-01T01:00:00.000Z");
  server.run("pending", "Pending server", "public", "pending", "2027-01-01T01:00:00.000Z");
  assert.equal((await publishCentralServerActivity(env, options)).reason, "no_new_activity");
  server.run("public", "DayZ @everyone", "public", "live", "2027-01-01T02:00:00.000Z");
  rejectRole = true;
  assert.equal((await publishCentralServerActivity(env, options)).reason, "opt_in_ping_not_verified");
  assert.equal(calls, 0);
  rejectRole = false;
  race = () => sql.prepare("UPDATE linked_servers SET listing_visibility = 'hidden' WHERE id = 'public'").run();
  assert.equal((await publishCentralServerActivity(env, options)).reason, "claim_conflict_or_activity_changed");
  assert.equal(calls, 0);
  sql.prepare("UPDATE linked_servers SET listing_visibility = 'public' WHERE id = 'public'").run();
  assert.deepEqual(await publishCentralServerActivity(env, options), { status: "sent", kind: "update" });
  assert.equal(bodies[0].embeds[0].title, "Server listing updated");
  assert.deepEqual(bodies[0].allowed_mentions, { parse: [], roles: [role] });
  assert.doesNotMatch(JSON.stringify(bodies[0].embeds), /@everyone/);
  sql.prepare("UPDATE linked_servers SET public_listing_updated_at = '2027-01-01T03:00:00.000Z' WHERE id = 'public'").run();
  assert.equal((await publishCentralServerActivity(env, options)).reason, "no_new_activity", "coalesce edits for 24 hours");
  const bump = sql.prepare("INSERT INTO server_ad_bump_events VALUES (?,?,?,?)");
  bump.run("old-bump", "old", "included", "2026-12-31T23:00:00.000Z");
  bump.run("hidden-bump", "hidden", "included", "2027-01-01T03:30:00.000Z");
  bump.run("bump-one", "public", "included", "2027-01-01T04:00:00.000Z");
  assert.deepEqual(await publishCentralServerActivity(env, options), { status: "sent", kind: "bump" });
  assert.equal(bodies[1].embeds[0].title, "Server listing bumped");
  assert.equal((await publishCentralServerActivity(env, options)).reason, "no_new_activity");
  bump.run("bump-two", "public", "included", "2027-01-01T05:00:00.000Z");
  fail = true;
  assert.equal((await publishCentralServerActivity(env, options)).reason, "delivery_uncertain");
  fail = false;
  assert.equal((await publishCentralServerActivity(env, options)).reason, "previous_delivery_unconfirmed");
  assert.equal(calls, 3);
  assert.equal((await publishCentralServerActivity({ ...env, DZN_SERVER_ACTIVITY_FROM: undefined } as Env, options)).reason, "not_configured");
  console.log("Server activity: local SQLite and simulated Discord verified; no live message or payment.");
}
void run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => sql.close());
