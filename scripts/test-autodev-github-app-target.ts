import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { createGitHubAppTargetReader } from "./autodev/github-app-target";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const required = [{ context: "CI", appId: 123 }];
const permissions = { administration: "read", checks: "read", contents: "read", metadata: "read", pull_requests: "read", statuses: "read" };
const protection = {
  required_status_checks: { strict: true, checks: [{ context: "CI", app_id: 123 }] },
  required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true, require_last_push_approval: true },
  enforce_admins: { enabled: true }, allow_force_pushes: { enabled: false }, allow_deletions: { enabled: false },
  required_conversation_resolution: { enabled: true },
};

async function scenario(overrides: { permissions?: Record<string, string>; repos?: string[]; selection?: string; expiryMs?: number; revokeStatus?: number; revokeSequence?: Array<number | "throw">; reviewProtection?: unknown; encodedKey?: boolean; candidate?: boolean; scope?: boolean; review?: boolean; mutateChecks?: boolean } = {}) {
  const calls: Array<{ url: string; method: string }> = [];
  let revocations = 0;
  let tokenStarted!: () => void, releaseToken!: () => void;
  const started = new Promise<void>((resolve) => { tokenStarted = resolve; });
  const release = new Promise<void>((resolve) => { releaseToken = resolve; });
  const mocked: typeof fetch = async (input, init) => {
    const url = String(input), method = init?.method ?? "GET";
    calls.push({ url, method });
    assert.equal(init?.redirect, "error");
    const headers = new Headers(init?.headers);
    if (url.endsWith("/app/installations/55/access_tokens")) {
      assert.equal(method, "POST");
      const jwt = headers.get("authorization")!.slice("Bearer ".length);
      const [head, payload, signature] = jwt.split(".");
      assert.equal(JSON.parse(Buffer.from(payload, "base64url").toString()).iss, "44");
      assert.equal(verify("RSA-SHA256", Buffer.from(`${head}.${payload}`), publicKey, Buffer.from(signature, "base64url")), true);
      assert.deepEqual(JSON.parse(String(init?.body)), { repositories: ["dzn-network"], permissions: { administration: "read", checks: "read", contents: "read", pull_requests: "read", statuses: "read" } });
      if (overrides.mutateChecks) { tokenStarted(); await release; }
      return Response.json({ token: "synthetic-app-token", permissions: overrides.permissions ?? permissions,
        repository_selection: overrides.selection ?? "selected", expires_at: new Date(Date.now() + (overrides.expiryMs ?? 3_600_000)).toISOString() });
    }
    assert.equal(headers.get("authorization"), "Bearer synthetic-app-token");
    if (url.endsWith("/installation/token")) {
      const status = overrides.revokeSequence?.[revocations++] ?? overrides.revokeStatus ?? 204;
      if (status === "throw") throw new Error("synthetic network error");
      return new Response(null, { status });
    }
    if (url.endsWith("/installation/repositories?per_page=100")) {
      const repos = overrides.repos ?? ["rafaeldeak-lab/dzn-network"];
      return Response.json({ total_count: repos.length, repositories: repos.map((full_name) => ({ full_name })) });
    }
    if (url.endsWith("/branches/main/protection")) return Response.json(overrides.reviewProtection ?? protection);
    if (url.endsWith("/rulesets?includes_parents=true&per_page=100")) return Response.json([]);
    if (url === "https://api.github.com/repos/rafaeldeak-lab/dzn-network") return Response.json({ full_name: "rafaeldeak-lab/dzn-network", owner: { login: "rafaeldeak-lab", type: "User" } });
    if (url.endsWith("/pulls/12")) return Response.json({ number: 12, state: "open", draft: false, merged: false, user: { id: 1 },
      base: { ref: "main", sha: "a".repeat(40), repo: { full_name: "rafaeldeak-lab/dzn-network" } },
      head: { sha: "b".repeat(40), repo: { full_name: "rafaeldeak-lab/dzn-network" } } });
    if (url.endsWith("/branches/main")) return Response.json({ name: "main", commit: { sha: "a".repeat(40) } });
    if (url.endsWith("/pulls/12/reviews?per_page=100")) return Response.json([{ id: 10, state: "APPROVED", commit_id: "b".repeat(40),
      submitted_at: "2026-12-17T08:00:00Z", user: { id: 2, type: "User" } }]);
    if (url.endsWith(`/git/commits/${"b".repeat(40)}`)) return Response.json({ sha: "b".repeat(40), parents: [{ sha: "a".repeat(40) }], tree: { sha: "d".repeat(40) } });
    throw new Error("Unexpected request.");
  };
  const key = overrides.encodedKey ? Buffer.from(privateKey.export({ type: "pkcs8", format: "pem" })) : privateKey;
  const reader = createGitHubAppTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main", appId: 44, installationId: 55, privateKey: key, approvedHumanReviewerIds: [2], fetchImpl: mocked });
  const requestedChecks = required.map((item) => ({ ...item }));
  const pending = overrides.candidate || overrides.scope || overrides.review ? undefined : reader.inspectBranchProtection(requestedChecks);
  const reviewPending = overrides.review ? reader.readIndependentHumanReview(12, "b".repeat(40), 1, requestedChecks) : undefined;
  if (overrides.mutateChecks && (pending || reviewPending)) { await started; requestedChecks[0].appId = 999; releaseToken(); }
  const observed = await pending;
  const review = await reviewPending;
  const candidate = overrides.candidate ? await reader.inspectSingleCommitCandidate(12, "b".repeat(40), "a".repeat(40)) : undefined;
  const scope = overrides.scope ? await reader.inspectRepositoryReadScope() : undefined;
  return { observed, candidate, scope, review, calls };
}

