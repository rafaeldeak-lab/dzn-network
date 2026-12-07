import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import {
  DZN_CENTRAL_STATS_GUILD_ID,
  isCentralDiscordStatsDigestWindow,
  publishCentralDiscordStatsDigest,
} from "../functions/_lib/central-discord-stats";
import type { DiscordPostingChannel } from "../functions/_lib/discord-posting";
import type { Env } from "../functions/_lib/types";
import { handleCentralDiscordStatsRun } from "../functions/api/sync/central-discord-stats/run";
import { runAutoUpdateTick } from "../workers/dzn-auto-update-worker";

type Row = Record<string, unknown>;
type LocalSqlite = { exec(sql: string): void; close(): void; prepare(sql: string): {
  run(...args: unknown[]): { changes: number }; get(...args: unknown[]): Row | undefined; all(...args: unknown[]): Row[];
} };
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => LocalSqlite };


const channelId = "111111111111111111";
const otherChannelId = "222222222222222222";
const messageId = "333333333333333333";
const now = new Date("2026-12-07T18:12:00.000Z");
const fixtureToken = "synthetic-fixture-token";

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("migrations/0116_central_discord_stats_deliveries.sql", "utf8"));
  sqlite.exec("CREATE TABLE public_api_snapshots (snapshot_key TEXT, access_level TEXT, payload_json TEXT, generated_at TEXT)");
  const db = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...args: (string | null)[]) {
          return {
            async first() { return statement.get(...args) ?? null; },
            async run() { return { success: true, meta: { changes: Number(statement.run(...args).changes) } }; },
          };
        },
      };
    },
  } as unknown as D1Database;

  function snapshot(payloadOverrides: Record<string, unknown> = {}, generatedAt = "2026-12-07T18:00:00.000Z", access = "preview") {
    sqlite.exec("DELETE FROM public_api_snapshots");
    sqlite.prepare("INSERT INTO public_api_snapshots VALUES (?, ?, ?, ?)").run("home-stats:preview", access, JSON.stringify({
      access_level: "preview",
      is_locked: true,
      loggedIn: false,
      previewMode: true,
      source: "live",
      hasAdmData: true,
      lastSuccessfulAdmImportAt: "2026-12-07T16:30:00.000Z",
      totals: { statsActiveServers: 4, killsTracked: 12345, totalEventsTracked: 67890 },
      privateFixtureMarker: "@everyone secret fixture name",
      topPlayers: [{ player_name: "should-not-leak" }],
      ...payloadOverrides,
    }), generatedAt);
  }

  snapshot();
  const env = {
    DB: db,
    DISCORD_BOT_TOKEN: fixtureToken,
    DZN_CENTRAL_STATS_WEEKLY_ENABLED: "true",
    DZN_CENTRAL_STATS_GUILD_ID,
    DZN_CENTRAL_STATS_CHANNEL_ID: channelId,
  };
  const requests: { input: string; init?: RequestInit }[] = [];
  let verifications = 0;
  let channelOverrides: Partial<DiscordPostingChannel> | null = {};
  const options = {
    now,
    verifyChannel: async (_env: unknown, guild: string, id: string) => {
      verifications++;
      assert.equal(guild, DZN_CENTRAL_STATS_GUILD_ID);
      return channelOverrides && {
        channel_id: id,
        channel_type: "text",
        permission_source: "guild_roles",
        can_view: true,
        can_send: true,
        can_embed: true,
        can_read_history: true,
        can_post: true,
        ...channelOverrides,
      } as DiscordPostingChannel;
    },
    request: async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ input: String(input), init });
      const requestedChannel = String(input).split("/").at(-2);
      return Response.json({ id: messageId, channel_id: requestedChannel });
    },
  };
  const receipt = () => sqlite.prepare("SELECT * FROM central_discord_stats_deliveries").all();
  return { sqlite, env, snapshot, options, requests, receipt, getVerifications: () => verifications, setChannel: (next: typeof channelOverrides) => { channelOverrides = next; } };
}

