import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createRequire } from "node:module";
import { build } from "esbuild";

// The bundle substitutes only the installed-host boundary. GitHub requests
// remain synthetic; this does not establish installed service isolation.
const sources = {
  "./protected-authority-store": "exports.isProtectedAuthorityStore = x => x === globalThis.__dznPublisherFixture.store",
  "./protected-owner-decision": "exports.consumeProtectedOwnerDecision = async () => globalThis.__dznPublisherFixture.consume()",
  "./protected-github-app-key": "exports.readProtectedGitHubAppKey = () => Buffer.from(globalThis.__dznPublisherFixture.key)",
  "./host-runner-session": "exports.windowsOfflineDispatchEnabled = () => globalThis.__dznPublisherFixture.enabled",
  "./fixed-request-budget": "exports.heartbeatBudgetReadiness = () => ({networkEnabled: globalThis.__dznPublisherFixture.enabled})",
};
const built = await build({ entryPoints: ["scripts/autodev/protected-github-publisher.ts"], bundle: true,
  write: false, platform: "node", format: "cjs", target: "node24", logLevel: "silent",
  plugins: [{ name: "synthetic-host-boundary", setup(builder) {
    builder.onResolve({ filter: /^\.\/(protected-authority-store|protected-owner-decision|protected-github-app-key|host-runner-session|fixed-request-budget)$/ },
      (args) => ({ path: args.path, namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({ contents: sources[args.path], loader: "js" }));
  } }] });
const fixtureModule = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(fixtureModule, fixtureModule.exports, createRequire(import.meta.url));
const { publishProtectedOwnerCandidate } = fixtureModule.exports;
const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
const base = "a".repeat(40), head = "b".repeat(40), tree = "c".repeat(40), merge = "d".repeat(40);
const authorizationId = "12345678-1234-4123-8123-123456789abc";
const originalFetch = globalThis.fetch;

async function scenario(change = {}) {
  const calls = [], status = { reserved: false, uncertain: false, consumed: false, puts: 0, revoked: 0 };
  const store = {
    reserveOwnerPublishIntent: () => { if (!status.consumed || status.reserved || status.uncertain) return false; status.reserved = true; return true; },
    takeReservedOwnerPublishIntent: () => status.reserved ? { pullRequestNumber: 12, baseSha: base, headSha: head,
      expiresAt: new Date(Date.now() + (change.expired ? 0 : 60_000)).toISOString() } : undefined,
    claimOwnerPublishWrite: () => { if (!status.reserved || change.claimFailure) return false; status.reserved = false; status.uncertain = true; return true; },
    markOwnerPublishUncertain: () => { if (!status.reserved) return false; status.reserved = false; status.uncertain = true; return true; },
  };
  globalThis.__dznPublisherFixture = { store, key, enabled: !change.disabled, consume: async () => {
    if (change.decision) return change.decision;
    status.consumed = true; return "consumed";
  } };
  const permissions = { administration: "read", checks: "read", contents: change.wrongPermissions ? "read" : "write",
    pull_requests: "read", statuses: "read", metadata: "read", ...(change.extraPermission ? { workflows: "write" } : {}) };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input), method = init.method ?? "GET";
    calls.push(`${method} ${url}`);
    assert.equal(init.redirect, "error");
    if (url.endsWith("/app/installations/55/access_tokens")) {
      assert.deepEqual(JSON.parse(init.body), { repositories: ["dzn-network"], permissions: {
        administration: "read", checks: "read", contents: "write", pull_requests: "read", statuses: "read" } });
      return Response.json({ token: "synthetic-installation-token", repository_selection: "selected", permissions,
        expires_at: new Date(Date.now() + 3_600_000).toISOString() });
    }
    if (url.endsWith("/installation/token")) { status.revoked++; return new Response(null, { status: change.revokeFailure ? 503 : 204 }); }
    if (url.endsWith("/installation/repositories?per_page=100")) return Response.json({ total_count: 1,
      repositories: [{ full_name: change.wrongRepository ? "rafaeldeak-lab/other" : "rafaeldeak-lab/dzn-network" }] });
    if (url.endsWith("/branches/main/protection")) return Response.json({
      enforce_admins: { enabled: true }, allow_force_pushes: { enabled: false }, allow_deletions: { enabled: false },
      required_conversation_resolution: { enabled: true }, required_status_checks: { strict: !change.nonStrict,
        checks: [{ context: "Local performance foundation checks", app_id: 15368 }] },
      required_pull_request_reviews: change.reviewRequired ? { required_approving_review_count: 1,
        require_last_push_approval: false, require_code_owner_reviews: false } : null,
    });
    if (url === "https://api.github.com/repos/rafaeldeak-lab/dzn-network") return Response.json({ full_name: "rafaeldeak-lab/dzn-network", owner: { login: "rafaeldeak-lab", type: "User" } });
    if (url.endsWith("/rulesets?includes_parents=true&per_page=100")) return Response.json([]);
    if (url.endsWith("/pulls/12") && status.puts) return Response.json({ number: 12, state: "closed", merged: true,
      merged_at: "2026-12-17T08:00:00Z", merge_commit_sha: change.badMerge ? "f".repeat(40) : merge,
      base: { ref: "main", repo: { full_name: "rafaeldeak-lab/dzn-network" } },
      head: { sha: head, repo: { full_name: "rafaeldeak-lab/dzn-network" } } });
    if (url.endsWith("/pulls/12")) return Response.json({ number: 12, state: "open", draft: false, merged: false, user: { id: 9 },
      base: { ref: "main", sha: base, repo: { full_name: "rafaeldeak-lab/dzn-network" } },
      head: { sha: change.changedHead || (change.headAfterDecision && status.consumed) ? "e".repeat(40) : head,
        repo: { full_name: "rafaeldeak-lab/dzn-network" } } });
    if (url.endsWith("/branches/main")) return Response.json({ name: "main", commit: { sha: base } });
    if (url.endsWith(`/git/commits/${head}`)) return Response.json({ sha: head, parents: [{ sha: base }], tree: { sha: tree } });
    if (url.endsWith(`/git/commits/${merge}`)) return Response.json({ sha: merge, parents: [{ sha: base }], tree: { sha: tree } });
    if (url.endsWith(`/commits/${head}/check-runs?per_page=100&filter=latest`)) return Response.json({ total_count: 1,
      check_runs: [{ name: "Local performance foundation checks", app: { id: 15368 }, head_sha: head,
        status: "completed", conclusion: change.badCi ? "failure" : "success" }] });
    if (url === "https://api.github.com/graphql") return Response.json({ data: { repository: { nameWithOwner: "rafaeldeak-lab/dzn-network",
      pullRequest: { number: 12, state: "OPEN", isDraft: false, baseRefName: "main", baseRefOid: base, headRefOid: head,
        reviewThreads: { nodes: change.unresolved ? [{ isResolved: false }] : [], pageInfo: { hasNextPage: false, endCursor: null } } } } } });
    if (url.endsWith("/pulls/12/merge")) {
      status.puts++;
      assert.equal(method, "PUT");
      assert.equal(status.uncertain, true, "The durable unknown outcome must be written before the provider call.");
      assert.deepEqual(JSON.parse(init.body), { sha: head, merge_method: "squash" });
      if (change.lostResponse) throw new Error("synthetic lost response");
      return Response.json({ merged: true, sha: merge });
    }
    throw new Error(`Unexpected synthetic request ${method} ${url}`);
  };
  const outcome = await publishProtectedOwnerCandidate({ store: change.fakeStore ? {} : store, authorityId: "a", taskId: "t",
    authorizationId, ownerDiscordId: "123", pullRequestNumber: 12, baseSha: base, headSha: head, appId: 44, installationId: 55 });
  return { outcome, calls, status };
}

