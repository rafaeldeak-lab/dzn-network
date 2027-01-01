import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { publishCentralReleaseUpdates, RELEASE_CHANNEL_ID, RELEASE_GUILD_ID, releaseUpdatesDue } from "../functions/_lib/central-discord-release-updates";
import type { DiscordPostingChannel } from "../functions/_lib/discord-posting";
import type { Env } from "../functions/_lib/types";
import type { PagesContext } from "../functions/_lib/types";
import type { DznOfficialUpdate } from "../lib/dzn-updates";
import { handleDiscordPostRun } from "../functions/api/sync/discord-posts/run";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const now = new Date("2027-01-01T12:05:00Z");
const update = (id: string, date = "2027-01-01"): DznOfficialUpdate => ({ id, publishedAt: date,
  audience: "Everyone", category: "Community", title: `Update ${id}`, summary: `News ${id}`, href: "/updates" });
const updates = [update("latest"), update("second"), update("baseline", "2026-12-31"), update("old", "2026-12-30")];
const channel = { channel_id: RELEASE_CHANNEL_ID, channel_type: "text", permission_source: "guild_roles", can_view: true,
  can_send: true, can_embed: true, can_read_history: true, can_post: true } as DiscordPostingChannel;

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("migrations/0056_discord_server_announcements.sql", "utf8"));
  sql.exec(readFileSync("migrations/0016_automation_cron_runs.sql", "utf8"));
  sql.exec(readFileSync("migrations/0024_cron_run_metrics.sql", "utf8"));
  const db = { prepare(query: string) { const statement = sql.prepare(query); return { bind(...args: unknown[]) { return {
    async all() { return { success: true, results: statement.all(...args) }; },
    async run() { return { success: true, meta: { changes: Number(statement.run(...args).changes) } }; },
  }; } }; } } as unknown as D1Database;
  const env = { DB: db, DISCORD_BOT_TOKEN: "fixture-token", DZN_DISCORD_RELEASE_UPDATES_ENABLED: "true",
    DZN_DISCORD_RELEASE_BASELINE_ID: "baseline" } as Env;
  const bodies: Array<{ allowed_mentions: unknown; embeds: Array<{ fields: Array<{ name: string; value: string }> }> }> = [];
  const options = { now, updates, verify: async (_env: Env, guild: string, id: string) => {
    assert.equal(guild, RELEASE_GUILD_ID); assert.equal(id, RELEASE_CHANNEL_ID); return channel;
  }, request: async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body))); return Response.json({ id: "123456789012345678", channel_id: RELEASE_CHANNEL_ID });
  } };
  return { sql, env, options, bodies };
}
async function withFixture(fn: (f: ReturnType<typeof fixture>) => Promise<void>) {
  const f = fixture(); try { await fn(f); } finally { f.sql.close(); }
}
async function run() {
  assert.equal(releaseUpdatesDue(now), true);
  assert.equal(releaseUpdatesDue(new Date("2027-01-01T12:06:00Z")), false);
  await withFixture(async ({ sql, env, options, bodies }) => {
    assert.equal((await publishCentralReleaseUpdates({ ...env, DZN_DISCORD_RELEASE_UPDATES_ENABLED: undefined }, options)).status, "no_op");
    const result = await publishCentralReleaseUpdates(env, options);
    assert.deepEqual(result, { status: "sent", count: 2 });
    assert.equal(bodies.length, 1);
    assert.deepEqual(bodies[0].allowed_mentions, { parse: [] });
    assert.deepEqual(bodies[0].embeds[0].fields.map(field => field.name), ["Update second", "Update latest"]);
    assert.match(bodies[0].embeds[0].fields[0].value, /https:\/\/dayz-network\.com\/updates/);
    assert.equal(sql.prepare("SELECT count(*) AS n FROM discord_announcement_posts WHERE status='sent'").get()?.n, 2);
    assert.equal((await publishCentralReleaseUpdates(env, options)).status, "no_op");
    assert.equal(bodies.length, 1);
  });
  await withFixture(async ({ env, options, bodies }) => {
    assert.equal((await publishCentralReleaseUpdates({ ...env, DZN_DISCORD_RELEASE_BASELINE_ID: "missing" }, options)).status, "failed");
    assert.equal((await publishCentralReleaseUpdates(env, { ...options, updates: [update("future", "2099-01-01"), update("baseline")] })).status, "no_op");
    assert.equal((await publishCentralReleaseUpdates(env, { ...options, updates: [{ ...update("bad"), href: "//attacker.invalid" }, update("baseline")] })).status, "failed");
    assert.equal((await publishCentralReleaseUpdates(env, { ...options, updates: [update("bad", "2027-02-30"), update("baseline")] })).status, "failed");
    assert.equal((await publishCentralReleaseUpdates(env, { ...options, updates: [update("same"), update("same"), update("baseline")] })).status, "failed");
    assert.equal(bodies.length, 0);
  });
  await withFixture(async ({ sql, env, options, bodies }) => {
    assert.equal((await publishCentralReleaseUpdates(env, { ...options, verify: async () => ({ ...channel, can_send: false }) })).status, "failed");
    assert.equal(sql.prepare("SELECT count(*) AS n FROM discord_announcement_posts").get()?.n, 0);
    assert.equal(bodies.length, 0);
  });
  await withFixture(async ({ sql, env, options, bodies }) => {
    const failed = { ...options, request: async () => { throw new Error("fixture timeout"); } };
    assert.equal((await publishCentralReleaseUpdates(env, failed)).status, "failed");
    assert.equal(sql.prepare("SELECT count(*) AS n FROM discord_announcement_posts WHERE status='uncertain'").get()?.n, 2);
    assert.deepEqual(await publishCentralReleaseUpdates(env, options), { status: "failed", reason: "previous_delivery_unconfirmed" });
    assert.equal(bodies.length, 0);
  });
  await withFixture(async ({ env, options, bodies }) => {
    // Even if the release feed changes after a timeout, do not silently post
    // later updates while the previous message might have been delivered.
    const failed = { ...options, request: async () => { throw new Error("fixture timeout"); } };
    assert.equal((await publishCentralReleaseUpdates(env, failed)).status, "failed");
    const changedFeed = [update("later"), update("baseline")];
    assert.deepEqual(await publishCentralReleaseUpdates(env, { ...options, updates: changedFeed }),
      { status: "failed", reason: "previous_delivery_unconfirmed" });
    assert.equal(bodies.length, 0);
  });
  await withFixture(async ({ env, options, bodies }) => {
    const results = await Promise.all([publishCentralReleaseUpdates(env, options), publishCentralReleaseUpdates(env, options)]);
    assert.equal(results.filter(result => result.status === "sent").length, 1);
    assert.equal(bodies.length, 1);
  });
  await withFixture(async ({ env, options, bodies }) => {
    let started!: () => void;
    let finish!: () => void;
    const posting = new Promise<void>(resolve => { started = resolve; });
    const release = new Promise<void>(resolve => { finish = resolve; });
    const first = publishCentralReleaseUpdates(env, { ...options, request: async (input, init) => {
      started();
      await release;
      return options.request(input, init);
    } });
    await posting;
    try {
      assert.deepEqual(await publishCentralReleaseUpdates(env, { ...options, updates: [update("later"), update("baseline")] }),
        { status: "failed", reason: "previous_delivery_unconfirmed" });
      assert.equal(bodies.length, 0);
    } finally {
      finish();
    }
    assert.equal((await first).status, "sent");
    assert.equal(bodies.length, 1);
  });
  await withFixture(async ({ env, options, bodies }) => {
    const batch = [update("five"), update("four"), update("three"), update("two"), update("one"), update("baseline")];
    assert.deepEqual(await publishCentralReleaseUpdates(env, { ...options, updates: batch }), { status: "sent", count: 4 });
    assert.deepEqual(await publishCentralReleaseUpdates(env, { ...options, updates: batch }), { status: "sent", count: 1 });
    assert.equal(bodies.length, 2);
    assert.deepEqual(bodies.flatMap(body => body.embeds[0].fields.map(field => field.name)),
      ["Update one", "Update two", "Update three", "Update four", "Update five"]);
  });
  await withFixture(async ({ env, options, bodies }) => {
    const hostile = [{ ...update("safe"), title: "News @everyone", summary: "<@123456789012345678> updates" }, update("baseline")];
    assert.equal((await publishCentralReleaseUpdates(env, { ...options, updates: hostile })).status, "sent");
    assert.doesNotMatch(JSON.stringify(bodies[0]), /@everyone|<@/);
  });
  await withFixture(async ({ sql, env, options, bodies }) => {
    const role = "1588577384880406712";
    const allowed = { ...channel, permission_diagnostics: { ...channel.permission_diagnostics,
      bot_has_administrator: false, effective_channel_permissions: String(1 << 17) } };
    const request: typeof fetch = async (input, init) => {
      if (String(input).endsWith(`/guilds/${RELEASE_GUILD_ID}/roles`))
        return Response.json([{ id: role, name: "DZN Updates", managed: false, permissions: "0", mentionable: false }]);
      return options.request(input, init);
    };
    const result = await publishCentralReleaseUpdates({ ...env, DZN_DISCORD_OPT_IN_PINGS_ENABLED: "true" },
      { ...options, verify: async () => allowed, request });
    assert.equal(result.status, "sent");
    assert.deepEqual(bodies[0].allowed_mentions, { parse: [], roles: [role] });
    assert.equal((bodies[0] as unknown as { content: string }).content, `<@&${role}>`);
    assert.equal(sql.prepare("SELECT count(*) AS n FROM discord_announcement_posts WHERE status='sent'").get()?.n, 2);
  });
  await withFixture(async ({ sql, env, options, bodies }) => {
    const role = "1588577384880406712";
    const allowed = { ...channel, permission_diagnostics: { ...channel.permission_diagnostics,
      bot_has_administrator: false, effective_channel_permissions: String(1 << 17) } };
    for (const mentionable of [true, undefined]) {
      const request: typeof fetch = async () => Response.json([{ id: role, name: "DZN Updates", managed: false, permissions: "0", mentionable }]);
      assert.deepEqual(await publishCentralReleaseUpdates({ ...env, DZN_DISCORD_OPT_IN_PINGS_ENABLED: "true" },
        { ...options, verify: async () => allowed, request }), { status: "failed", reason: "opt_in_ping_not_verified" });
    }
    assert.equal(sql.prepare("SELECT count(*) AS n FROM discord_announcement_posts").get()?.n, 0);
    assert.equal(bodies.length, 0);
  });
  await withFixture(async ({ sql, env, options, bodies }) => {
    const denied = { ...channel, permission_diagnostics: { ...channel.permission_diagnostics,
      bot_has_administrator: false, effective_channel_permissions: "0" } };
    assert.deepEqual(await publishCentralReleaseUpdates({ ...env, DZN_DISCORD_OPT_IN_PINGS_ENABLED: "true" },
      { ...options, verify: async () => denied }), { status: "failed", reason: "opt_in_ping_not_verified" });
    assert.equal(sql.prepare("SELECT count(*) AS n FROM discord_announcement_posts").get()?.n, 0);
    assert.equal(bodies.length, 0);
  });
  await withFixture(async ({ sql, env, options, bodies }) => {
    const pending: Promise<unknown>[] = [];
    const context = { env: { ...env, DZN_CRON_SECRET: "fixture-cron-secret" },
      request: new Request("https://example.test", { method: "POST", headers: { "x-dzn-cron-secret": "fixture-cron-secret",
        "content-type": "application/json" }, body: JSON.stringify({ source: "cloudflare-scheduled", cron: "* * * * *", scheduled_time: now.getTime() }) }),
      waitUntil: (promise: Promise<unknown>) => { pending.push(promise); }, params: {},
      next: async () => new Response(null, { status: 404 }), data: {} } as PagesContext;
    const response = await handleDiscordPostRun(context, { now: () => new Date(now.getTime() + 65_000),
      publishReleases: (runtimeEnv, runtimeOptions) => publishCentralReleaseUpdates(runtimeEnv, { ...options, ...runtimeOptions }),
      dispatch: async () => ({ ok: true, processed: 0, edited: 0, sent: 0, posted: 0, skipped: 0, failed: 0, budgetExhausted: false, results: [] }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual({ ...sql.prepare("SELECT job_type, status, error_message FROM automation_cron_runs").get() },
      { job_type: "discord-posts", status: "no_op", error_message: "discord_no_due_post" });
    assert.equal(pending.length, 1);
    await Promise.all(pending);
    assert.equal(bodies.length, 1);
  });
  await withFixture(async ({ env, options, bodies }) => {
    const pending: Promise<unknown>[] = [];
    const context = { env: { ...env, DZN_CRON_SECRET: "fixture-cron-secret" },
      request: new Request("https://example.test", { method: "POST", headers: { "x-dzn-cron-secret": "fixture-cron-secret",
        "content-type": "application/json" }, body: JSON.stringify({ source: "cloudflare-scheduled", cron: "* * * * *", scheduled_time: now.getTime() }) }),
      waitUntil: (promise: Promise<unknown>) => { pending.push(promise); }, params: {},
      next: async () => new Response(null, { status: 404 }), data: {} } as PagesContext;
    await handleDiscordPostRun(context, { now: () => new Date(now.getTime() + 180_000),
      publishReleases: runtimeEnv => publishCentralReleaseUpdates(runtimeEnv, options),
      dispatch: async () => ({ ok: true, processed: 0, edited: 0, sent: 0, posted: 0, skipped: 0, failed: 0, budgetExhausted: false, results: [] }),
    });
    assert.equal(pending.length, 0);
    assert.equal(bodies.length, 0);
  });
  console.log("Central release updates: simulated Discord, baseline, privacy, deduplication and timeout checks passed.");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
