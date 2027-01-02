import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { EVENT_CHANNEL_ID, EVENT_GUILD_ID, eventAnnouncementDue, publishReadyDiscordEvent } from "../functions/_lib/central-discord-events";
import type { DiscordPostingChannel } from "../functions/_lib/discord-posting";
import type { Env } from "../functions/_lib/types";
import { handleDiscordPostRun } from "../functions/api/sync/discord-posts/run";
import type { PagesContext } from "../functions/_lib/types";
import { onRequestGet as ownerCheck, onRequestPost as ownerCheckPost } from "../functions/api/owner/discord/event-announcement-check";

type Row = Record<string, unknown>;
type Sqlite = { exec(sql: string): void; close(): void; prepare(sql: string): {
  run(...args: unknown[]): { changes: number }; get(...args: unknown[]): Row | undefined; all(...args: unknown[]): Row[];
} };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (name: string) => Sqlite };
const now = new Date("2026-12-31T18:02:00Z");
const channel = { channel_id: EVENT_CHANNEL_ID, channel_type: "text", permission_source: "guild_roles", can_view: true,
  can_send: true, can_embed: true, can_read_history: true, can_post: true } as DiscordPostingChannel;

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("migrations/0056_discord_server_announcements.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0016_automation_cron_runs.sql", "utf8"));
  sqlite.exec(readFileSync("migrations/0024_cron_run_metrics.sql", "utf8"));
  sqlite.exec(`CREATE TABLE competitive_events (id TEXT, name TEXT, slug TEXT, starts_at TEXT, ends_at TEXT, status TEXT, visibility TEXT, category TEXT);
    CREATE TABLE competitive_event_servers (event_id TEXT, server_id TEXT, category TEXT, approved INTEGER);
    CREATE TABLE linked_servers (id TEXT, guild_id TEXT, server_category TEXT, status TEXT, lifecycle_status TEXT, listing_visibility TEXT, merged_into_server_id TEXT, competitive_enabled INTEGER, is_online INTEGER);
    CREATE TABLE dzn_server_status_evidence (server_id TEXT, server_status_confirmed_at TEXT);
    INSERT INTO competitive_events VALUES ('event-1', 'Survivor Cup @everyone', 'survivor-cup', '2027-01-01T19:00:00Z', '2027-01-01T21:00:00Z', 'registration_open', 'public', 'survival');
    INSERT INTO competitive_event_servers VALUES ('event-1','server-1','survival',1),('event-1','server-2','survival',1);
    INSERT INTO linked_servers VALUES ('server-1','guild-1','survival','live','active_live','public',NULL,1,1),('server-2','guild-2','survival','live','active_live','public',NULL,1,1);
    INSERT INTO dzn_server_status_evidence VALUES ('server-1','2026-12-31T18:00:00Z'),('server-2','2026-12-31T18:00:00Z');`);
  const db = { prepare(sql: string) { const statement = sqlite.prepare(sql); return { bind(...args: unknown[]) { return {
    async first() { return statement.get(...args) ?? null; },
    async run() { return { success: true, meta: { changes: Number(statement.run(...args).changes) } }; },
  }; } }; } } as unknown as D1Database;
  const env = { DB: db, DISCORD_BOT_TOKEN: "synthetic-fixture-token" } as Env;
  const requests: RequestInit[] = [];
  const options = { now, verifyChannel: async (_env: Env, guild: string, id: string) => {
    assert.equal(guild, EVENT_GUILD_ID); assert.equal(id, EVENT_CHANNEL_ID); return channel;
  }, request: async (_input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(init ?? {}); return Response.json({ id: "333333333333333333", channel_id: EVENT_CHANNEL_ID });
  } };
  return { sqlite, env, options, requests };
}

async function withFixture(fn: (f: ReturnType<typeof fixture>) => Promise<void>) {
  const f = fixture(); try { await fn(f); } finally { f.sqlite.close(); }
}

