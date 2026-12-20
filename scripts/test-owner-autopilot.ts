import assert from "node:assert/strict";
import { onRequestGet, onRequestHead, onRequestPost } from "../functions/owner/autopilot";
import { isAutopilotOwnerPath, onRequest as middleware } from "../functions/_middleware";
import type { Env, PagesContext, SessionUser } from "../functions/_lib/types";
import { auditRunLabel, isAuditRunStale, parseAutopilotAuditRun } from "../lib/autopilot-audit";

const run = (status: unknown, conclusion: unknown = null) => ({ workflow_runs: [{ id: 123, status, conclusion, updated_at: "2026-12-20T12:00:00Z", html_url: "https://untrusted.example/" }] });
assert.equal(auditRunLabel(parseAutopilotAuditRun(run("in_progress"))!), "Running");
assert.equal(auditRunLabel(parseAutopilotAuditRun(run("queued"))!), "Queued");
assert.equal(auditRunLabel(parseAutopilotAuditRun(run("completed", "success"))!), "Passed");
assert.equal(auditRunLabel(parseAutopilotAuditRun(run("completed", "timed_out"))!), "Needs attention");
assert.equal(auditRunLabel(parseAutopilotAuditRun(run("completed", "cancelled"))!), "Cancelled");
assert.equal(auditRunLabel(parseAutopilotAuditRun(run("completed", null))!), "Result unavailable");
assert.equal(parseAutopilotAuditRun({ workflow_runs: [] }), null);
assert.equal(parseAutopilotAuditRun({ workflow_runs: [{ id: "123", status: "completed", updated_at: "2026-12-20T12:00:00Z" }] }), null);
assert.equal(parseAutopilotAuditRun({ workflow_runs: [{ id: 123, status: "invented", updated_at: "2026-12-20T12:00:00Z" }] }), null);
assert.equal(parseAutopilotAuditRun({ workflow_runs: [{ id: 123, status: "completed", updated_at: "invalid" }] }), null);
assert.deepEqual(Object.keys(parseAutopilotAuditRun(run("completed", "success"))!).sort(), ["conclusion", "id", "status", "updatedAt"]);
const audit = parseAutopilotAuditRun(run("completed", "success"))!;
assert.equal(isAuditRunStale(audit, Date.parse("2026-12-20T13:00:00Z")), false);
assert.equal(isAuditRunStale(audit, Date.parse("2026-12-21T01:00:01Z")), true);
assert.equal(isAuditRunStale(audit, Date.parse("2026-12-20T11:54:59Z")), true);

async function checkPage(user: SessionUser | null, method: "GET" | "HEAD", path = "/owner/autopilot", useMiddleware = false) {
  let nextCalled = false;
  const env = {
    SESSION_SECRET: "fixture-secret",
    DZN_PLATFORM_OWNER_DISCORD_IDS: "111111111111111111",
    DB: { prepare: () => ({ bind: () => ({ first: async () => user }) }) },
  } as unknown as Env;
  const context: PagesContext = {
    request: new Request(`https://dzn.test${path}`, { method, headers: user ? { cookie: "dzn_session=fixture" } : {} }),
    env, params: {}, data: {}, waitUntil() {},
    next: async () => { nextCalled = true; return new Response("owner page", { headers: { "cache-control": "public, max-age=300" } }); },
  };
  const response = await (useMiddleware ? middleware : method === "GET" ? onRequestGet : onRequestHead)(context);
  return { response, nextCalled };
}

async function main() {
  const owner: SessionUser = { id: "owner", discord_id: "111111111111111111", username: "Owner", avatar: null };
  const other: SessionUser = { id: "other", discord_id: "222222222222222222", username: "Other", avatar: null };
  for (const method of ["GET", "HEAD"] as const) {
    const anonymous = await checkPage(null, method);
    assert.equal(anonymous.response.status, 302);
    assert.equal(anonymous.response.headers.get("location"), "/login?returnTo=%2Fowner%2Fautopilot");
    assert.equal(anonymous.nextCalled, false);
    const forbidden = await checkPage(other, method);
    assert.equal(forbidden.response.status, 403);
    assert.equal(forbidden.nextCalled, false);
    const allowed = await checkPage(owner, method);
    assert.equal(allowed.response.status, 200);
    assert.equal(allowed.response.headers.get("cache-control"), "private, no-store");
    assert.equal(allowed.nextCalled, true);
    for (const path of ["/owner/autopilot", "/owner/autopilot/", "/owner/autopilot.html", "/owner/autopilot.txt", "/owner/autopilot/__next._full.txt", "/owner/autopilot%2ehtml", "/owner%2Fautopilot%252etxt"]) {
      assert.equal(isAutopilotOwnerPath(path), true);
      const aliasAnonymous = await checkPage(null, method, path, true);
      assert.equal(aliasAnonymous.response.status, 302, `Anonymous ${path} must redirect.`);
      assert.equal(aliasAnonymous.nextCalled, false);
      const aliasForbidden = await checkPage(other, method, path, true);
      assert.equal(aliasForbidden.response.status, 403, `Non-owners must not view ${path}.`);
      assert.equal(aliasForbidden.nextCalled, false);
      const aliasAllowed = await checkPage(owner, method, path, true);
      assert.equal(aliasAllowed.response.status, 200);
      assert.equal(aliasAllowed.response.headers.get("cache-control"), "private, no-store");
    }
  }
  assert.equal(isAutopilotOwnerPath("/owner/autopilot-other"), false);
  assert.equal(onRequestPost().status, 405);
  console.log("Owner Autopilot page access and audit status passed.");
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
