import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { deploymentState, requireMainRevision, waitForDeployment } from "./wait-for-cloudflare-pages.mjs";

const sha = "a".repeat(40);
const check = (overrides = {}) => ({ id: 1, name: "Cloudflare Pages", head_sha: sha,
  app: { slug: "cloudflare-workers-and-pages" }, status: "completed", conclusion: "success", ...overrides });

test("workflow waits for the deployment before production probes", () => {
  const workflow = readFileSync(".github/workflows/dzn-post-deploy-verify.yml", "utf8");
  assert.match(workflow, /checks:\s*read/);
  assert.match(workflow, /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
  const wait = workflow.indexOf("node scripts/wait-for-cloudflare-pages.mjs");
  assert.ok(wait >= 0 && wait < workflow.indexOf("- name: Production smoke"));
  assert.doesNotMatch(workflow, /sleep 45/);
});

test("refuses to run a production check from a non-main branch", () => {
  const result = spawnSync(process.execPath, ["scripts/wait-for-cloudflare-pages.mjs"], {
    encoding: "utf8", env: { ...process.env, GITHUB_REPOSITORY: "rafaeldeak-lab/dzn-network",
      GITHUB_SHA: sha, GITHUB_REF: "refs/heads/a-preview", GH_TOKEN: "fixture-only" },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /main-branch/);
  assert.doesNotMatch(result.stderr, /fixture-only/);
});

test("requires main to still point at the workflow commit", () => {
  assert.doesNotThrow(() => requireMainRevision({ commit: { sha } }, sha));
  assert.throws(() => requireMainRevision({ commit: { sha: "b".repeat(40) } }, sha), /Main moved/);
  assert.throws(() => requireMainRevision({}, sha), /Main moved/);
});

test("accepts only the latest matching Cloudflare check for the exact commit", () => {
  assert.equal(deploymentState({ check_runs: [check()] }, sha), "success");
  assert.equal(deploymentState({ check_runs: [check({ head_sha: "b".repeat(40) })] }, sha), "pending");
  assert.equal(deploymentState({ check_runs: [check({ app: { slug: "other" } })] }, sha), "pending");
  assert.equal(deploymentState({ check_runs: [check(), check({ id: 2, status: "in_progress" })] }, sha), "pending");
  assert.equal(deploymentState({ check_runs: [check(), check({ id: 2, conclusion: "failure" })] }, sha), "failed");
  assert.equal(deploymentState({}, sha), "pending");
});

test("retries transient failures and waits for completion", async () => {
  let time = 0.25;
  let calls = 0;
  const result = await waitForDeployment({ timeoutMs: 100, intervalMs: 10, now: () => time,
    wait: async (ms) => { time += ms; }, fetchChecks: async (timeout) => {
      assert.ok(Number.isInteger(timeout) && timeout > 0);
      calls += 1;
      if (calls === 1) throw new Error("temporary error");
      return calls === 3 ? "success" : "pending";
    } });
  assert.equal(result, true);
  assert.equal(calls, 3);
});

test("fails on unsuccessful deployment or deadline, including an overdue success", async () => {
  let time = 0;
  const options = { timeoutMs: 20, intervalMs: 10, now: () => time, wait: async (ms) => { time += ms; } };
  await assert.rejects(waitForDeployment({ ...options, fetchChecks: async () => "failed" }), /deployment failed/);
  await assert.rejects(waitForDeployment({ ...options, fetchChecks: async () => "pending" }), /Timed out/);
  time = 0;
  await assert.rejects(waitForDeployment({ ...options, fetchChecks: async () => { time = 21; return "success"; } }), /Timed out/);
});
