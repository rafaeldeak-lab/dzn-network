import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { openAuthorityRecordStore } from "./autodev/authority-record-store";
import { openDznMergeObservationHost } from "./autodev/host-merge-observer";
import { createAuthorityController, type StandingAuthority } from "./autodev/standing-authority";

async function main() {
  const tempRoot = realpathSync(tmpdir());
  const directory = mkdtempSync(join(tempRoot, "dzn-host-observer-"));
  try {
    const databasePath = join(directory, "audit.sqlite"), privateKeyPath = join(directory, "fixture.pem");
    const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    writeFileSync(privateKeyPath, key.export({ format: "pem", type: "pkcs8" }));
    const base = "a".repeat(40), head = "b".repeat(40), merge = "c".repeat(40), at = new Date().toISOString();
    const authority: StandingAuthority = { id: "fixture", approvedGoal: "Test only", state: "active",
      repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git", targetBranch: "main",
      allowedSystems: ["ui"], excludedSystems: ["billing"], allowedActions: ["investigate"], policyVersion: "test",
      maxConcurrentTasks: 1, maxAttemptsPerTask: 1, maxRuntimeMinutes: 1, maxChangedFiles: 1,
      subscriptionOnly: true, maxExtraMonthlySpendUsd: 0, approvedTasks: [], acceptanceCriteria: [], approvedAt: at };
    const store = openAuthorityRecordStore(databasePath);
    store.initialiseAuthority(authority);
    store.initialiseTask({ id: "task", authorityId: authority.id, title: "Fixture", system: "ui", requestedActions: ["investigate"],
      state: "ready-to-release", attempts: 0, createdAt: at, updatedAt: at, implementerId: "fixture",
      candidate: { baseSha: base, headSha: head, repositoryRemote: authority.repositoryRemote,
        changedFiles: ["components/home/test.tsx"], diffSha256: "d".repeat(64) } });
    store.close();

    const calls: string[] = [];
    let revoke = true, wrongScope = false;
    const gate: { wait?: Promise<void>; started?: () => void } = {};
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input), method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (url.endsWith("/app/installations/55/access_tokens")) {
        gate.started?.();
        if (gate.wait) await gate.wait;
        return Response.json({ token: "synthetic-token-only",
          permissions: { administration: "read", checks: "read", contents: "read", metadata: "read", pull_requests: "read", statuses: "read" },
          repository_selection: "selected", expires_at: new Date(Date.now() + 3_600_000).toISOString() });
      }
      if (url.endsWith("/installation/repositories?per_page=100")) return Response.json({ total_count: 1,
        repositories: [{ full_name: wrongScope ? "rafaeldeak-lab/other" : "rafaeldeak-lab/dzn-network" }] });
      if (url.endsWith("/installation/token")) return new Response(null, { status: revoke ? 204 : 503 });
      if (url.endsWith("/rulesets?includes_parents=true&per_page=100")) return Response.json([]);
      if (url === "https://api.github.com/repos/rafaeldeak-lab/dzn-network") return Response.json({ full_name: "rafaeldeak-lab/dzn-network", owner: { login: "rafaeldeak-lab", type: "User" } });
      if (url.endsWith("/branches/main/protection")) return Response.json({
        enforce_admins: { enabled: true }, allow_force_pushes: { enabled: false }, allow_deletions: { enabled: false },
        required_conversation_resolution: { enabled: true }, required_status_checks: { strict: true, checks: [{ context: "fixture-ci", app_id: 123 }] },
        required_pull_request_reviews: { required_approving_review_count: 1, dismiss_stale_reviews: true, require_last_push_approval: true, require_code_owner_reviews: false,
          bypass_pull_request_allowances: { users: [], teams: [], apps: [] } },
      });
      if (url.endsWith("/pulls/13")) return Response.json({ number: 13, state: "open", draft: false, merged: false,
        user: { id: 9 }, base: { ref: "main", sha: base, repo: { full_name: "rafaeldeak-lab/dzn-network" } },
        head: { sha: head, repo: { full_name: "rafaeldeak-lab/dzn-network" } } });
      if (url.endsWith("/branches/main")) return Response.json({ name: "main", commit: { sha: base } });
      if (url.endsWith("/pulls/13/reviews?per_page=100")) return Response.json([{ id: 20, state: "APPROVED", commit_id: head,
        user: { id: 2, type: "User" }, submitted_at: "2026-12-17T08:00:00Z" }]);
      if (url.endsWith("/pulls/12")) return Response.json({ number: 12, state: "closed", merged: true,
        merged_at: "2026-12-17T08:00:00Z", merge_commit_sha: merge,
        base: { ref: "main", repo: { full_name: "rafaeldeak-lab/dzn-network" } },
        head: { sha: head, repo: { full_name: "rafaeldeak-lab/dzn-network" } } });
      if (url.endsWith(`/git/commits/${merge}`)) return Response.json({ sha: merge, parents: [{ sha: base }, { sha: head }] });
      throw new Error("Unexpected request.");
    };
    const options = { databasePath, privateKeyPath, appId: 44, installationId: 55, fetchImpl };
    const alias = join(directory, "fixture-hardlink.pem");
    linkSync(privateKeyPath, alias);
    assert.throws(() => openDznMergeObservationHost(options), /private key file/i,
      "A key with another hard link must not be loaded by the trusted host.");
    unlinkSync(alias);
    const databaseAlias = join(directory, "fixture-audit-hardlink.sqlite");
    linkSync(databasePath, databaseAlias);
    assert.throws(() => openDznMergeObservationHost(options), /database file/i,
      "A host database with another hard link must not be opened.");
    unlinkSync(databaseAlias);
    const invalidKey = join(directory, "fixture-invalid.pem");
    writeFileSync(invalidKey, "");
    assert.throws(() => openDznMergeObservationHost({ ...options, privateKeyPath: invalidKey }), /private key file/i);
    writeFileSync(invalidKey, Buffer.alloc(32_769));
    assert.throws(() => openDznMergeObservationHost({ ...options, privateKeyPath: invalidKey }), /private key file/i);
    assert.throws(() => openDznMergeObservationHost({ ...options, databasePath: privateKeyPath }), /separate files/i,
      "The private key must never be opened as a SQLite database.");
    if (process.platform === "win32" && process.env.USERPROFILE) {
      const worktrees = join(process.env.USERPROFILE, ".codex", "worktrees");
      if (existsSync(worktrees)) assert.throws(() => openDznMergeObservationHost({ ...options, databasePath: join(worktrees, "dzn-fixture-should-not-open.sqlite") }), /worktrees/i,
        "Host state must not be created in worker worktrees.");
    }
    const reviewerIds = [2];
    const host = openDznMergeObservationHost({ ...options, approvedHumanReviewerIds: reviewerIds });
    reviewerIds[0] = 3;
    assert.equal(await host.inspectRepositoryScope(), true);
    assert.throws(() => host.inspectBranchProtection(Array.from({ length: 21 }, () => ({ context: "fixture-ci", appId: 123 }))), /Invalid expected branch checks/);
    assert.equal((await host.inspectBranchProtection([{ context: "fixture-ci", appId: 123 }]))?.kind, "branch-protection-observation");
    assert.equal((await host.inspectOwnerPublishPolicy([{ context: "fixture-ci", appId: 123 }]))?.githubReviewRequired, true,
      "The owner lane must report a GitHub review requirement without fabricating approval.");
    assert.deepEqual(await host.inspectIndependentReview(13, head, 9, [{ context: "fixture-ci", appId: 123 }]), { reviewerId: 2, headSha: head },
      "The host must use the independently provisioned reviewer IDs captured at startup.");
    assert.equal(await host.inspectIndependentReview(13, head, 2, [{ context: "fixture-ci", appId: 123 }]), undefined,
      "The implementer cannot provide their own independent review.");
    assert.equal(await host.inspectBranchProtection([{ context: "fixture-ci", appId: 999 }]), undefined,
      "A required check from the wrong app must not satisfy the host observation.");
    let releaseProtection!: () => void;
    gate.wait = new Promise<void>((resolve) => { releaseProtection = resolve; });
    const protectionStarted = new Promise<void>((resolve) => { gate.started = resolve; });
    const requestedChecks = [{ context: "fixture-ci", appId: 123 }];
    const protectionPending = host.inspectBranchProtection(requestedChecks);
    await protectionStarted;
    requestedChecks[0].appId = 999;
    releaseProtection();
    assert.equal((await protectionPending)?.kind, "branch-protection-observation",
      "Check identities must be captured before token issuance can yield.");
    gate.wait = undefined; gate.started = undefined;
    wrongScope = true;
    assert.equal(await host.inspectRepositoryScope(), false, "An app scoped to another repository must fail closed.");
    wrongScope = false; revoke = false;
    assert.equal((await host.observeMergedPullRequest(authority.id, "task", 12)).ok, false,
      "Unconfirmed token revocation cannot produce a recorded observation.");
    revoke = true;
    assert.equal((await host.observeMergedPullRequest(authority.id, "task", 12)).ok, true);
    assert.ok(calls.every((call) => call.startsWith("GET ") || call === "POST https://api.github.com/app/installations/55/access_tokens"
      || call === "DELETE https://api.github.com/installation/token"), "The connector must not issue repository writes.");
    let releaseToken!: () => void;
    gate.wait = new Promise<void>((resolve) => { releaseToken = resolve; });
    const started = new Promise<void>((resolve) => { gate.started = resolve; });
    const pending = host.inspectRepositoryScope();
    await started;
    assert.throws(() => host.close(), /in progress/, "Closing must not interrupt token revocation or database work.");
    await assert.rejects(host.inspectRepositoryScope(), /unavailable/, "Concurrent host operations must be rejected.");
    releaseToken();
    assert.equal(await pending, true);
    host.close();
    await assert.rejects(host.inspectRepositoryScope(), /unavailable/);
    const reopened = openAuthorityRecordStore(databasePath);
    try {
      assert.equal(reopened.listMergeObservations(authority.id, "task").length, 1);
      assert.equal(reopened.records.getTaskRecord(authority.id, "task")?.task.state, "ready-to-release");
      assert.equal(createAuthorityController(authority.id, reopened.records).recordTrustedMerge("task").ok, false,
        "A recorded observation cannot authorize release.");
    } finally { reopened.close(); }
    console.log("Host GitHub app observation connector: passed");
  } finally {
    const resolved = realpathSync(directory);
    if (lstatSync(directory).isSymbolicLink() || dirname(resolved).toLowerCase() !== tempRoot.toLowerCase()
      || !basename(resolved).startsWith("dzn-host-observer-")) throw new Error("Unsafe fixture cleanup path.");
    rmSync(resolved, { recursive: true, force: true });
  }
}
void main().catch(() => { console.error("Host GitHub app observation connector: failed"); process.exitCode = 1; });
