import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import { onRequestPost } from "../functions/api/owner/autopilot-snapshot";
import type { Env, PagesContext } from "../functions/_lib/types";

async function main() {
  // Ephemeral local workerd/D1; no Wrangler configuration or production data.
  const mf = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('local'); } }",
    compatibilityDate: "2026-05-08", d1Databases: ["DB"], d1Persist: false });
  try {
    const db = await mf.getD1Database("DB");
    await db.prepare(readFileSync("migrations/0118_autopilot_status.sql", "utf8").replace(/^--.*$/gm, "")).run();
    for (const file of ["0123_autopilot_owner_authorizations.sql", "0124_autopilot_owner_decision_lookup.sql"]) {
      const sql = readFileSync("migrations/" + file, "utf8").replace(/^--.*$/gm, "");
      for (const statement of sql.split(";").filter(part => part.trim())) await db.prepare(statement).run();
    }
    const costs: Array<{ rowsRead: number; rowsWritten: number }> = [];
    const probeCosts: Array<{ rowsRead: number; rowsWritten: number }> = [];
    let statements = 0;
    const traced = { prepare(sql: string) {
      statements++;
      const statement = db.prepare(sql);
      return { bind(...values: (string | null)[]) {
        const bound = statement.bind(...values);
        return { async run() {
          const result = await bound.run();
          costs.push({ rowsRead: Number(result.meta.rows_read), rowsWritten: Number(result.meta.rows_written) });
          return result;
        }, async all() {
          const result = await bound.all();
          probeCosts.push({ rowsRead: Number(result.meta.rows_read), rowsWritten: Number(result.meta.rows_written) });
          return result;
        } };
      } };
    } };
    const broker = "b".repeat(48), runnerSecret = "r".repeat(48), watchdogSecret = "w".repeat(48);
    const env = { DB: traced, DZN_AUTOPILOT_BROKER_STATUS_SECRET: broker, DZN_AUTOPILOT_RUNNER_STATUS_SECRET: runnerSecret,
      DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET: watchdogSecret } as unknown as Env;
    const post = (body: unknown, secret = broker, ownerSecret?: string) => onRequestPost({ env, params: {}, data: {}, waitUntil() {},
      next: async () => new Response(), request: new Request("https://dzn.test/api/owner/autopilot-snapshot", {
        method: "POST", headers: { authorization: `Bearer ${secret}`, ...(ownerSecret ? { "x-dzn-owner-consumer": ownerSecret } : {}) }, body: JSON.stringify(body),
      }) } as PagesContext);
    const now = Date.now();
    const first = { runner: { state: "ready", observedAt: new Date(now - 20_000).toISOString() },
      watchdog: { state: "blocked", observedAt: new Date(now - 40_000).toISOString() } };
    env.DZN_AUTOPILOT_BROKER_STATUS_SECRET = undefined;
    assert.equal((await post(first)).status, 401, "The endpoint is disabled until its dedicated credential exists.");
    env.DZN_AUTOPILOT_BROKER_STATUS_SECRET = broker;
    assert.equal((await post(first, runnerSecret)).status, 401);
    assert.equal((await post({ ...first, extra: true })).status, 400);
    assert.equal((await post({ ...first, padding: "x".repeat(600) })).status, 400);
    assert.equal((await post({ runner: null, watchdog: null })).status, 400);
    assert.equal((await post({ ...first, runner: { ...first.runner, observedAt: new Date(now + 60_000).toISOString() } })).status, 400);
    assert.equal((await post({ ...first, runner: { ...first.runner, observedAt: new Date(now - 25 * 60 * 60_000).toISOString() } })).status, 400);
    env.DZN_AUTOPILOT_BROKER_STATUS_SECRET = runnerSecret;
    assert.equal((await post(first, runnerSecret)).status, 401, "Broker and component credentials must be distinct.");
    env.DZN_AUTOPILOT_BROKER_STATUS_SECRET = broker;
    env.DZN_AUTOPILOT_OWNER_AUTH_CONSUMER_SECRET = broker;
    assert.equal((await post(first)).status, 401, "Broker credentials must not be reused for owner authorization.");
    env.DZN_AUTOPILOT_OWNER_AUTH_CONSUMER_SECRET = undefined;
    assert.equal(statements, 0, "Rejected input must not query D1.");

    assert.equal((await post(first)).status, 200);
    assert.equal(statements, 1, "A combined update executes one statement.");
    assert.equal((await post(first)).status, 200);
    assert.equal(statements, 2);
    const updated = { runner: { state: "active", observedAt: new Date(now - 10_000).toISOString() }, watchdog: null };
    assert.equal((await post(updated)).status, 200);
    assert.equal((await post(first)).status, 200, "A delayed retry is accepted but cannot roll back state.");
    const conflictingRetry = { runner: { ...updated.runner, state: "blocked" }, watchdog: null };
    assert.equal((await post(conflictingRetry)).status, 200, "A same-time replay cannot change a recorded state.");
    const rows = await db.prepare("SELECT component, state, received_at FROM autopilot_status_reports ORDER BY component").all();
    assert.deepEqual(rows.results, [
      { component: "runner", state: "active", received_at: updated.runner.observedAt },
      { component: "watchdog", state: "blocked", received_at: first.watchdog.observedAt },
    ]);
    const full = { runner: { state: "ready", observedAt: new Date(now - 5_000).toISOString() },
      watchdog: { state: "ready", observedAt: new Date(now - 5_000).toISOString() } };
    assert.equal((await post(full)).status, 200);
    assert.equal(costs.length, 6);
    assert.ok(costs.every((cost) => Number.isFinite(cost.rowsRead) && Number.isFinite(cost.rowsWritten)));
    assert.equal(costs[1].rowsWritten, 0, "An identical retry must not rewrite status rows.");
    assert.equal(costs[3].rowsWritten, 0, "An older snapshot must not rewrite status rows.");
    assert.equal(costs[4].rowsWritten, 0, "A same-time snapshot must not rewrite status rows.");
    console.log(`Local workerd/D1 snapshot statement measurements: ${JSON.stringify(costs)}; not production usage.`);
    const ownerSecret = "o".repeat(48), baseSha = "a".repeat(40), headSha = "c".repeat(40);
    const probe = { ...full, candidate: { baseSha, headSha } };
    env.DZN_AUTOPILOT_OWNER_AUTH_ENABLED = "true";
    env.DZN_AUTOPILOT_OWNER_AUTH_CONSUMER_SECRET = ownerSecret;
    const beforeProbe = statements;
    assert.equal((await post(probe)).status, 401, "Status credentials alone cannot probe owner decisions.");
    assert.equal((await post(probe, broker, broker)).status, 401);
    assert.equal(statements, beforeProbe, "An unauthenticated probe cannot write status or query decisions.");
    assert.deepEqual(await (await post(probe, broker, ownerSecret)).json(), { ok: true, ownerDecisionAvailable: false });
    const insertDecision = (id: string, pr: number) => db.prepare(
      "INSERT INTO autopilot_owner_authorizations (id,owner_discord_id,pull_request_number,state,base_sha,head_sha,created_at,expires_at) VALUES (?, 'fixture', ?, 'authorized', ?, ?, ?, ?)"
    ).bind(id, pr, baseSha, headSha, new Date(now).toISOString(), new Date(now + 60_000).toISOString()).run();
    await insertDecision("first", 101);
    assert.deepEqual(await (await post(probe, broker, ownerSecret)).json(), { ok: true, ownerDecisionAvailable: true });
    await assert.rejects(insertDecision("duplicate", 101), /UNIQUE/i);
    // Separate PRs can share a commit pair. The pair-only probe must refuse ambiguity.
    await insertDecision("second", 102);
    assert.equal((await post(probe, broker, ownerSecret)).status, 503, "Ambiguous decisions fail closed.");
    env.DZN_AUTOPILOT_OWNER_AUTH_ENABLED = "false";
    assert.equal((await post(probe, broker, ownerSecret)).status, 401);
    assert.equal(probeCosts.length, 3);
    assert.ok(probeCosts.every((cost) => Number.isFinite(cost.rowsRead) && cost.rowsWritten === 0));
    console.log(`Local workerd/D1 decision-probe measurements: ${JSON.stringify(probeCosts)}; not production usage.`);
  } finally { await mf.dispose(); }
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