try {
  const success = await scenario();
  assert.equal(success.outcome, "submitted");
  assert.equal(success.status.puts, 1);
  assert.equal(success.status.uncertain, true, "A submission is not a reconciled release.");
  assert.equal(success.status.revoked, 1);
  for (const variant of [{ disabled: true }, { fakeStore: true }, { wrongPermissions: true }, { extraPermission: true }, { wrongRepository: true },
    { nonStrict: true }, { reviewRequired: true }, { changedHead: true }, { badCi: true }, { unresolved: true }, { decision: "denied" }]) {
    const result = await scenario(variant);
    assert.equal(result.outcome, "denied", JSON.stringify(variant));
    assert.equal(result.status.puts, 0, JSON.stringify(variant));
    if (variant.disabled || variant.fakeStore) assert.equal(result.calls.length, 0, "A blocked host must make no provider requests.");
  }
  const expired = await scenario({ expired: true });
  assert.equal(expired.outcome, "uncertain");
  assert.equal(expired.status.uncertain, true);
  assert.equal(expired.status.puts, 0);
  const moved = await scenario({ headAfterDecision: true });
  assert.equal(moved.outcome, "uncertain", "The candidate must be checked again after the owner decision.");
  assert.equal(moved.status.puts, 0);
  assert.equal(moved.status.uncertain, true);
  const claimFailure = await scenario({ claimFailure: true });
  assert.equal(claimFailure.outcome, "uncertain");
  assert.equal(claimFailure.status.puts, 0, "A failed final journal claim must not issue a merge request.");
  const lost = await scenario({ lostResponse: true });
  assert.equal(lost.outcome, "uncertain");
  assert.equal(lost.status.puts, 1);
  const uncertainDecision = await scenario({ decision: "uncertain" });
  assert.equal(uncertainDecision.outcome, "uncertain");
  assert.equal(uncertainDecision.status.puts, 0);
  const badMerge = await scenario({ badMerge: true });
  assert.equal(badMerge.outcome, "uncertain", "The merge response must match independently observed squash content.");
  const revocation = await scenario({ revokeFailure: true });
  assert.equal(revocation.outcome, "uncertain");
  assert.equal(revocation.status.revoked, 2);
  console.log("Protected publisher protocol: exact candidate, branch checks, journal-before-write and uncertain outcomes passed using synthetic provider responses.");
} finally {
  globalThis.fetch = originalFetch;
  delete globalThis.__dznPublisherFixture;
}