async function test(name: string, check: (setup: ReturnType<typeof fixture>) => Promise<void>) {
  const setup = fixture();
  try { await check(setup); }
  catch (error) { throw new Error(name, { cause: error }); }
  finally { setup.sqlite.close(); }
}

async function run() {
  await test("off, before and after the weekly window never reach DB or Discord", async ({ env, options, requests, getVerifications, receipt }) => {
    assert.equal(isCentralDiscordStatsDigestWindow(new Date("2026-12-07T17:59:59Z")), false);
    assert.equal(isCentralDiscordStatsDigestWindow(new Date("2026-12-07T18:00:00Z")), true);
    assert.equal(isCentralDiscordStatsDigestWindow(new Date("2026-12-07T18:59:59Z")), true);
    assert.equal(isCentralDiscordStatsDigestWindow(new Date("2026-12-07T19:00:00Z")), false);
    assert.equal(isCentralDiscordStatsDigestWindow(new Date("2026-12-08T18:00:00Z")), false);
    const forbiddenDb = { prepare() { throw new Error("disabled or early run touched D1"); } } as unknown as D1Database;
    assert.deepEqual(await publishCentralDiscordStatsDigest({ ...env, DB: forbiddenDb, DZN_CENTRAL_STATS_WEEKLY_ENABLED: undefined }, options),
      { status: "no_op", reason: "central_stats_disabled" });
    assert.deepEqual(await publishCentralDiscordStatsDigest({ ...env, DB: forbiddenDb }, { ...options, now: new Date("2026-12-07T19:00:00Z") }),
      { status: "no_op", reason: "central_stats_not_due" });
    assert.equal(requests.length, 0);
    assert.equal(getVerifications(), 0);
    assert.deepEqual(receipt(), []);
  });

  await test("only the owner's DZN guild and configured snowflake channel are eligible", async ({ env, options, requests, getVerifications, receipt }) => {
    for (const invalid of [
      { DZN_CENTRAL_STATS_GUILD_ID: otherChannelId },
      { DZN_CENTRAL_STATS_CHANNEL_ID: "not-an-id" },
      { DISCORD_BOT_TOKEN: "" },
    ]) {
      assert.deepEqual(await publishCentralDiscordStatsDigest({ ...env, ...invalid }, options),
        { status: "failed", reason: "central_stats_not_configured" });
    }
    assert.equal(requests.length, 0);
    assert.equal(getVerifications(), 0);
    assert.deepEqual(receipt(), []);
  });

  await test("reject missing, stale, authenticated, incomplete and fallback snapshots", async ({ sqlite, env, snapshot, options, requests, getVerifications, receipt }) => {
    sqlite.exec("DELETE FROM public_api_snapshots");
    const unavailable = { status: "no_op", reason: "central_stats_fresh_public_snapshot_unavailable" };
    assert.deepEqual(await publishCentralDiscordStatsDigest(env, options), unavailable);
    const wrongSnapshots = [
      { payload: {}, generated: "2026-12-07T17:11:59Z" },
      { payload: {}, generated: "2026-12-07T18:12:01Z" },
      { payload: { lastSuccessfulAdmImportAt: "2026-12-06T18:11:59Z" } },
      { payload: { source: "last_known" } },
      { payload: { hasAdmData: false } },
      { payload: { access_level: "full" } },
      { payload: {}, access: "full" },
      { payload: { totals: { killsTracked: 1, totalEventsTracked: 1 } } },
      { payload: { stale: true } },
      { payload: { loggedIn: true } },
      { payload: { previewMode: false } },
      { payload: { is_locked: false } },
      { payload: { source: "last_known_adm_preview", hasAdmData: false, totals: { statsActiveServers: 4, killsTracked: 0, totalEventsTracked: 0 } } },
      { payload: { source: "last_known_adm_preview", hasAdmData: false, totals: { statsActiveServers: 4, killsTracked: 4, totalEventsTracked: 3 } } },
    ];
    for (const { payload, generated, access } of wrongSnapshots) {
      snapshot(payload, generated, access);
      assert.deepEqual(await publishCentralDiscordStatsDigest(env, options), unavailable);
    }
    sqlite.prepare("UPDATE public_api_snapshots SET payload_json = ?").run("{ invalid JSON");
    assert.deepEqual(await publishCentralDiscordStatsDigest(env, options), unavailable);
    assert.equal(requests.length, 0);
    assert.equal(getVerifications(), 0);
    assert.deepEqual(receipt(), []);
  });

  await test("accept a scheduled prewarm snapshot with real ADM evidence despite unset hasAdmData", async ({ env, snapshot, options, requests, receipt }) => {
    snapshot({ source: "last_known_adm_preview", hasAdmData: false });
    assert.equal((await publishCentralDiscordStatsDigest(env, options)).status, "sent");
    assert.equal(requests.length, 1);
    assert.equal(receipt()[0]?.status, "sent");
  });

  await test("reject mismatched or unverified channels before claiming", async ({ env, options, requests, setChannel, receipt }) => {
    for (const result of [null, { channel_id: otherChannelId }, { channel_type: "announcement" } as const, { permission_source: "unknown" } as const,
      { can_view: false }, { can_read_history: false }, { can_embed: false }, { can_send: false }, { can_post: false }]) {
      setChannel(result);
      assert.deepEqual(await publishCentralDiscordStatsDigest(env, options), { status: "failed", reason: "central_stats_destination_not_verified" });
    }
    assert.equal(requests.length, 0);
    assert.deepEqual(receipt(), []);
  });

  await test("concurrent/replayed/retargeted execution sends one public-only snapshot", async ({ env, options, requests, receipt }) => {
    const results = await Promise.all([0, 1, 2, 3].map(() => publishCentralDiscordStatsDigest(env, options)));
    assert.equal(results.filter((value) => value.status === "sent").length, 1);
    assert.equal(results.filter((value) => value.status === "no_op" && value.reason === "central_stats_already_handled").length, 3);
    assert.deepEqual(await publishCentralDiscordStatsDigest({ ...env, DZN_CENTRAL_STATS_CHANNEL_ID: otherChannelId }, options),
      { status: "no_op", reason: "central_stats_already_handled" });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].input, `https://discord.com/api/v10/channels/${channelId}/messages`);
    assert.equal(requests[0].init?.method, "POST");
    assert.equal(requests[0].init?.redirect, "manual");
    const body = String(requests[0].init?.body);
    const payload = JSON.parse(body);
    assert.match(payload.nonce, /^[0-9a-f]{24}$/);
    assert.equal(payload.enforce_nonce, true);
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
    assert.equal(payload.embeds[0].url, "https://www.dayz-network.com/");
    assert.equal(payload.embeds[0].fields[1].value, "12,345");
    assert.equal(payload.embeds[0].fields[2].value, "67,890");
    assert.match(body, /not activity totals for the last seven days/);
    assert.doesNotMatch(body, /secret fixture name|should-not-leak|@everyone/);
    assert.equal(receipt().length, 1);
    assert.equal(receipt()[0]?.status, "sent");
    assert.equal(receipt()[0].message_id, messageId);
    assert.equal(receipt()[0].period_start_utc, "2026-12-07");
  });

  await test("same counts next week remain quiet; changed counts send once", async ({ env, snapshot, options, requests, receipt, getVerifications }) => {
    assert.equal((await publishCentralDiscordStatsDigest(env, options)).status, "sent");
    const next = { ...options, now: new Date("2026-12-14T18:12:00Z") };
    const newImport = { lastSuccessfulAdmImportAt: "2026-12-14T17:59:00Z" };
    snapshot(newImport, "2026-12-14T18:03:00Z");
    assert.deepEqual(await publishCentralDiscordStatsDigest(env, next),
      { status: "no_op", reason: "central_stats_unchanged" });
    assert.equal(getVerifications(), 1);
    assert.equal(receipt().length, 1);
    snapshot({ ...newImport, totals: { statsActiveServers: 4, killsTracked: 12346, totalEventsTracked: 67891 } }, "2026-12-14T18:06:00Z");
    assert.equal((await publishCentralDiscordStatsDigest(env, next)).status, "sent");
    assert.equal((await publishCentralDiscordStatsDigest(env, next)).status, "no_op");
    assert.equal(requests.length, 2);
    assert.notEqual(receipt()[0]?.snapshot_key, receipt()[1]?.snapshot_key);
  });

  await test("an uncertain create is not repeated next week on identical data", async ({ env, snapshot, options, requests, receipt }) => {
    assert.equal((await publishCentralDiscordStatsDigest(env, { ...options, request: async () => { throw new Error("ambiguous create"); } })).status, "failed");
    snapshot({ lastSuccessfulAdmImportAt: "2026-12-14T17:59:00Z" }, "2026-12-14T18:03:00Z");
    assert.deepEqual(await publishCentralDiscordStatsDigest(env, { ...options, now: new Date("2026-12-14T18:12:00Z") }),
      { status: "no_op", reason: "central_stats_unchanged" });
    assert.equal(requests.length, 0);
    assert.equal(receipt().length, 1);
  });

  for (const [label, response, storedStatus, reason] of [
    ["Discord rejects", () => new Response(null, { status: 403 }), "failed", "central_stats_discord_rejected"],
    ...[301, 302, 307, 308].map((status) => [`Discord redirect ${status}`, () => new Response(null, { status, headers: { location: "https://redirect.invalid/" } }), "uncertain", "central_stats_discord_redirect"] as const),
    ["Discord ambiguous", () => { throw new Error("transport timeout"); }, "uncertain", "central_stats_delivery_uncertain"],
    ["Discord mismatched receipt", () => Response.json({ id: messageId, channel_id: otherChannelId }), "uncertain", "central_stats_delivery_uncertain"],
  ] as const) {
    await test(label, async ({ env, options, receipt }) => {
      let sent = 0;
      const fail = { ...options, request: async () => { sent++; return response(); } };
      assert.deepEqual(await publishCentralDiscordStatsDigest(env, fail), { status: "failed", reason });
      assert.equal(receipt()[0]?.status, storedStatus);
      assert.deepEqual(await publishCentralDiscordStatsDigest(env, fail), { status: "no_op", reason: "central_stats_already_handled" });
      assert.equal(sent, 1);
    });
  }

  await test("receipt failure leaves the claim in place and never sends again", async ({ sqlite, env, options, requests, receipt }) => {
    sqlite.exec(`CREATE TRIGGER fail_completion BEFORE UPDATE ON central_discord_stats_deliveries
      BEGIN SELECT RAISE(FAIL, 'fixture receipt write failed'); END`);
    assert.deepEqual(await publishCentralDiscordStatsDigest(env, options),
      { status: "failed", reason: "central_stats_receipt_unconfirmed" });
    assert.equal(receipt()[0]?.status, "claimed");
    assert.deepEqual(await publishCentralDiscordStatsDigest(env, options),
      { status: "no_op", reason: "central_stats_already_handled" });
    assert.equal(requests.length, 1);
  });

  await test("changed data the following Monday opens a new period and distinct nonce", async ({ env, snapshot, options, requests, receipt }) => {
    assert.equal((await publishCentralDiscordStatsDigest(env, options)).status, "sent");
    snapshot({ lastSuccessfulAdmImportAt: "2026-12-14T17:00:00Z", totals: { statsActiveServers: 5, killsTracked: 12347, totalEventsTracked: 67895 } }, "2026-12-14T18:00:00Z");
    assert.equal((await publishCentralDiscordStatsDigest(env, { ...options, now: new Date("2026-12-14T18:05:00Z") })).status, "sent");
    assert.deepEqual(receipt().map((row) => row.period_start_utc).sort(), ["2026-12-07", "2026-12-14"]);
    const nonces = requests.map((request) => JSON.parse(String(request.init?.body)).nonce);
    assert.equal(new Set(nonces).size, 2);
  });

  await test("missing receipt schema cannot send", async ({ sqlite, env, options, requests }) => {
    sqlite.exec("DROP TABLE central_discord_stats_deliveries");
    assert.deepEqual(await publishCentralDiscordStatsDigest(env, options),
      { status: "failed", reason: "central_stats_storage_unavailable" });
    assert.equal(requests.length, 0);
  });

  await test("scheduler through authenticated Pages route persists one receipt and stays quiet on unchanged data", async ({
    env, options, snapshot, requests, receipt,
  }) => {
    const cronSecret = "synthetic-composed-cron-secret";
    const pages = { ...env, DZN_CRON_SECRET: cronSecret } as Env;
    const worker = {
      DZN_APP_URL: "https://pages.invalid",
      DZN_CRON_SECRET: cronSecret,
      DZN_CENTRAL_STATS_WEEKLY_ENABLED: "true",
    } as Env;
    // Isolate other Worker tasks. The central task uses the real scheduler, route and publisher.
    const actualFetch = globalThis.fetch;
    let runtimeNow = new Date("2026-12-07T18:15:00Z");
    let pagesRequests = 0;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://pages.invalid");
      if (url.pathname !== "/api/sync/central-discord-stats/run") {
        return Response.json({ ok: true, task_status: "success", processed: 1 });
      }
      pagesRequests++;
      assert.equal(init?.redirect, "manual");
      return handleCentralDiscordStatsRun(
        { env: pages, request: new Request(url, init) },
        (target) => publishCentralDiscordStatsDigest(target, { ...options, now: runtimeNow }),
        async () => { throw new Error("fresh fixture must not rebuild the snapshot"); },
        () => runtimeNow,
      );
    };
    try {
      const tick = async () => {
        const results = await runAutoUpdateTick(worker, { cron: "* * * * *", scheduledTime: runtimeNow.getTime() });
        const central = results.results.find((item) => item.label === "central-discord-stats");
        assert.ok(central && "body" in central && central.body, "expected a central result");
        assert.equal(central.ok, true);
        return central.body as Record<string, unknown>;
      };
      assert.equal((await tick()).task_status, "success");
      assert.equal(receipt()[0]?.message_id, messageId);
      runtimeNow = new Date("2026-12-07T18:20:00Z");
      assert.equal((await tick()).no_op_reason, "central_stats_already_handled");
      runtimeNow = new Date("2026-12-14T18:15:00Z");
      const nextImport = { lastSuccessfulAdmImportAt: "2026-12-14T17:59:00Z" };
      snapshot(nextImport, "2026-12-14T18:03:00Z");
      assert.equal((await tick()).no_op_reason, "central_stats_unchanged");
      assert.equal(requests.length, 1);
      snapshot({ ...nextImport, totals: { statsActiveServers: 4, killsTracked: 12346, totalEventsTracked: 67891 } }, "2026-12-14T18:06:00Z");
      assert.equal((await tick()).task_status, "success");
      assert.equal(receipt().length, 2);
      assert.equal(requests.length, 2);
      assert.equal(pagesRequests, 4);
      assert.ok(requests.every(({ input, init }) => input === `https://discord.com/api/v10/channels/${channelId}/messages` && init?.redirect === "manual"));
    } finally {
      globalThis.fetch = actualFetch;
    }
  });

  console.log("Central weekly Discord stats: timing, scope, safe public data, receipt, concurrency, failures passed.");
}

void run().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
