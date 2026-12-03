import assert from "node:assert/strict";
import { handleCentralDiscordStatsRun } from "../functions/api/sync/central-discord-stats/run";
import type { Env } from "../functions/_lib/types";

const env = { DZN_CRON_SECRET: "central-stats-unit-test-secret" } as Env;
const endpoint = "https://example.test/api/sync/central-discord-stats/run";

async function main() {
  let calls = 0;
  const noOp = async (target: Env): Promise<{ status: "no_op"; reason: string }> => {
    calls += 1;
    assert.equal(target, env);
    return { status: "no_op", reason: "central_stats_disabled" };
  };
  assert.equal((await handleCentralDiscordStatsRun({ env, request: new Request(endpoint) }, noOp)).status, 405);
  assert.equal((await handleCentralDiscordStatsRun({ env, request: new Request(endpoint, { method: "POST" }) }, noOp)).status, 401);
  assert.equal(calls, 0, "unauthenticated or non-POST calls must not reach the publisher");
  const authorized = () => ({ env, request: new Request(endpoint, {
    method: "POST",
    headers: { "x-dzn-cron-secret": "central-stats-unit-test-secret", "content-type": "application/json" },
    body: JSON.stringify({ now: "2001-01-01T18:00:00Z", preview: false }),
  }) });
  const result = await handleCentralDiscordStatsRun(authorized(), noOp);
  assert.equal(calls, 1);
  assert.equal(result.status, 200);
  assert.equal((await result.json() as { no_op_reason: string }).no_op_reason, "central_stats_disabled");
  const failure = await handleCentralDiscordStatsRun(authorized(), async () => { throw new Error("raw private upstream error"); });
  assert.equal(failure.status, 503);
  assert.doesNotMatch(await failure.text(), /raw private upstream error/);
  let publishes = 0;
  let refreshes = 0;
  const needsSnapshot = async () => {
    publishes += 1;
    return publishes < 2
      ? { status: "no_op", reason: "central_stats_fresh_public_snapshot_unavailable" } as const
      : { status: "sent", channelId: "test-channel", messageId: "test-message" } as const;
  };
  const rebuild = async () => { refreshes += 1; return true; };
  const midWindow = await handleCentralDiscordStatsRun(
    authorized(), needsSnapshot, rebuild, () => new Date("2026-12-07T18:10:00Z"),
  );
  assert.equal((await midWindow.json() as { task_status: string }).task_status, "no_op");
  assert.equal(publishes, 1);
  assert.equal(refreshes, 0);
  publishes = 0;
  const refreshed = await handleCentralDiscordStatsRun(
    authorized(), needsSnapshot, rebuild, () => new Date("2026-12-07T18:01:00Z"),
  );
  assert.equal((await refreshed.json() as { task_status: string }).task_status, "success");
  assert.equal(publishes, 2);
  assert.equal(refreshes, 1);
  await handleCentralDiscordStatsRun(authorized(), noOp, rebuild, () => new Date("2026-12-07T18:30:00Z"));
  assert.equal(refreshes, 1, "disabled digest does not refresh public data just because the clock is due");
  console.log("Central Discord stats cron-route tests passed.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