async function run() {
  const anonymous = { request: new Request("https://dayz-network.com/api/owner/discord/event-announcement-check"), env: {} } as unknown as PagesContext;
  assert.equal((await ownerCheck(anonymous)).status, 401);
  assert.equal((await ownerCheckPost()).status, 405);
  assert.equal(eventAnnouncementDue(now), true);
  assert.equal(eventAnnouncementDue(new Date("2026-12-31T18:05:00Z")), false);
  await withFixture(async ({ sqlite, env, options, requests }) => {
    const result = await publishReadyDiscordEvent(env, options);
    assert.deepEqual(result, { status: "sent" });
    assert.equal(requests.length, 1);
    const body = JSON.parse(String(requests[0].body));
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    assert.ok(!body.embeds[0].title.includes("@"));
    assert.equal(body.embeds[0].url, "https://dayz-network.com/events/tournaments?event=survivor-cup");
    assert.equal(sqlite.prepare("SELECT status FROM discord_announcement_posts").get()?.status, "sent");
    assert.equal((await publishReadyDiscordEvent(env, options)).status, "no_op");
    assert.equal(requests.length, 1);
  });
  await withFixture(async ({ env, options, requests }) => {
    const role = "1588577478874759258";
    const allowed = { ...channel, permission_diagnostics: { ...channel.permission_diagnostics,
      bot_has_administrator: false, effective_channel_permissions: String(1 << 17) } };
    const request: typeof fetch = async (input, init) => {
      if (String(input).endsWith(`/guilds/${EVENT_GUILD_ID}/roles`))
        return Response.json([{ id: role, name: "DZN Events", managed: false, permissions: "0", mentionable: false }]);
      return options.request(input, init);
    };
    assert.deepEqual(await publishReadyDiscordEvent({ ...env, DZN_DISCORD_OPT_IN_PINGS_ENABLED: "true" },
      { ...options, verifyChannel: async () => allowed, request }), { status: "sent" });
    const body = JSON.parse(String(requests[0].body));
    assert.equal(body.content, `<@&${role}>`);
    assert.deepEqual(body.allowed_mentions, { parse: [], roles: [role] });
    assert.ok(!body.embeds[0].title.includes("@"));
  });
  await withFixture(async ({ sqlite, env, options, requests }) => {
    const allowed = { ...channel, permission_diagnostics: { ...channel.permission_diagnostics,
      bot_has_administrator: false, effective_channel_permissions: String(1 << 17) } };
    const request: typeof fetch = async () => Response.json([{ id: "1588577478874759258", name: "Wrong role", managed: false, permissions: "0" }]);
    assert.deepEqual(await publishReadyDiscordEvent({ ...env, DZN_DISCORD_OPT_IN_PINGS_ENABLED: "true" },
      { ...options, verifyChannel: async () => allowed, request }), { status: "failed", reason: "opt_in_ping_not_verified" });
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM discord_announcement_posts").get()?.n, 0);
    assert.equal(requests.length, 0);
  });
  await withFixture(async ({ sqlite, env, options, requests }) => {
    sqlite.exec("UPDATE competitive_events SET name='[EU]'");
    assert.equal((await publishReadyDiscordEvent(env, options)).status, "sent");
    assert.equal(JSON.parse(String(requests[0].body)).embeds[0].title, "EU");
  });
  await withFixture(async ({ sqlite, env, options, requests }) => {
    sqlite.exec(`INSERT INTO competitive_events VALUES ('bad-id!','Bad event','bad-event','2026-12-31T19:00:00Z','2027-01-01T21:00:00Z','registration_open','public','survival');
      INSERT INTO competitive_event_servers VALUES ('bad-id!','server-1','survival',1),('bad-id!','server-2','survival',1);`);
    assert.equal((await publishReadyDiscordEvent(env, options)).status, "sent");
    assert.match(String(requests[0].body), /Survivor Cup/);
  });
  const mutations = [
    "UPDATE competitive_events SET visibility='private'", "UPDATE competitive_events SET status='draft'",
    "UPDATE competitive_events SET ends_at='2026-01-01'", "UPDATE competitive_events SET starts_at=NULL",
    "UPDATE competitive_event_servers SET approved=0 WHERE server_id='server-2'",
    "UPDATE linked_servers SET server_category='deathmatch' WHERE id='server-2'",
    "UPDATE linked_servers SET lifecycle_status='legacy_offline' WHERE id='server-2'",
    "UPDATE linked_servers SET listing_visibility='private' WHERE id='server-2'",
    "UPDATE linked_servers SET is_online=0 WHERE id='server-2'",
    "UPDATE dzn_server_status_evidence SET server_status_confirmed_at='2026-12-30T18:00:00Z' WHERE server_id='server-2'",
    "DELETE FROM dzn_server_status_evidence WHERE server_id='server-2'",
  ];
  for (const mutation of mutations) await withFixture(async ({ sqlite, env, options, requests }) => {
    sqlite.exec(mutation); assert.equal((await publishReadyDiscordEvent(env, options)).status, "no_op", mutation);
    assert.equal(requests.length, 0);
  });
  await withFixture(async ({ sqlite, env, options, requests }) => {
    assert.equal((await publishReadyDiscordEvent(env, { ...options, verifyChannel: async () => ({ ...channel, can_send: false }) })).status, "failed");
    assert.equal(requests.length, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM discord_announcement_posts").get()?.n, 0);
  });
  await withFixture(async ({ sqlite, env, options }) => {
    const broken = { ...options, request: async () => { throw new Error("synthetic network failure"); } };
    assert.equal((await publishReadyDiscordEvent(env, broken)).status, "failed");
    assert.equal(sqlite.prepare("SELECT status FROM discord_announcement_posts").get()?.status, "uncertain");
    assert.equal((await publishReadyDiscordEvent(env, options)).status, "no_op");
  });
  await withFixture(async ({ sqlite, env, options }) => {
    let calls = 0;
    const delayed = { ...options, request: async () => { calls++; await new Promise((resolve) => setTimeout(resolve, 10)); return Response.json({ id: "333333333333333333", channel_id: EVENT_CHANNEL_ID }); } };
    const results = await Promise.all([publishReadyDiscordEvent(env, delayed), publishReadyDiscordEvent(env, delayed)]);
    assert.equal(calls, 1); assert.deepEqual(results.map((r) => r.status).sort(), ["no_op", "sent"]);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM discord_announcement_posts").get()?.n, 1);
  });
  await withFixture(async ({ sqlite, env, options, requests }) => {
    sqlite.exec("INSERT INTO discord_announcement_posts (id,event_type,dedupe_key,status) VALUES ('crashed','central_competitive_event_ready','central-event-ready:event-1','claimed')");
    assert.equal((await publishReadyDiscordEvent(env, options)).status, "no_op"); assert.equal(requests.length, 0);
  });
  await withFixture(async ({ sqlite, env, options, requests }) => {
    const changed = { ...options, verifyChannel: async () => { sqlite.exec("UPDATE competitive_events SET visibility='private'"); return channel; } };
    assert.equal((await publishReadyDiscordEvent(env, changed)).status, "no_op");
    assert.equal(requests.length, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM discord_announcement_posts").get()?.n, 0);
  });
  await withFixture(async ({ env, options, requests }) => {
    assert.equal((await publishReadyDiscordEvent({ ...env, DZN_EVENT_ANNOUNCEMENTS_DISABLED: "true" }, options)).status, "no_op");
    assert.equal(requests.length, 0);
  });
  await withFixture(async ({ env, options, requests }) => {
    const pending: Promise<unknown>[] = [];
    const context = { env: { ...env, DZN_CRON_SECRET: "synthetic-cron-secret" }, request: new Request("https://example.test", {
      method: "POST", headers: { "x-dzn-cron-secret": "synthetic-cron-secret", "content-type": "application/json" },
      body: JSON.stringify({ source: "cloudflare-scheduled", cron: "* * * * *" }),
    }), waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
      params: {}, next: async () => new Response(null, { status: 404 }), data: {} } as PagesContext;
    const response = await handleDiscordPostRun(context, {
      now: () => now,
      announce: (runtimeEnv) => publishReadyDiscordEvent(runtimeEnv, options),
      dispatch: async () => ({ ok: true, processed: 0, edited: 0, sent: 0, posted: 0, skipped: 0, failed: 0, budgetExhausted: false, results: [] }),
    });
    assert.equal(response.status, 200); assert.equal(pending.length, 1);
    await Promise.all(pending); assert.equal(requests.length, 1);
  });
  console.log("Central event announcement fixture tests passed (local SQLite and simulated Discord only).");
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
