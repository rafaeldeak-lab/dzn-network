import assert from "node:assert/strict";

import {
  handleDiscordPostRun,
  isDiscordPostCronAuthorized,
  onRequestGet,
  onRequestOptions,
} from "../functions/api/sync/discord-posts/run";
import {
  createPostingDeliveryIdentityForTest,
  discordPostingContentForTest,
  discordPostingPayloadForTest,
  createTestPostDeliveryIdentityForTest,
  fetchDiscordRequestForTest,
  sendDiscordBotMessageForTest,
} from "../functions/_lib/discord-posting";
import type { Env, PagesContext } from "../functions/_lib/types";

const env = {
  DB: {} as D1Database,
  DZN_CRON_SECRET: "unit-test-secret",
} as Env;

async function run() {
  assert.equal(isDiscordPostCronAuthorized(new Request("https://dzn.test", {
    headers: { "x-dzn-cron-secret": "unit-test-secret" },
  }), env), true);
  assert.equal(isDiscordPostCronAuthorized(new Request("https://dzn.test", {
    headers: { "x-dzn-cron-secret": "wrong" },
  }), env), false);

  let dispatchCalled = false;
  const asyncResponse = await handleDiscordPostRun(makeContext(new Request("https://dzn.test/api/sync/discord-posts/run", {
    method: "POST",
    headers: {
      "x-dzn-cron-secret": "unit-test-secret",
      "content-type": "application/json",
    },
    body: JSON.stringify({ source: "cloudflare-scheduled", max_jobs: 2, deadline_ms: 2500, async: true }),
  }), env), {
    dispatch: async (_env, options = {}) => {
      dispatchCalled = true;
      assert.equal(options.maxJobs, 2);
      assert.equal(options.deadlineMs, 2500);
      assert.equal(options.ensureSchema, false);
      return {
        ok: true,
        processed: 1,
        edited: 0,
        sent: 1,
        posted: 1,
        skipped: 0,
        failed: 0,
        budgetExhausted: false,
        results: [],
      };
    },
  });

  assert.equal(asyncResponse.status, 200);
  const acceptedJson = await asyncResponse.json() as {
    ok: boolean;
    task_status: string;
    max_jobs: number;
    deadline_ms: number;
  };
  assert.deepEqual(acceptedJson, {
    ok: true,
    task_status: "success",
    no_op_reason: null,
    processed: 1,
    edited: 0,
    sent: 1,
    posted: 1,
    skipped: 0,
    failed: 0,
    budgetExhausted: false,
    results: [],
    source: "cloudflare",
    cron: null,
    mode: "single_bounded",
  });
  assert.equal(dispatchCalled, true);

  // Only the current authenticated scheduled tick can start server news.
  const clock = new Date("2027-01-01T12:15:00.000Z");
  let newsCalls = 0, activityCalls = 0, healthCalls = 0, allowHealth = true;
  const tasks: Promise<unknown>[] = [];
  const scheduled = (timestamp: number) => makeContext(new Request("https://dzn.test/api/sync/discord-posts/run", {
    method: "POST", headers: { "x-dzn-cron-secret": "unit-test-secret", "content-type": "application/json" },
    body: JSON.stringify({ source: "cloudflare-scheduled", cron: "* * * * *", scheduled_time: timestamp }),
  }), { ...env, DZN_SERVER_NEWS_ENABLED: "true", DZN_SERVER_ACTIVITY_FROM: "2027-01-01T00:00:00.000Z", DZN_DISCORD_HEALTH_ALERTS_ENABLED: "true" } as Env, promise => { tasks.push(promise); });
  const testHandlers = {
    now: () => clock,
    dispatch: async () => ({ ok: true, processed: 0, edited: 0, sent: 0, posted: 0, skipped: 0, failed: 0, budgetExhausted: false, results: [] }),
    announce: async () => ({ status: "no_op", reason: "no_ready_event" } as const),
    publishServerNews: async () => { newsCalls++; return { status: "no_op", reason: "no_new_listing" } as const; },
    publishServerActivity: async () => { activityCalls++; return { status: "no_op", reason: "no_new_activity" } as const; },
    claimHealthAlertTick: async () => allowHealth,
    publishHealthAlert: async () => { healthCalls++; return { status: "no_op", reason: "no_confirmed_transition" } as const; },
  };
  await handleDiscordPostRun(scheduled(clock.getTime()), testHandlers);
  await Promise.all(tasks);
  assert.equal(newsCalls, 1);
  assert.equal(activityCalls, 1);
  assert.equal(healthCalls, 1);
  allowHealth = false;
  await handleDiscordPostRun(scheduled(clock.getTime()), testHandlers);
  await Promise.all(tasks);
  assert.equal(healthCalls, 1, "a denied budget claim must prevent the health scan");
  await handleDiscordPostRun(scheduled(clock.getTime() - 180_000), testHandlers);
  await Promise.all(tasks);
  assert.equal(newsCalls, 2, "stale ticks must not publish news");
  assert.equal(activityCalls, 2, "stale ticks must not publish activity");
  assert.equal(healthCalls, 1, "stale ticks must not publish health alerts");

  const syncResponse = await handleDiscordPostRun(makeContext(new Request("https://dzn.test/api/sync/discord-posts/run", {
    method: "POST",
    headers: {
      "x-dzn-cron-secret": "unit-test-secret",
      "content-type": "application/json",
    },
    body: JSON.stringify({ source: "github-backup", max_jobs: 1, deadline_ms: 1000 }),
  }), env), {
    dispatch: async (_env, options = {}) => ({
      ok: true,
      processed: Number(options.maxJobs ?? 0),
      edited: 0,
      sent: 0,
      posted: 0,
      skipped: 1,
      failed: 0,
      budgetExhausted: false,
      results: [],
    }),
  });
  assert.equal(syncResponse.status, 200);
  const syncJson = await syncResponse.json() as { ok: boolean; task_status: string; processed: number; source: string };
  assert.equal(syncJson.ok, true);
  assert.equal(syncJson.task_status, "success");
  assert.equal(syncJson.processed, 1);
  assert.equal(syncJson.source, "github-backup");

  const unauthorizedResponse = await handleDiscordPostRun(makeContext(new Request("https://dzn.test/api/sync/discord-posts/run", {
    method: "POST",
    headers: { "x-dzn-cron-secret": "wrong" },
    body: "{}",
  }), env), {
    dispatch: async () => {
      throw new Error("should not run without cron secret");
    },
  });
  assert.equal(unauthorizedResponse.status, 401);

  const getResponse = await onRequestGet(makeContext(new Request("https://dzn.test/api/sync/discord-posts/run", {
    method: "GET",
  }), env));
  assert.equal(getResponse.status, 405);
  assert.equal(getResponse.headers.get("allow"), "POST");

  const optionsResponse = await onRequestOptions(makeContext(new Request("https://dzn.test/api/sync/discord-posts/run", {
    method: "OPTIONS",
  }), env));
  assert.equal(optionsResponse.status, 204);
  assert.equal(optionsResponse.headers.get("allow"), "POST, OPTIONS");

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted", "AbortError")), { once: true });
    });
    await assert.rejects(
      () => fetchDiscordRequestForTest("https://discord.test/messages", {}, 20),
      /discord_request_timeout/,
    );

    globalThis.fetch = async (_input, init) => {
      const stream = new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("The operation was aborted", "AbortError")), { once: true });
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
    };
    await assert.rejects(
      () => fetchDiscordRequestForTest("https://discord.test/stalled-body", {}, 20),
      /discord_request_timeout/,
    );

    const acceptedNonces: string[] = [];
    globalThis.fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { nonce?: string; enforce_nonce?: boolean };
      assert.equal(body.enforce_nonce, true);
      assert.equal(typeof body.nonce, "string");
      acceptedNonces.push(body.nonce ?? "");
      if (acceptedNonces.length === 1) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted", "AbortError")), { once: true });
        });
      }
      return new Response(JSON.stringify({ id: "same-discord-message" }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const retryNonce = "same-delivery-nonce";
    const testPayload = {
      username: "DZN",
      embeds: [{
        title: "Status",
        description: "Test status",
        color: 0x22d3ee,
        footer: { text: "DZN test" },
        timestamp: "2026-09-28T00:00:00.000Z",
      }],
    };
    await assert.rejects(
      () => sendDiscordBotMessageForTest(testPayload, retryNonce, 20),
      /discord_request_timeout/,
    );
    const reconciled = await sendDiscordBotMessageForTest(testPayload, retryNonce, 20);
    assert.equal(reconciled.messageId, "same-discord-message");
    assert.deepEqual(acceptedNonces, [retryNonce, retryNonce]);

    const stableDestination = {
      guild_id: "guild-1",
      post_type: "priority_status_embed" as const,
      discord_channel_id: "channel-1",
      discord_webhook_url: null,
      enabled: 1,
    };
    const stableServerState = {
      public_server_name: "NukeTown",
      current_player_count: 4,
      max_player_count: 10,
      server_online: 1,
      server_status: "online",
      last_status_update_at: "2026-09-28T10:00:00.000Z",
      last_adm_update_at: "2026-09-28T10:00:00.000Z",
      network_rank: 1,
    };
    for (const [postType, plan] of [["basic_status_embed", "starter"], ["priority_status_embed", "pro"], ["weekly_recap", "pro"]] as const) {
      const first = await discordPostingContentForTest(postType, stableServerState, plan);
      assert.match(first ?? "", /^[0-9a-f]{64}$/);
      assert.equal(first, await discordPostingContentForTest(postType, {
        ...stableServerState,
        last_status_update_at: "2026-09-28T11:00:00.000Z",
        last_adm_update_at: "2026-09-28T11:00:00.000Z",
      }, plan), "Fresher poll timestamps are not a content change.");
      assert.notEqual(first, await discordPostingContentForTest(postType, {
        ...stableServerState, current_player_count: 7,
      }, plan), "A new player count is a content change.");
    }
    assert.equal(discordPostingContentForTest("basic_status_embed", null, "starter"), null);
    assert.equal(discordPostingContentForTest("admin_logs_embed", stableServerState, "pro"), null);
    const oldStatus = discordPostingPayloadForTest("basic_status_embed", {
      ...stableServerState, last_status_update_at: "2020-01-01T00:00:00.000Z",
    }, "starter").embeds[0].description;
    assert.match(oldStatus, /Last checked: <t:1577836800:R>/);
    assert.doesNotMatch(oldStatus, /Data freshness: Fresh/);
    for (const invalid of ["not-a-date", "2999-01-01T00:00:00.000Z"]) {
      const result = discordPostingPayloadForTest("basic_status_embed", {
        ...stableServerState, last_status_update_at: invalid,
      }, "starter").embeds[0].description;
      assert.match(result, /Last checked: unavailable/);
      assert.match(result, /Last reported status: unknown/);
      assert.match(result, /Last reported players: unknown/);
    }
    const missingAdm = discordPostingPayloadForTest("admin_logs_embed", {
      ...stableServerState, last_adm_update_at: null,
    }, "pro").embeds[0].description;
    assert.match(missingAdm, /Last checked: unavailable/);
    assert.doesNotMatch(missingAdm, /No new admin log events/);
    const firstIdentity = await createPostingDeliveryIdentityForTest(stableDestination, stableServerState, "pro");
    const retryIdentity = await createPostingDeliveryIdentityForTest(stableDestination, { ...stableServerState }, "pro");
    assert.equal(firstIdentity, retryIdentity, "A retry must keep the same nonce identity when only render time changes.");
    assert.equal(firstIdentity.length, 64);

    const firstTestIdentity = await createTestPostDeliveryIdentityForTest(stableDestination);
    const retriedTestIdentity = await createTestPostDeliveryIdentityForTest({ ...stableDestination });
    assert.equal(firstTestIdentity, retriedTestIdentity, "Owner test-post retries must reuse one delivery identity.");
    assert.equal(firstTestIdentity.length, 64);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function makeContext(request: Request, testEnv: Env, waitUntil: PagesContext["waitUntil"] = () => undefined): PagesContext {
  return {
    request,
    env: testEnv,
    params: {},
    waitUntil,
    next: async () => new Response(null, { status: 404 }),
    data: {},
  };
}

run().then(() => {
  console.log("Discord posts cron tests passed.");
});
