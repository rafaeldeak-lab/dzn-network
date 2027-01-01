import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

// Exercise the actual permit and authority policy with synthetic host identity.
// This does not attest an installed Windows service or network isolation.
const mocked = {
  "./protected-authority-store": "exports.isProtectedAuthorityStore = x => x === globalThis.__dznPermit.store",
  "./offline-proposal-launcher": "exports.isOfflineProposalLauncher = x => x === globalThis.__dznPermit.launcher",
  "./windows-watchdog-launcher": "exports.hasBoundAuthorityStoreCheckpoint = (l,s,a,t) => l === globalThis.__dznPermit.launcher && s === globalThis.__dznPermit.store && a === 'owner' && t === 'job'",
};
const built = await build({ entryPoints: ["scripts/autodev/protected-offline-permit.ts"], bundle: true, write: false,
  platform: "node", format: "cjs", target: "node24", logLevel: "silent", plugins: [{ name: "permit-host-fixture", setup(builder) {
    builder.onResolve({ filter: /^\.\/(protected-authority-store|offline-proposal-launcher|windows-watchdog-launcher)$/ },
      (args) => ({ path: args.path, namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({ contents: mocked[args.path], loader: "js" }));
  } }] });
const loaded = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(loaded, loaded.exports, createRequire(import.meta.url));
const { reserveProtectedOfflinePermit, checkProtectedOfflinePermit, claimProtectedOfflineController } = loaded.exports;
const now = new Date().toISOString(), launcher = {};
const authority = { id: "owner", approvedGoal: "DZN", state: "active", repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git",
  targetBranch: "main", allowedSystems: ["ui"], excludedSystems: [], allowedActions: ["implement-in-branch", "validate"], policyVersion: "test",
  maxConcurrentTasks: 1, maxAttemptsPerTask: 2, maxRuntimeMinutes: 5, maxChangedFiles: 1, subscriptionOnly: true, maxExtraMonthlySpendUsd: 0,
  approvedTasks: [{ taskId: "job", title: "Improve navigation", system: "ui", allowedActions: ["implement-in-branch", "validate"] }],
  acceptanceCriteria: [{ id: "test", description: "Pass" }], approvedAt: now };
const task = { id: "job", authorityId: "owner", title: "Improve navigation", system: "ui", requestedActions: ["implement-in-branch", "validate"],
  state: "authorised", attempts: 0, createdAt: now, updatedAt: now, implementerId: "" };
let reserved = false;
const store = { singleDispatchAuthority: () => "owner", nextDispatchableTask: () => ({ status: "ready", taskId: "job" }),
  reserveOfflineDispatch: () => { if (reserved) return false; reserved = true; return true; },
  hasCurrentOfflineDispatch: () => reserved,
  records: { getAuthorityRecord: () => ({ authority }), getTaskRecord: () => ({ task }) } };
globalThis.__dznPermit = { store, launcher };
try {
  const active = new AbortController().signal;
  assert.equal(reserveProtectedOfflinePermit({}, "owner", "job", launcher), undefined);
  assert.equal(reserveProtectedOfflinePermit(store, "owner", "job", {}), undefined);
  assert.equal(reserved, false, "Untrusted inputs cannot consume a reservation.");
  const permit = reserveProtectedOfflinePermit(store, "owner", "job", launcher);
  assert.ok(permit);
  assert.equal(reserveProtectedOfflinePermit(store, "owner", "job", launcher), undefined, "A task cannot reserve twice.");
  assert.equal(checkProtectedOfflinePermit(permit, launcher, "job", active), true);
  assert.ok(claimProtectedOfflineController(permit, launcher, "job", active));
  assert.equal(claimProtectedOfflineController(permit, launcher, "job", active), undefined, "A permit cannot start another session.");
  assert.equal(checkProtectedOfflinePermit({}, launcher, "job", active), false);
  assert.equal(checkProtectedOfflinePermit(permit, {}, "job", active), false);
  assert.equal(checkProtectedOfflinePermit(permit, launcher, "other", active), false);
  const stopped = new AbortController(); stopped.abort();
  assert.equal(checkProtectedOfflinePermit(permit, launcher, "job", stopped.signal), false);
  authority.state = "paused";
  assert.equal(checkProtectedOfflinePermit(permit, launcher, "job", active), false, "Revoking authority stops permit refresh.");
  authority.state = "active"; authority.maxExtraMonthlySpendUsd = 1;
  assert.equal(checkProtectedOfflinePermit(permit, launcher, "job", active), false);
  authority.maxExtraMonthlySpendUsd = 0; task.title = "Changed by worker";
  assert.equal(checkProtectedOfflinePermit(permit, launcher, "job", active), false);
  task.title = "Improve navigation"; task.state = "implementing"; task.implementerId = "runner";
  task.lease = { runnerId: "runner", acquiredAt: now, expiresAt: new Date(Date.now() + 60_000).toISOString() };
  assert.equal(checkProtectedOfflinePermit(permit, launcher, "job", active), true);
  task.lease.expiresAt = new Date(Date.now() - 1).toISOString();
  assert.equal(checkProtectedOfflinePermit(permit, launcher, "job", active), false, "An expired lease stops permit refresh.");
  reserved = false;
  assert.equal(checkProtectedOfflinePermit(permit, launcher, "job", active), false);
  console.log("Protected offline permit: exact binding, local reservation, revocation and lease checks passed with synthetic host identity.");
} finally { delete globalThis.__dznPermit; }
