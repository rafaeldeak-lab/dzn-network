import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { EVENT_CHANNEL_ID, EVENT_GUILD_ID, eventAnnouncementDue, publishReadyDiscordEvent, publishDiscordEventReminder } from "../functions/_lib/central-discord-events";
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

function reminderOptions(f: ReturnType<typeof fixture>) {
  f.sqlite.exec(`UPDATE competitive_events SET starts_at='2026-12-31T18:45:00Z', ends_at='2026-12-31T21:00:00Z';
    INSERT INTO discord_announcement_posts (id,event_type,channel_id,message_id,dedupe_key,status,created_at,updated_at)
    VALUES ('prior','central_competitive_event_ready','${EVENT_CHANNEL_ID}','333333333333333333','central-event-ready:event-1','sent',
      '2026-12-31T17:45:00Z','2026-12-31T17:45:00Z');`);
  const reminderTime = new Date("2026-12-31T18:02:00Z");
  const role = "1588577478874759258";
  const env = { ...f.env, DZN_DISCORD_OPT_IN_PINGS_ENABLED: "true" };
  const allowed = { ...channel, permission_diagnostics: { ...channel.permission_diagnostics,
    bot_has_administrator: false, effective_channel_permissions: String(1 << 17) } };
  const request: typeof fetch = async (input, init) => {
    if (String(input).endsWith(`/guilds/${EVENT_GUILD_ID}/roles`))
      return Response.json([{ id: role, name: "DZN Events", managed: false, permissions: "0", mentionable: false }]);
    return f.options.request(input, init);
  };
  return { env, role, options: { ...f.options, now: reminderTime, verifyChannel: async () => allowed, request } };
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
  await withFixture(async (f) => {
    const { env, role, options } = reminderOptions(f);
    assert.deepEqual(await publishDiscordEventReminder(env, options), { status: "sent" });
    const body = JSON.parse(String(f.requests[0].body));
    assert.equal(body.content, `<@&${role}>`);
    assert.deepEqual(body.allowed_mentions, { parse: [], roles: [role] });
    assert.match(body.embeds[0].description, /starts soon/);
    assert.equal(body.embeds[0].url, "https://dayz-network.com/events/tournaments?event=survivor-cup");
    assert.equal(f.sqlite.prepare("SELECT status FROM discord_announcement_posts WHERE dedupe_key = 'central-event-reminder:event-1'").get()?.status, "sent");
    assert.equal((await publishDiscordEventReminder(env, options)).status, "no_op");
    assert.equal(f.requests.length, 1, "a reminder must not be sent twice");
  });
  const reminderMutations = [
    "DELETE FROM discord_announcement_posts WHERE id='prior'",
    "UPDATE discord_announcement_posts SET status='uncertain' WHERE id='prior'",
    "UPDATE discord_announcement_posts SET channel_id='111111111111111111' WHERE id='prior'",
    "UPDATE discord_announcement_posts SET message_id=NULL WHERE id='prior'",
    "UPDATE discord_announcement_posts SET updated_at='2026-12-31T18:00:00Z' WHERE id='prior'",
    "UPDATE competitive_events SET starts_at='2026-12-31T19:03:00Z'",
    "UPDATE competitive_events SET starts_at='2026-12-31T18:06:00Z'",
    "UPDATE competitive_events SET starts_at='2026-12-31T18:00:00Z'",
    "UPDATE competitive_events SET visibility='private'",
    "UPDATE competitive_events SET status='draft'",
    "UPDATE competitive_events SET status='live'",
    "UPDATE competitive_event_servers SET approved=0 WHERE server_id='server-2'",
    "UPDATE dzn_server_status_evidence SET server_status_confirmed_at='2026-12-30T18:00:00Z' WHERE server_id='server-2'",
  ];
  for (const mutation of reminderMutations) await withFixture(async (f) => {
    const { env, options } = reminderOptions(f);
    f.sqlite.exec(mutation);
    assert.equal((await publishDiscordEventReminder(env, options)).status, "no_op", mutation);
    assert.equal(f.requests.length, 0, mutation);
  });
  for (const start of ["2026-12-31T18:07:00Z", "2026-12-31T19:02:00Z"]) await withFixture(async (f) => {
    const { env, options } = reminderOptions(f);
    f.sqlite.prepare("UPDATE competitive_events SET starts_at=?").run(start);
    assert.equal((await publishDiscordEventReminder(env, options)).status, "sent", `boundary ${start}`);
    assert.equal(f.requests.length, 1);
  });
  await withFixture(async (f) => {
    const { env, options } = reminderOptions(f);
    assert.equal((await publishDiscordEventReminder({ ...env, DZN_DISCORD_OPT_IN_PINGS_ENABLED: "false" }, options)).status, "no_op");
    assert.equal((await publishDiscordEventReminder({ ...env, DZN_EVENT_ANNOUNCEMENTS_DISABLED: "true" }, options)).status, "no_op");
    assert.equal((await publishDiscordEventReminder({ ...env, DZN_EVENT_REMINDERS_DISABLED: "true" }, options)).status, "no_op");
    assert.equal((await publishDiscordEventReminder(env, { ...options, now: new Date("2026-12-31T18:06:00Z") })).status, "no_op");
    assert.equal(f.requests.length, 0);
  });
  await withFixture(async (f) => {
    const { env, options } = reminderOptions(f);
    const badRole: typeof fetch = async () => Response.json([{ id: "1588577478874759258", name: "Wrong role", managed: false, permissions: "0" }]);
    assert.equal((await publishDiscordEventReminder(env, { ...options, request: badRole })).status, "failed");
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM discord_announcement_posts WHERE event_type='central_competitive_event_reminder'").get()?.n, 0);
  });
  await withFixture(async (f) => {
    const { env, options } = reminderOptions(f);
    const broken: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/roles")) return options.request(input, init);
      throw new Error("synthetic timeout");
    };
    assert.equal((await publishDiscordEventReminder(env, { ...options, request: broken })).status, "failed");
    assert.equal(f.sqlite.prepare("SELECT status FROM discord_announcement_posts WHERE dedupe_key='central-event-reminder:event-1'").get()?.status, "uncertain");
    assert.equal((await publishDiscordEventReminder(env, options)).status, "no_op");
    assert.equal(f.requests.length, 0);
  });
  await withFixture(async (f) => {
    const { env, options } = reminderOptions(f);
    const outcomes = await Promise.all([publishDiscordEventReminder(env, options), publishDiscordEventReminder(env, options)]);
    assert.deepEqual(outcomes.map(result => result.status).sort(), ["no_op", "sent"]);
    assert.equal(f.requests.length, 1, "overlapping ticks must send only one reminder");
  });
  await withFixture(async (f) => {
    const { env, options } = reminderOptions(f);
    const changed = { ...options, verifyChannel: async () => {
      f.sqlite.exec("UPDATE competitive_events SET visibility='private'"); return options.verifyChannel();
    } };
    assert.equal((await publishDiscordEventReminder(env, changed)).status, "no_op");
    assert.equal(f.requests.length, 0);
  });
  await withFixture(async (f) => {
    const { env, options } = reminderOptions(f);
    const pending: Promise<unknown>[] = [];
    const context = { env: { ...env, DZN_CRON_SECRET: "synthetic-cron-secret" }, request: new Request("https://example.test", {
      method: "POST", headers: { "x-dzn-cron-secret": "synthetic-cron-secret", "content-type": "application/json" },
      body: JSON.stringify({ source: "cloudflare-scheduled", cron: "* * * * *", scheduled_time: options.now.getTime() }),
    }), waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
      params: {}, next: async () => new Response(null, { status: 404 }), data: {} } as PagesContext;
    const response = await handleDiscordPostRun(context, {
      now: () => options.now, announce: (runtimeEnv, runtimeOptions) => publishReadyDiscordEvent(runtimeEnv, { ...options, ...runtimeOptions }),
      dispatch: async () => ({ ok: true, processed: 0, edited: 0, sent: 0, posted: 0, skipped: 0, failed: 0, budgetExhausted: false, results: [] }),
    });
    assert.equal(response.status, 200); assert.equal(pending.length, 1);
    await Promise.all(pending); assert.equal(f.requests.length, 1);
  });
  await withFixture(async (f) => {
    const { env, options } = reminderOptions(f);
    const pending: Promise<unknown>[] = [];
    let reminderPermission: boolean | undefined;
    const buildContext = (source: string, scheduledTime: number, secret: string) => ({
      env: { ...env, DZN_CRON_SECRET: "synthetic-cron-secret" },
      request: new Request("https://example.test", {
        method: "POST", headers: { "x-dzn-cron-secret": secret, "content-type": "application/json" },
        body: JSON.stringify({ source, cron: "* * * * *", scheduled_time: scheduledTime }),
      }),
      waitUntil: (promise: Promise<unknown>) => { pending.push(promise); },
      params: {}, next: async () => new Response(null, { status: 404 }), data: {},
    } as PagesContext);
    const handlers = {
      now: () => options.now,
      announce: async (_env: Env, runtimeOptions?: { allowReminders?: boolean }) => {
        reminderPermission = runtimeOptions?.allowReminders; return { status: "no_op", reason: "no_ready_event" } as const;
      },
      dispatch: async () => ({ ok: true, processed: 0, edited: 0, sent: 0, posted: 0, skipped: 0, failed: 0, budgetExhausted: false, results: [] }),
    };
    assert.equal((await handleDiscordPostRun(buildContext("cloudflare-scheduled", options.now.getTime(), "wrong-secret"), handlers)).status, 401);
    await handleDiscordPostRun(buildContext("cloudflare-scheduled", options.now.getTime() - 180_000, "synthetic-cron-secret"), handlers);
    await handleDiscordPostRun(buildContext("manual", options.now.getTime(), "synthetic-cron-secret"), handlers);
    await Promise.all(pending);
    assert.equal(reminderPermission, false, "stale ticks must not enable reminders");
    assert.equal(pending.length, 1, "only the authenticated scheduled request may run announcements");
  });
  console.log("Central event announcement fixture tests passed (local SQLite and simulated Discord only).");
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