async function main() {
  let unexpectedRequest = false;
  const boundedReader = createGitHubAppTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main",
    appId: 44, installationId: 55, privateKey, fetchImpl: async () => { unexpectedRequest = true; throw new Error("Unexpected request."); } });
  assert.equal(await boundedReader.inspectBranchProtection(Array.from({ length: 21 }, () => ({ context: "CI", appId: 123 }))), undefined);
  assert.equal(await boundedReader.readIndependentHumanReview(12, "b".repeat(40), 1, Array.from({ length: 21 }, () => ({ context: "CI", appId: 123 }))), undefined);
  assert.equal(unexpectedRequest, false, "Oversized check lists must be rejected before requesting a token.");
  const success = await scenario();
  assert.equal(success.observed?.minimumApprovals, 1);
  assert.equal(success.calls.at(-1)?.method, "DELETE");
  assert.equal((await scenario({ encodedKey: true })).observed?.minimumApprovals, 1);
  assert.equal((await scenario({ mutateChecks: true })).observed?.minimumApprovals, 1,
    "Check identities must not change while an installation token is issued.");
  assert.deepEqual((await scenario({ review: true, mutateChecks: true })).review, { reviewerId: 2, headSha: "b".repeat(40) },
    "Review observations must retain the expected checks during token issuance.");
  const candidate = await scenario({ candidate: true });
  assert.equal(candidate.candidate?.kind, "single-commit-candidate-observation");
  assert.equal(candidate.calls.at(-1)?.method, "DELETE", "The read-only app token must be revoked after preflight.");
  assert.equal((await scenario({ candidate: true, revokeStatus: 500 })).candidate, undefined,
    "A failed token revocation cannot return a candidate observation.");
  const scope = await scenario({ scope: true });
  assert.deepEqual(scope.scope, { kind: "read-only-repository-token-observation", repository: "rafaeldeak-lab/dzn-network", appId: 44, installationId: 55 });
  assert.equal(scope.calls.at(-1)?.method, "DELETE", "Scope observations require token revocation.");
  assert.equal(JSON.stringify(scope.scope).includes("synthetic-app-token"), false, "Scope observations must not expose credentials.");
  const retriedRevocation = await scenario({ scope: true, revokeSequence: [503, 204] });
  assert.equal(retriedRevocation.scope?.kind, "read-only-repository-token-observation", "A transient revocation failure may recover before an observation is returned.");
  assert.equal(retriedRevocation.calls.filter((call) => call.method === "DELETE").length, 2, "A transient revocation failure must be retried once.");
  assert.equal((await scenario({ scope: true, revokeSequence: ["throw", 204] })).scope?.kind, "read-only-repository-token-observation", "A network error must also trigger the bounded revocation retry.");
  const failedRevocation = await scenario({ scope: true, revokeStatus: 503 });
  assert.equal(failedRevocation.scope, undefined, "A token with unconfirmed revocation must not produce an observation.");
  assert.equal(failedRevocation.calls.filter((call) => call.method === "DELETE").length, 2, "Revocation attempts must remain bounded.");
  for (const badScope of [
    { permissions: { ...permissions, contents: "write" } },
    { repos: ["rafaeldeak-lab/other"] },
    { repos: ["rafaeldeak-lab/dzn-network", "rafaeldeak-lab/other"] },
    { selection: "all" },
    { expiryMs: -1000 },
    { revokeStatus: 500 },
  ]) {
    const outcome = await scenario({ scope: true, ...badScope });
    assert.equal(outcome.scope, undefined, "Unsafe or unrevoked tokens must not produce a scope observation.");
    assert.equal(outcome.calls.at(-1)?.method, "DELETE");
  }
  for (const bad of [
    { permissions: { ...permissions, contents: "write" } },
    { permissions: { ...permissions, workflows: "write" } },
    { permissions: { ...permissions, constructor: "write" } },
    { repos: ["rafaeldeak-lab/dzn-network", "rafaeldeak-lab/other"] },
    { repos: ["rafaeldeak-lab/other"] },
    { selection: "all" },
    { expiryMs: -1000 },
    { expiryMs: 8 * 3_600_000 },
    { revokeStatus: 500 },
    { reviewProtection: { ...protection, required_pull_request_reviews: null } },
  ]) {
    const outcome = await scenario(bad);
    assert.equal(outcome.observed, undefined);
    assert.equal(outcome.calls.at(-1)?.method, "DELETE");
  }
  console.log("GitHub app read-only target tests passed.");
}

void main().catch(() => { console.error("GitHub app target test failed."); process.exitCode = 1; });
