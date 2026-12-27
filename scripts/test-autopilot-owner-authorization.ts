import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { onRequest as ownerRequest } from "../functions/api/owner/autopilot-authorizations";
import { onRequest as consumeRequest } from "../functions/api/autodev/owner-authorization-consume";
import { onRequest as pendingRequest } from "../functions/api/autodev/owner-authorization-pending";
import { hmacSha256 } from "../functions/_lib/crypto";
import { consumeOwnerAuthorization } from "./autodev/host-owner-authorization";
import { openAuthorityRecordStore } from "./autodev/authority-record-store";
import type { StandingAuthority, AuthorityTask } from "./autodev/standing-authority";
import type { Env, PagesContext } from "../functions/_lib/types";

async function main() {
  const { DatabaseSync } = createRequire(`${process.cwd()}/package.json`)("node:sqlite") as {
    DatabaseSync: new (path: string) => { exec(sql: string): void; close(): void; prepare(sql: string): {
      run(...args: (string | number | null)[]): unknown; get(...args: (string | number | null)[]): unknown;
      all(...args: (string | number | null)[]): unknown[];
    } };
  };
  const sqlite = new DatabaseSync(":memory:");
  const migrations = readdirSync("migrations").filter(name => name.endsWith(".sql")).sort();
  const ownerMigrations = ["0123_autopilot_owner_authorizations.sql", "0124_autopilot_owner_decision_lookup.sql"];
  for (const migration of ownerMigrations) {
    const prefix = migration.slice(0, 5);
    assert.deepEqual(migrations.filter(name => name.startsWith(prefix)), [migration], "Autopilot needs an unused migration number");
    assert.ok(migration > "0122_comms_invitations.sql");
    sqlite.exec(readFileSync("migrations/" + migration, "utf8"));
  }
  const lookupPlan = sqlite.prepare(`EXPLAIN QUERY PLAN SELECT id, owner_discord_id, pull_request_number, base_sha, head_sha, created_at, expires_at
    FROM autopilot_owner_authorizations WHERE state = 'authorized' AND base_sha = ? AND head_sha = ? AND expires_at > ? LIMIT 2`)
    .all("a".repeat(40), "b".repeat(40), new Date().toISOString());
  assert.match(JSON.stringify(lookupPlan), /autopilot_owner_pending_candidate/, "Decision discovery must use the candidate index locally.");
  sqlite.exec("CREATE TABLE users (id TEXT, discord_id TEXT, username TEXT, avatar TEXT); CREATE TABLE sessions (user_id TEXT, session_token_hash TEXT, expires_at TEXT);");
  sqlite.prepare("INSERT INTO users VALUES (?, ?, ?, ?)").run("owner", "111", "owner", null);
  sqlite.prepare("INSERT INTO users VALUES (?, ?, ?, ?)").run("other", "222", "other", null);
  sqlite.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("owner", await hmacSha256("owner-session", "session-secret"), "2999-01-01 00:00:00");
  sqlite.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("other", await hmacSha256("other-session", "session-secret"), "2999-01-01 00:00:00");
  const db = { prepare(query: string) {
    const statement = sqlite.prepare(query);
    let args: (string | number | null)[] = [];
    const bound = {
      bind(...values: (string | number | null)[]) { args = values; return bound; },
      async first() { return statement.get(...args) ?? null; },
      async all() { return { success: true, results: statement.all(...args), meta: {} }; },
      async run() { statement.run(...args); return { success: true, meta: {} }; },
    };
    return bound;
  } };
  const secret = "z".repeat(48), baseSha = "a".repeat(40), headSha = "b".repeat(40);
  const target = { pullRequestNumber: 613, baseSha, headSha };
  const env = { DB: db, SESSION_SECRET: "session-secret", DZN_PLATFORM_OWNER_DISCORD_IDS: "111",
    DZN_AUTOPILOT_OWNER_AUTH_ENABLED: "true", DZN_AUTOPILOT_OWNER_AUTH_CONSUMER_SECRET: secret } as unknown as Env;
  const context = (request: Request): PagesContext => ({ request, env, params: {}, data: {}, waitUntil() {}, next: async () => new Response() });
  const owner = (method: string, body?: unknown, cookie = "dzn_session=owner-session", origin = "https://dayz-network.com") => ownerRequest(context(new Request("https://dayz-network.com/api/owner/autopilot-authorizations", {
    method, headers: { cookie, origin, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })));
  const consume = (body: unknown, token = secret) => consumeRequest(context(new Request("https://dayz-network.com/api/autodev/owner-authorization-consume", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
  })));
  const pending = (body: unknown, token = secret) => pendingRequest(context(new Request("https://dayz-network.com/api/autodev/owner-authorization-pending", {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
  })));
  let head = headSha, checkedHead = headSha, branchHead = baseSha, conclusion = "success", calls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === "https://dayz-network.com" && url.pathname === "/api/autodev/owner-authorization-consume") {
      return consumeRequest(context(new Request(url, init)));
    }
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(init?.redirect, "error");
    calls++;
    if (url.pathname.endsWith("/pulls/613")) return Response.json({ number: 613, state: "open", draft: false, merged: false,
      base: { ref: "main", sha: baseSha, repo: { full_name: "rafaeldeak-lab/dzn-network" } },
      head: { sha: head, repo: { full_name: "rafaeldeak-lab/dzn-network" } } });
    if (url.pathname.endsWith(`/commits/${headSha}/check-runs`)) return Response.json({ check_runs: [
      { name: "Local performance foundation checks", app: { id: 15368 }, head_sha: checkedHead, status: "completed", conclusion },
    ] });
    if (url.pathname.endsWith("/git/ref/heads/main")) return Response.json({ ref: "refs/heads/main", object: { type: "commit", sha: branchHead } });
    throw new Error("Unexpected provider request");
  };
  try {
    assert.equal((await owner("POST", { ...target, confirm: true }, "")).status, 401);
    assert.equal((await owner("POST", { ...target, confirm: true }, "dzn_session=other-session")).status, 403);
    assert.equal((await owner("POST", { ...target, confirm: true }, "dzn_session=owner-session", "https://elsewhere.test")).status, 403);
    assert.equal((await owner("POST", { ...target, confirm: false })).status, 400);
    assert.equal((await owner("POST", { ...target, confirm: true, extra: "unexpected" })).status, 400);
    assert.equal(calls, 0, "Rejected requests must not contact GitHub.");
    head = "c".repeat(40);
    assert.equal((await owner("POST", { ...target, confirm: true })).status, 409);
    head = headSha; conclusion = "failure";
    assert.equal((await owner("POST", { ...target, confirm: true })).status, 409);
    conclusion = "success";
    checkedHead = "c".repeat(40);
    assert.equal((await owner("POST", { ...target, confirm: true })).status, 409, "A check from a different head is rejected.");
    checkedHead = headSha; branchHead = "c".repeat(40);
    assert.equal((await owner("POST", { ...target, confirm: true })).status, 409, "A moved main branch is rejected.");
    branchHead = baseSha;
    const approved = await owner("POST", { ...target, confirm: true });
    assert.equal(approved.status, 200);
    const record = await approved.json() as { authorization: { id: string }; published: boolean };
    assert.equal(record.published, false);
    assert.equal((await pending({ baseSha, headSha }, "x".repeat(48))).status, 401);
    assert.equal((await pending({ baseSha, headSha, extra: true })).status, 400);
    assert.equal((await pending({ baseSha, headSha: "c".repeat(40) })).status, 200);
    const foundResponse = await pending({ baseSha, headSha });
    const found = await foundResponse.json() as { decision: { id: string; ownerDiscordId: string; pullRequestNumber: number } };
    assert.equal(foundResponse.headers.get("cache-control"), "private, no-store");
    assert.deepEqual({ id: found.decision.id, ownerDiscordId: found.decision.ownerDiscordId, pullRequestNumber: found.decision.pullRequestNumber },
      { id: record.authorization.id, ownerDiscordId: "111", pullRequestNumber: 613 });
    const decisionRow = sqlite.prepare("SELECT * FROM autopilot_owner_authorizations WHERE id = ?").get(record.authorization.id) as Record<string, unknown>;
    sqlite.prepare(`INSERT INTO autopilot_owner_authorizations (id, owner_discord_id, pull_request_number, base_sha, head_sha, state, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, 'authorized', ?, ?)`)
      .run("12345678-1234-4123-8123-123456789abc", "111", 614, baseSha, headSha, String(decisionRow.created_at), String(decisionRow.expires_at));
    assert.equal((await pending({ baseSha, headSha })).status, 503, "Ambiguous decisions must not be delivered.");
    sqlite.prepare("DELETE FROM autopilot_owner_authorizations WHERE id = ?").run("12345678-1234-4123-8123-123456789abc");
    assert.equal((await owner("POST", { ...target, confirm: true })).status, 409, "Duplicate active authorizations are denied.");
    assert.equal((await consume({ id: record.authorization.id, ...target }, "x".repeat(48))).status, 401);
    assert.equal((await consume({ id: record.authorization.id, ...target, headSha: "c".repeat(40) })).status, 409);
    const used = await consume({ id: record.authorization.id, ...target });
    assert.equal(used.status, 200);
    assert.equal(((await (await pending({ baseSha, headSha })).json()) as { decision: unknown }).decision, null,
      "A consumed decision must no longer be delivered.");
    const receipt = await used.json() as { receipt: { headSha: string; baseSha: string }; published: boolean };
    assert.equal(receipt.receipt.headSha, headSha);
    assert.equal(receipt.receipt.baseSha, baseSha);
    assert.equal(receipt.published, false);
    assert.equal((await consume({ id: record.authorization.id, ...target })).status, 409, "A receipt can only be consumed once.");
    const race = await (await owner("POST", { ...target, confirm: true })).json() as { authorization: { id: string } };
    const simultaneous = await Promise.all([consume({ id: race.authorization.id, ...target }), consume({ id: race.authorization.id, ...target })]);
    assert.deepEqual(simultaneous.map((response) => response.status).sort(), [200, 409], "Concurrent consumption must grant exactly one receipt.");
    const second = await (await owner("POST", { ...target, confirm: true })).json() as { authorization: { id: string } };
    assert.equal((await owner("DELETE", { id: second.authorization.id })).status, 200);
    assert.equal((await consume({ id: second.authorization.id, ...target })).status, 409, "Revoked authorizations are denied.");
    const third = await (await owner("POST", { ...target, confirm: true })).json() as { authorization: { id: string } };
    sqlite.prepare("UPDATE autopilot_owner_authorizations SET expires_at = ? WHERE id = ?").run("2000-01-01T00:00:00.000Z", third.authorization.id);
    assert.equal((await consume({ id: third.authorization.id, ...target })).status, 409, "Expired authorizations are denied.");
    const fourth = await (await owner("POST", { ...target, confirm: true })).json() as { authorization: { id: string } };
    env.DZN_PLATFORM_OWNER_DISCORD_IDS = "222";
    assert.equal((await consume({ id: fourth.authorization.id, ...target })).status, 409, "A removed owner cannot authorize later consumption.");
    env.DZN_PLATFORM_OWNER_DISCORD_IDS = "111";
    env.DZN_AUTOPILOT_RUNNER_STATUS_SECRET = secret;
    assert.equal((await consume({ id: fourth.authorization.id, ...target })).status, 401, "Consumer credentials must be distinct from status credentials.");
    env.DZN_AUTOPILOT_RUNNER_STATUS_SECRET = undefined;
    env.DZN_AUTOPILOT_BROKER_STATUS_SECRET = secret;
    assert.equal((await consume({ id: fourth.authorization.id, ...target })).status, 401, "Consumer credentials must be distinct from the broker credential.");
    env.DZN_AUTOPILOT_BROKER_STATUS_SECRET = undefined;
    const hostInput = { id: fourth.authorization.id, ownerDiscordId: "111", ...target, consumerSecret: secret };
    assert.equal((await consumeOwnerAuthorization({ ...hostInput, consumerSecret: "short" })).kind, "denied");
    const hostReceipt = await consumeOwnerAuthorization(hostInput);
    assert.equal(hostReceipt.kind, "denied", "An unprotected host must not send an authorization request.");
    assert.equal((await consumeOwnerAuthorization(hostInput, { reserveFixedRequest: () => true }, `owner:${"a".repeat(64)}`)).kind,
      "denied", "A caller-supplied reservation callback must not authorize a request.");
    assert.equal((await consume({ id: fourth.authorization.id, ...target })).status, 200, "Server consumption remains independently testable.");
    const root = realpathSync(tmpdir()), directory = realpathSync(mkdtempSync(join(root, "dzn-owner-journal-")));
    try {
      const path = join(directory, "host.sqlite"), now = new Date().toISOString();
      const authority: StandingAuthority = { id: "owner-journal", approvedGoal: "test", state: "active",
        repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git", targetBranch: "main", allowedSystems: ["ui"], excludedSystems: [],
        allowedActions: ["validate"], policyVersion: "test", maxConcurrentTasks: 1, maxAttemptsPerTask: 1, maxRuntimeMinutes: 1,
        maxChangedFiles: 1, subscriptionOnly: true, maxExtraMonthlySpendUsd: 0, publishMode: "owner-exact-head", approvedTasks: [],
        acceptanceCriteria: [], approvedAt: now };
      const task = (id: string): AuthorityTask => ({ id, authorityId: authority.id, title: id, system: "ui", requestedActions: ["validate"],
        state: "ready-to-release", attempts: 0, createdAt: now, updatedAt: now, implementerId: "host",
        candidate: { baseSha, headSha, repositoryRemote: authority.repositoryRemote, changedFiles: [], diffSha256: "f".repeat(64) } });
      let store = openAuthorityRecordStore(path);
      store.initialiseAuthority(authority); store.initialiseTask(task("one")); store.initialiseTask(task("two"));
      const fifth = await (await owner("POST", { ...target, confirm: true })).json() as { authorization: { id: string } };
      const decision = { id: fifth.authorization.id, ownerDiscordId: "111", ...target, consumerSecret: secret };
      assert.equal(await store.consumeOwnerDecision(authority.id, "one", decision), "denied");
      assert.equal(await store.consumeOwnerDecision(authority.id, "one", decision), "denied");
      assert.equal(store.listOwnerDecisionAttempts(authority.id, "one").length, 0);
      const merge = store.records.tryRecordMergedPullRequest(authority.id, "one", () => ({ ok: true, code: "allowed", message: "test" }));
      assert.ok("ok" in merge && !merge.ok);
      assert.equal((await consume({ id: fifth.authorization.id, ...target })).status, 200);
      const sixth = await (await owner("POST", { ...target, confirm: true })).json() as { authorization: { id: string } };
      const delegate = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        if (String(input).startsWith("https://dayz-network.com/api/autodev/owner-authorization-consume")) throw new Error("connection lost");
        return delegate(input, init);
      };
      const uncertain = { ...decision, id: sixth.authorization.id };
      assert.equal(await store.consumeOwnerDecision(authority.id, "two", uncertain), "denied");
      globalThis.fetch = delegate;
      store.close(); store = openAuthorityRecordStore(path);
      assert.equal(store.listOwnerDecisionAttempts(authority.id, "two").length, 0);
      assert.equal(await store.consumeOwnerDecision(authority.id, "two", uncertain), "denied", "An unprotected store must remain blocked after restart.");
      store.close();
    } finally {
      if (realpathSync(directory) === directory && dirname(directory) === root && basename(directory).startsWith("dzn-owner-journal-")) {
        rmSync(directory, { recursive: true, force: true });
      }
    }
    env.DZN_AUTOPILOT_OWNER_AUTH_ENABLED = undefined;
    assert.equal((await owner("POST", { ...target, confirm: true })).status, 503, "Authorization is disabled by default.");
    assert.equal((await consume({ id: third.authorization.id, ...target })).status, 503, "Consumption is disabled by default.");
    assert.equal((await pending({ baseSha, headSha })).status, 503, "Decision delivery is disabled by default.");
    console.log("Owner authorization: exact candidate, owner access, CI, revocation and one-time consumption passed.");
  } finally { globalThis.fetch = originalFetch; sqlite.close(); }
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
