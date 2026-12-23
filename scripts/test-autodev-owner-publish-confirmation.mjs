import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { build } from "esbuild";

// Exercise the real SQLite journal with synthetic host-identity boundaries.
// This is not an installed-service or GitHub integration test.
const sources = {
  "./protected-authority-store": "exports.isProtectedAuthorityStore = x => x === globalThis.__dznConfirmation.store",
  "./protected-github-publisher": "exports.isPublisherConfirmation = x => x === globalThis.__dznConfirmation.proof",
};
const built = await build({ entryPoints: ["scripts/autodev/authority-record-store.ts"], bundle: true,
  write: false, platform: "node", format: "cjs", target: "node24", logLevel: "silent",
  plugins: [{ name: "synthetic-confirmation-host", setup(builder) {
    builder.onResolve({ filter: /^\.\/(protected-authority-store|protected-github-publisher)$/ }, (args) => ({ path: args.path, namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({ contents: sources[args.path], loader: "js" }));
  } }] });
const fixtureModule = { exports: {} }, require = createRequire(import.meta.url);
new Function("module", "exports", "require", built.outputFiles[0].text)(fixtureModule, fixtureModule.exports, require);
const { openAuthorityRecordStore } = fixtureModule.exports, { DatabaseSync } = require("node:sqlite");
const root = realpathSync(tmpdir()), directory = mkdtempSync(join(root, "dzn-publish-confirmation-"));
const database = join(directory, "state.sqlite"), base = "a".repeat(40), head = "b".repeat(40), secondHead = "c".repeat(40);
const now = Date.now(), authorized = new Date(now - 2_000).toISOString(), consumed = new Date(now - 1_000).toISOString();
const expires = new Date(now - 2_000 + 15 * 60_000).toISOString(), authorizationId = randomUUID();
const authority = { id: "owner", approvedGoal: "Test", state: "active", repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git",
  targetBranch: "main", allowedSystems: ["ui"], excludedSystems: [], allowedActions: ["prepare-pr"], policyVersion: "test",
  maxConcurrentTasks: 1, maxAttemptsPerTask: 3, maxRuntimeMinutes: 5, maxChangedFiles: 1, subscriptionOnly: true,
  maxExtraMonthlySpendUsd: 0, publishMode: "owner-exact-head", approvedTasks: ["one", "two"].map((id) => ({ taskId: id,
    title: `task ${id}`, system: "ui", allowedActions: ["prepare-pr"] })), acceptanceCriteria: [{ id: "test", description: "Pass" }], approvedAt: authorized };
const task = (id, candidateHead) => ({ id, authorityId: "owner", title: `task ${id}`, system: "ui", requestedActions: ["prepare-pr"],
  state: "ready-to-release", attempts: 0, createdAt: authorized, updatedAt: authorized, implementerId: "host",
  candidate: { baseSha: base, headSha: candidateHead, repositoryRemote: authority.repositoryRemote, changedFiles: ["a"], diffSha256: "d".repeat(64) } });
let store;
try {
  store = openAuthorityRecordStore(database);
  globalThis.__dznConfirmation = { store, proof: null };
  store.initialiseAuthority(authority);
  store.initialiseTask(task("one", head));
  assert.equal(store.hasFreshOwnerDecisionProbe("owner", "one", base, head), false);
  assert.equal(store.reserveOwnerDecisionProbe("owner", "one", base, head), true);
  assert.equal(store.reserveOwnerDecisionProbe("owner", "one", base, head), false, "A candidate cannot probe more than once per five minutes.");
  store.recordOwnerDecisionProbe("owner", "one", base, head, true);
  assert.equal(store.hasFreshOwnerDecisionProbe("owner", "one", base, head), true);
  assert.equal(store.hasFreshOwnerDecisionProbe("owner", "one", base, secondHead), false, "A signal is bound to the exact candidate.");
  store.close();
  store = openAuthorityRecordStore(database); globalThis.__dznConfirmation.store = store;
  assert.equal(store.hasFreshOwnerDecisionProbe("owner", "one", base, head), true, "A signal and rate limit survive a service restart.");
  assert.equal(store.reserveOwnerDecisionProbe("owner", "one", base, head), false);
  const originalClock = Date.now;
  try {
    Date.now = () => now + 301_000;
    assert.equal(store.hasFreshOwnerDecisionProbe("owner", "one", base, head), false, "Old signals expire.");
    assert.equal(store.reserveOwnerDecisionProbe("owner", "one", base, head), true);
    assert.equal(store.hasFreshOwnerDecisionProbe("owner", "one", base, head), false, "A new attempt clears the previous signal before network work.");
    Date.now = () => now;
    assert.equal(store.reserveOwnerDecisionProbe("owner", "one", base, head), false, "Clock rollback fails closed.");
  } finally { Date.now = originalClock; }
  const seed = new DatabaseSync(database);
  try { seed.prepare(`INSERT INTO owner_authorization_attempts (authorization_id, authority_id, task_id, pull_request_number,
    owner_discord_id, base_sha, head_sha, state, started_at, completed_at, authorized_at, expires_at, consumed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'consumed', ?, ?, ?, ?, ?)`)
    .run(authorizationId, "owner", "one", 12, "123", base, head, authorized, consumed, authorized, expires, consumed); }
  finally { seed.close(); }
  assert.equal(store.reserveOwnerPublishIntent("owner", "one", authorizationId), true);
  const intent = store.takeReservedOwnerPublishIntent("owner", "one", authorizationId);
  assert.ok(intent);
  assert.equal(store.claimOwnerPublishWrite("owner", "one", authorizationId, intent), true);
  store.initialiseTask(task("two", secondHead));
  assert.equal(store.nextOwnerPublishCandidate("owner"), undefined, "An uncertain merge blocks the next candidate.");
  const proof = { authorizationId, authorityId: "owner", taskId: "one", pullRequestNumber: 12,
    baseSha: base, headSha: head, mergeCommitSha: "e".repeat(40) };
  assert.equal(store.confirmOwnerPublish(proof), false, "An unbranded caller cannot confirm a merge.");
  globalThis.__dznConfirmation.proof = proof;
  assert.equal(store.confirmOwnerPublish(proof), true);
  assert.equal(store.confirmOwnerPublish(proof), false, "A confirmation cannot be recorded twice.");
  assert.equal(store.listOwnerPublishIntents("owner", "one")[0].merge_commit_sha, proof.mergeCommitSha);
  assert.deepEqual(store.nextOwnerPublishCandidate("owner"), { taskId: "two", baseSha: base, headSha: secondHead });
  store.close(); store = undefined;
  const reopened = openAuthorityRecordStore(database);
  try { assert.equal(reopened.listOwnerPublishIntents("owner", "one")[0].merge_commit_sha, proof.mergeCommitSha); }
  finally { reopened.close(); }
  const damaged = new DatabaseSync(database);
  try { damaged.exec("UPDATE owner_publish_confirmations SET merge_commit_sha = 'invalid'"); } finally { damaged.close(); }
  assert.throws(() => openAuthorityRecordStore(database), /Invalid owner publish confirmation/);
  console.log("Protected publish journal: confirmed merge persisted, uncertainty blocked, restart and tampering checks passed with synthetic host identity.");
} finally {
  if (store) store.close();
  delete globalThis.__dznConfirmation;
  const actual = realpathSync(directory);
  if (dirname(actual).toLowerCase() !== root.toLowerCase() || !basename(actual).startsWith("dzn-publish-confirmation-")) throw new Error("Unsafe fixture cleanup path.");
  rmSync(actual, { recursive: true, force: true });
}
