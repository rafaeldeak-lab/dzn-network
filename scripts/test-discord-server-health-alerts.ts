import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { claimDiscordHealthAlertTick, publishDiscordServerHealthAlert } from "../functions/_lib/discord-server-health-alerts";
import type { Env } from "../functions/_lib/types";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const sql = new DatabaseSync(":memory:");
sql.exec(`CREATE TABLE linked_servers (id TEXT PRIMARY KEY, user_id TEXT, guild_id TEXT, discord_guild_id TEXT, server_name TEXT,
  server_status TEXT, status TEXT, lifecycle_status TEXT, merged_into_server_id TEXT);
  CREATE TABLE discord_guilds (id TEXT, guild_id TEXT, owner_user_id TEXT);
  CREATE TABLE dzn_server_status_evidence (server_id TEXT PRIMARY KEY, server_status_confirmed_at TEXT);`);
sql.exec(readFileSync("migrations/0129_discord_server_health_alerts.sql", "utf8"));
const guild = "123456789012345671", channelId = "123456789012345672";
const now = new Date("2027-01-02T12:00:00.000Z");
const timestamp = now.toISOString();
sql.prepare("INSERT INTO discord_guilds VALUES ('g', ?, 'owner')").run(guild);
sql.prepare("INSERT INTO linked_servers VALUES ('s','owner',?,'g','Test @everyone <bad>','started','live','active_live',NULL)").run(guild);
sql.prepare("INSERT INTO dzn_server_status_evidence VALUES ('s',?)").run(timestamp);
sql.prepare("INSERT INTO discord_server_health_alerts VALUES ('s','owner',?,?,1,'rev',?)").run(guild, channelId, timestamp);
const db = { prepare(query: string) { const stmt = sql.prepare(query); return { bind(...args: unknown[]) { return {
  async first() { return stmt.get(...args) ?? null; }, async all() { return { success: true, results: stmt.all(...args) }; },
  async run() { return { success: true, meta: stmt.run(...args) }; },
}; } }; } } as unknown as D1Database;
const env = { DB: db, DISCORD_BOT_TOKEN: "fixture-token", DZN_DISCORD_HEALTH_ALERTS_ENABLED: "true" } as Env;
const channel = { channel_id: channelId, channel_type: "text", permission_source: "guild_roles", can_view: true,
  can_send: true, can_embed: true, can_read_history: true, can_post: true };
let requests = 0, rejectChannel = false, failPost = false, payload = "";
const options = { now, verify: async () => rejectChannel ? null : channel as never,
  request: (async (_url, init) => { requests++; payload = String(init?.body); if (failPost) throw new Error("fixture disconnect");
    return Response.json({ id: "123456789012345673", channel_id: channelId }); }) as typeof fetch };

async function run() {
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "budget_not_claimed", "the sender must not run without a claimed tick");
  assert.equal(await claimDiscordHealthAlertTick(env, new Date("2027-01-02T12:05:00.000Z")), false);
  const claims = await Promise.all([claimDiscordHealthAlertTick(env, now), claimDiscordHealthAlertTick(env, now)]);
  assert.equal(claims.filter(Boolean).length, 1, "concurrent duplicate ticks must claim only once");
  assert.equal(await claimDiscordHealthAlertTick(env, new Date("2027-01-02T11:45:00.000Z")), false, "old ticks must not replay");
  sql.exec("UPDATE discord_server_health_alert_budget SET checks=2976");
  assert.equal(await claimDiscordHealthAlertTick(env, new Date("2027-01-02T12:15:00.000Z")), false, "exhausted monthly budget must stop");
  assert.equal(await claimDiscordHealthAlertTick(env, new Date("2027-02-01T00:00:00.000Z")), true, "new month resets budget");
  assert.equal(await claimDiscordHealthAlertTick({ ...env, DB: undefined } as unknown as Env, now), false, "missing store fails closed");
  sql.exec("DELETE FROM discord_server_health_alert_budget");
  assert.equal(await claimDiscordHealthAlertTick(env, now), true);
  assert.equal((await publishDiscordServerHealthAlert({ ...env, DZN_DISCORD_HEALTH_ALERTS_ENABLED: "false" } as Env, options)).reason, "disabled");
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "online_baseline_recorded");
  assert.equal(requests, 0);
  sql.exec("UPDATE linked_servers SET server_status='stopped' WHERE id='s'");
  rejectChannel = true;
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "destination_not_verified");
  rejectChannel = false;
  const concurrent = await Promise.all([publishDiscordServerHealthAlert(env, options), publishDiscordServerHealthAlert(env, options)]);
  assert.equal(concurrent.filter(result => result.status === "sent").length, 1, "concurrent workers must claim exactly one alert");
  assert.equal(requests, 1);
  assert.doesNotMatch(payload, /@everyone|<bad>|fixture-token/);
  assert.deepEqual(JSON.parse(payload).allowed_mentions, { parse: [] });
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "no_confirmed_transition");
  sql.exec("UPDATE linked_servers SET server_status='started' WHERE id='s'");
  assert.equal((await publishDiscordServerHealthAlert(env, options)).status, "sent");
  assert.match(payload, /back online/);
  sql.exec("UPDATE linked_servers SET server_status='stopped' WHERE id='s'");
  sql.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at=?").run(new Date(now.getTime() - 16 * 60_000).toISOString());
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "no_confirmed_transition");
  sql.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at=?").run(new Date(now.getTime() + 60_000).toISOString());
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "no_confirmed_transition");
  sql.prepare("UPDATE dzn_server_status_evidence SET server_status_confirmed_at=?").run(timestamp);
  sql.exec("UPDATE linked_servers SET server_status='unavailable' WHERE id='s'");
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "no_confirmed_transition");
  sql.exec("UPDATE linked_servers SET server_status='stopped' WHERE id='s'");
  sql.exec("UPDATE linked_servers SET lifecycle_status='legacy_offline' WHERE id='s'");
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "no_confirmed_transition");
  sql.exec("UPDATE linked_servers SET lifecycle_status='active_live' WHERE id='s'");
  sql.exec("UPDATE discord_server_health_alerts SET owner_user_id='other'");
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "no_confirmed_transition");
  sql.exec("UPDATE discord_server_health_alerts SET owner_user_id='owner'");
  sql.exec("UPDATE discord_guilds SET owner_user_id='other'");
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "no_confirmed_transition");
  sql.exec("UPDATE discord_guilds SET owner_user_id='owner'");
  const cancelled = { ...options, verify: async () => { sql.exec("UPDATE discord_server_health_alerts SET enabled=0"); return channel as never; } };
  assert.equal((await publishDiscordServerHealthAlert(env, cancelled)).reason, "already_handled_or_changed");
  assert.equal(requests, 2, "an opt-out during the permission check must stop the post");
  sql.exec("UPDATE discord_server_health_alerts SET enabled=1");
  failPost = true;
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "delivery_uncertain");
  failPost = false;
  sql.exec("UPDATE discord_server_health_alerts SET revision='new'");
  assert.equal((await publishDiscordServerHealthAlert(env, options)).reason, "no_confirmed_transition");
  assert.equal(requests, 3, "ambiguous delivery must not be retried even after reconfiguration");
  console.log("Discord health alerts: local SQLite and simulated Discord tests passed; no live messages sent.");
}
void run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => sql.close());
