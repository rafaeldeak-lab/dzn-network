import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assessPostMergeHealth,
  createAuthorityController,
  inspectGitRange,
  makeTaskDeduplicationKey,
  type AuthorityTask,
  type AuthorityTaskState,
  type AuthorityDecision,
  type AuthorityControllerRecords,
  type StandingAuthority,
  type TrustedEvidenceReceipt,
  type TrustedMergedPullRequestReceipt,
  type TrustedPullRequestTarget,
  type HostValidation,
} from "./autodev/standing-authority";

const now = new Date().toISOString();

const authority: StandingAuthority = {
  id: "authority-frontend-polish",
  approvedGoal: "Deliver bounded, reversible low-risk DZN interface polish.",
  state: "active",
  repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git",
  targetBranch: "main",
  allowedSystems: ["ui", "docs", "tests"],
  excludedSystems: ["auth", "billing", "stripe", "nitrado", "adm", "database", "cloudflare-worker", "github-actions", "autodev", "release"],
  allowedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr", "retry-branch-failure"],
  policyVersion: "dzn-standing-authority-v1",
  maxConcurrentTasks: 1,
  maxAttemptsPerTask: 3,
  maxRuntimeMinutes: 45,
  maxChangedFiles: 5,
  subscriptionOnly: true,
  maxExtraMonthlySpendUsd: 0,
  approvedTasks: [
    {
      taskId: "task-ui-nav-spacing",
      title: "Tighten public navigation spacing",
      system: "ui",
      allowedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr", "retry-branch-failure"],
    },
    {
      taskId: "parallel-task",
      title: "Tighten public navigation spacing",
      system: "ui",
      allowedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"],
    },
  ],
  acceptanceCriteria: [
    { id: "accessibility", description: "Keyboard and contrast checks pass." },
  ],
  approvedAt: now,
};

function task(overrides: Partial<AuthorityTask> = {}): AuthorityTask {
  return {
    id: "task-ui-nav-spacing",
    authorityId: authority.id,
    title: "Tighten public navigation spacing",
    system: "ui",
    requestedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"],
    state: "proposed",
    attempts: 0,
    createdAt: now,
    updatedAt: now,
    implementerId: "",
    ...overrides,
  };
}

const dedupeA = makeTaskDeduplicationKey(authority.id, "Tighten  public navigation spacing", "ui");
const dedupeB = makeTaskDeduplicationKey(authority.id, "tighten public navigation spacing", "ui");
assert.equal(dedupeA, dedupeB, "Equivalent tasks must deduplicate deterministically.");

assert.equal(transitionFixture(authority, task()).ok, true);
assert.equal(transitionFixture(authority, task({ system: "billing" })).code, "authority_scope_denied");
assert.equal(transitionFixture(authority, task({ title: "Replace every public screen" })).code, "authority_scope_denied");
assert.equal(transitionFixture(authority, task({ id: "unapproved-task" })).code, "authority_scope_denied");
assert.equal(transitionFixture({ ...authority, acceptanceCriteria: [{ id: "independent-review", description: "Try to weaken the mandatory review." }] }, task()).code, "authority_scope_denied");
assert.equal(transitionFixture({ ...authority, state: "revoked", revokedAt: now }, task()).code, "authority_inactive");
assert.equal(transitionFixture({ ...authority, maxExtraMonthlySpendUsd: 1 }, task()).code, "resource_limit_exceeded");
assert.equal(transitionFixture(authority, task({ attempts: 3 })).code, "resource_limit_exceeded");
for (const invalidLimit of [0, -1, 1.5, NaN, Infinity]) {
  assert.equal(transitionFixture({ ...authority, maxAttemptsPerTask: invalidLimit }, task()).code, "resource_limit_exceeded", "Invalid retry limits must fail closed.");
}
for (const invalidAttempts of [-1, 0.5, NaN, Infinity]) {
  assert.equal(transitionFixture(authority, task({ attempts: invalidAttempts })).code, "resource_limit_exceeded", "Invalid task attempts must fail closed.");
}

const validationFixture = makeGitFixture("components/home/Hero.tsx", "export const hero = 'ready';\n");
const validationRange = inspectGitRange(validationFixture.path, validationFixture.baseSha, validationFixture.headSha);
const initialTask = task({ candidate: validationRange });
let validationInvoked = false;
let attackerInvoked = false;
const hostValidation: HostValidation = {
  repositoryPath: validationFixture.path,
  run: (candidate) => {
    validationInvoked = true;
    assert.equal(candidate.headSha, validationRange.headSha);
    return { ok: true, detail: "validated" };
  },
};
const leaseController = controller(authority, initialTask, [], {
  pullRequestTarget: trustedTargetFor(authority, validationRange.baseSha),
  validation: hostValidation,
});
// Mutating the bootstrap argument must not replace the installed validator.
hostValidation.run = () => { attackerInvoked = true; return { ok: true, detail: "replaced" }; };
hostValidation.repositoryPath = "missing-or-untrusted-repository";
const authorised = leaseController.transitionTask(initialTask.id, "authorised", "runner-a");
assert.equal(authorised.ok, true);
assert.deepEqual(Object.keys(leaseController).sort(), ["acquireTaskLease", "assessLowRiskPullRequest", "recordTrustedMerge", "runCandidateValidation", "transitionTask"], "The trusted host exposes lifecycle methods without its record adapter, authority policy, or task snapshots.");
const leased = leaseController.acquireTaskLease(authorised.task!.id, "runner-a");
assert.equal(leased.ok, true);
assert.equal(leased.task?.lease?.runnerId, "runner-a");
assert.equal(leased.task?.implementerId, "runner-a", "The implementation actor must be fixed when its runner acquires the lease.");
assert.ok(leased.task?.lease?.runtimeDeadline, "A new lease must record its non-extendable runtime deadline.");
const renewedLease = leaseController.acquireTaskLease(leased.task!.id, "runner-a");
assert.equal(renewedLease.ok, true);
assert.equal(renewedLease.task?.lease?.acquiredAt, leased.task?.lease?.acquiredAt, "Renewing a lease must preserve its original acquisition time.");
assert.equal(renewedLease.task?.lease?.runtimeDeadline, leased.task?.lease?.runtimeDeadline, "Renewing a lease must preserve its original runtime deadline.");
assert.equal(renewedLease.task?.lease?.expiresAt, leased.task?.lease?.expiresAt, "Renewing a lease must not extend the runtime deadline.");
const implementing = leaseController.transitionTask(leased.task!.id, "implementing", "runner-a");
assert.equal(controller(authority, leased.task!, []).transitionTask(leased.task!.id, "implementing", "runner-b").code, "task_locked", "Only the runner that holds the lease can advance the task.");
assert.equal(leaseController.transitionTask(implementing.task!.id, "validating", "runner-a").code, "action_denied", "Validation state may not be entered without the controller-owned safety gate.");
assert.equal(controller(authority, implementing.task!, []).runCandidateValidation(implementing.task!.id, "runner-a").code, "action_denied", "Validation must fail closed when the host has not installed a validator.");
writeFileSync(join(validationFixture.path, "components/home/Hero.tsx"), "export const unreviewed = true;\n");
assert.equal(leaseController.runCandidateValidation(implementing.task!.id, "runner-a").code, "release_denied", "Dirty tracked files must block validation before execution.");
assert.equal(validationInvoked, false);
runGit(validationFixture.path, ["checkout", "--", "components/home/Hero.tsx"]);
writeFileSync(join(validationFixture.path, "unreviewed.txt"), "unreviewed");
assert.equal(leaseController.runCandidateValidation(implementing.task!.id, "runner-a").code, "release_denied", "Untracked files must block validation before execution.");
assert.equal(validationInvoked, false);
rmSync(join(validationFixture.path, "unreviewed.txt"));
runGit(validationFixture.path, ["checkout", "--quiet", "--detach", validationRange.baseSha]);
assert.equal(leaseController.runCandidateValidation(implementing.task!.id, "runner-a").code, "release_denied", "A checkout on a different commit must block validation before execution.");
assert.equal(validationInvoked, false);
runGit(validationFixture.path, ["checkout", "--quiet", "--detach", validationRange.headSha]);
// A repository-local fsmonitor hook must not execute on the host during status checks.
const monitorHook = join(validationFixture.path, ".git", "monitor-test.sh");
const monitorCanary = join(validationFixture.path, ".git", "monitor-executed");
writeFileSync(monitorHook, `#!/bin/sh\necho called > '${monitorCanary.replace(/\\/g, "/")}'\nexit 0\n`);
chmodSync(monitorHook, 0o755);
runGit(validationFixture.path, ["config", "core.fsmonitor", monitorHook.replace(/\\/g, "/")]);
runGit(validationFixture.path, ["status", "--porcelain"]);
assert.equal(existsSync(monitorCanary), true, "The synthetic Git hook must be capable of executing without the controller guard.");
rmSync(monitorCanary);
const validating = Reflect.apply(leaseController.runCandidateValidation, leaseController, [implementing.task!.id, "runner-a", "untrusted-path", () => { attackerInvoked = true; }]);
assert.equal(validating.ok, true);
assert.equal(existsSync(monitorCanary), false, "Controller Git checks must suppress repository-configured fsmonitor hooks.");
runGit(validationFixture.path, ["config", "--unset", "core.fsmonitor"]);
assert.equal(validationInvoked, true, "The controlled validator runs only after its candidate preflight passes.");
assert.equal(attackerInvoked, false, "A runner cannot supply or replace the host validation callback or repository.");
assert.deepEqual(validating.result, { ok: true, detail: "validated" });
const committedFile = join(validationFixture.path, "components/home/Hero.tsx");
const originalBytes = readFileSync(committedFile);
const gitBlob = execFileSync("git", ["-C", validationFixture.path, "show", `${validationRange.headSha}:components/home/Hero.tsx`]);
let receivedCommittedBytes = false;
const raceController = controller(authority, implementing.task!, [], {
  pullRequestTarget: trustedTargetFor(authority, validationRange.baseSha),
  validation: { repositoryPath: validationFixture.path, run: (_candidate, files) => {
    writeFileSync(committedFile, "temporary replacement");
    try {
      receivedCommittedBytes = files.length === 1 && files[0].path === "components/home/Hero.tsx"
        && Buffer.from(files[0].contentBase64, "base64").equals(gitBlob);
    } finally { writeFileSync(committedFile, originalBytes); }
    return { ok: receivedCommittedBytes, detail: "committed bytes checked" };
  } },
});
assert.equal(raceController.runCandidateValidation(implementing.task!.id, "runner-a").ok, true);
assert.equal(receivedCommittedBytes, true, "Validation must receive committed bytes even if the checkout changes temporarily.");
for (const invalidResult of [{ ok: false, detail: "failed" }, { ok: true, detail: "" }, undefined, Promise.resolve({ ok: true, detail: "late" })]) {
  const invalidController = controller(authority, implementing.task!, [], {
    pullRequestTarget: trustedTargetFor(authority, validationRange.baseSha),
    validation: { repositoryPath: validationFixture.path, run: () => invalidResult as ReturnType<HostValidation["run"]> },
  });
  assert.equal(invalidController.runCandidateValidation(implementing.task!.id, "runner-a").ok, false, "A failed, incomplete or asynchronous validation result must not be reported as passing.");
}
let revokedDuringValidation = false;
const revocationRecords = controllerRecords(authority, implementing.task!, [], { pullRequestTarget: trustedTargetFor(authority, validationRange.baseSha) });
const revokingController = createAuthorityController(authority.id, {
  ...revocationRecords,
  getAuthorityRecord: (id) => {
    const record = revocationRecords.getAuthorityRecord(id);
    return revokedDuringValidation && record ? { ...record, authority: { ...record.authority, state: "revoked", revokedAt: new Date().toISOString() } } : record;
  },
}, { repositoryPath: validationFixture.path, run: () => { revokedDuringValidation = true; return { ok: true, detail: "completed" }; } });
assert.equal(revokingController.runCandidateValidation(implementing.task!.id, "runner-a").ok, false, "Revocation during validation must invalidate its result.");

let leaseExpiredDuringValidation = false;
const leaseRecords = controllerRecords(authority, implementing.task!, [], { pullRequestTarget: trustedTargetFor(authority, validationRange.baseSha) });
const expiringController = createAuthorityController(authority.id, {
  ...leaseRecords,
  getTaskRecord: (authorityId, taskId) => {
    const record = leaseRecords.getTaskRecord(authorityId, taskId);
    return leaseExpiredDuringValidation && record?.task.lease
      ? { ...record, task: { ...record.task, lease: { ...record.task.lease, expiresAt: "2000-01-01T00:00:00.000Z" } } }
      : record;
  },
}, { repositoryPath: validationFixture.path, run: () => { leaseExpiredDuringValidation = true; return { ok: true, detail: "completed" }; } });
assert.equal(expiringController.runCandidateValidation(implementing.task!.id, "runner-a").ok, false, "An expired lease must invalidate validation.");

let targetChangedDuringValidation = false;
const targetRecords = controllerRecords(authority, implementing.task!, [], { pullRequestTarget: trustedTargetFor(authority, validationRange.baseSha) });
const changingTargetController = createAuthorityController(authority.id, {
  ...targetRecords,
  getPullRequestTarget: (id) => targetChangedDuringValidation ? trustedTargetFor(authority, validationRange.headSha) : targetRecords.getPullRequestTarget(id),
}, { repositoryPath: validationFixture.path, run: () => { targetChangedDuringValidation = true; return { ok: true, detail: "completed" }; } });
assert.equal(changingTargetController.runCandidateValidation(implementing.task!.id, "runner-a").ok, false, "A changed target must invalidate validation.");

const dirtyDuringValidation = controller(authority, implementing.task!, [], {
  pullRequestTarget: trustedTargetFor(authority, validationRange.baseSha),
  validation: { repositoryPath: validationFixture.path, run: () => {
    writeFileSync(join(validationFixture.path, "components/home/Hero.tsx"), "export const changedDuringValidation = true;\n");
    return { ok: true, detail: "completed" };
  } },
});
assert.equal(dirtyDuringValidation.runCandidateValidation(implementing.task!.id, "runner-a").ok, false, "A checkout modified during validation cannot produce a passing result.");
runGit(validationFixture.path, ["checkout", "--", "components/home/Hero.tsx"]);
const ready = leaseController.transitionTask(validating.task!.id, "ready-to-release", "runner-a");
assert.equal(ready.ok, true);
assert.equal(transitionFixture(authority, task(), "released").code, "invalid_transition");
assert.equal(transitionFixture(authority, task({ state: "authorised", implementerId: "runner-a", requestedActions: ["investigate", "validate", "prepare-pr"], lease: leased.task!.lease }), "implementing").code, "action_denied");
assert.equal(transitionFixture(authority, task({ state: "implementing", implementerId: "runner-a", requestedActions: ["investigate", "implement-in-branch", "prepare-pr"], lease: leased.task!.lease }), "validating").code, "action_denied");
assert.equal(transitionFixture(authority, task({ state: "authorised", implementerId: "runner-a", lease: { runnerId: "runner-a", acquiredAt: "2026-10-13T22:00:00.000Z", expiresAt: "2026-10-13T22:30:00.000Z" } }), "implementing").code, "lease_inactive");
assert.equal(transitionFixture(authority, task({ state: "blocked", requestedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"] })).code, "action_denied");
const retried = transitionFixture(authority, task({ state: "blocked", requestedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr", "retry-branch-failure"] }));
assert.equal(retried.ok, true);
assert.equal(retried.task?.attempts, 1, "Reauthorising a blocked task must consume a retry attempt.");
assert.equal(transitionFixture(authority, task({ state: "blocked", attempts: authority.maxAttemptsPerTask - 1, requestedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr", "retry-branch-failure"] })).code, "resource_limit_exceeded", "A retry must not enter an authorised state after exhausting its budget.");
assert.equal(leaseController.acquireTaskLease(ready.task!.id, "runner-b").code, "task_locked");

const parallelController = controller(authority, [
  task({ id: "task-ui-nav-spacing", state: "authorised" }),
  task({ id: "parallel-task", state: "authorised" }),
], []);
const firstParallelLease = parallelController.acquireTaskLease("task-ui-nav-spacing", "runner-a");
const secondParallelLease = parallelController.acquireTaskLease("parallel-task", "runner-b");
assert.equal(firstParallelLease.ok, true, "The first atomic lease claim may take the only authority slot.");
assert.equal(secondParallelLease.code, "resource_limit_exceeded", "A second independent lease claim must observe the controller-owned capacity claim.");

let authorityRacePersisted = false;
const authorityRevokedInsideClaim = { ...authority, state: "revoked" as const, revokedAt: now };
const authorityRaceTask = task({ state: "authorised" });
const authorityRaceController = createAuthorityController(authority.id, {
  ...controllerRecords(authority, authorityRaceTask, []),
  tryClaimTaskLease: (authorityId, taskId, _runnerId, guard) => {
    assert.equal(authorityId, authority.id);
    assert.equal(taskId, authorityRaceTask.id);
    const decision = guard(copyAuthority(authorityRevokedInsideClaim), copyTask(authorityRaceTask));
    if (!decision.ok) return decision;
    authorityRacePersisted = true;
    return { source: "authority-controller", recordedAt: now, task: copyTask(authorityRaceTask) };
  },
});
assert.equal(authorityRaceController.acquireTaskLease(authorityRaceTask.id, "runner-a").code, "authority_inactive", "A lease claim must re-check authority state inside its atomic write boundary.");
assert.equal(authorityRacePersisted, false, "A revoked authority must not persist a lease even when a stale controller read was active.");

const persistedBlockedTask = task({
  state: "blocked",
  attempts: authority.maxAttemptsPerTask - 1,
  requestedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr", "retry-branch-failure"],
  implementerId: "runner-a",
  lease: leased.task!.lease,
});
const persistedLeaseController = controller(authority, persistedBlockedTask, []);
const renewedPersistedLease = persistedLeaseController.acquireTaskLease(persistedBlockedTask.id, "runner-a");
assert.equal(renewedPersistedLease.code, "invalid_transition", "Blocked work must be reauthorised before a runner may hold a lease.");

const invalidBindingTask = task({ title: "Replace every public screen" });
const invalidBindingRecords = controllerRecords(authority, invalidBindingTask, []);
const invalidBindingController = createAuthorityController(authority.id, invalidBindingRecords);
assert.equal(invalidBindingController.transitionTask(invalidBindingTask.id, "authorised", "runner-a").code, "authority_scope_denied");
assert.equal(invalidBindingRecords.getTaskRecord(authority.id, invalidBindingTask.id)?.task.state, "proposed", "The atomic transition adapter must not persist a task that fails its authority binding.");

for (const state of ["proposed", "blocked", "released", "reverted"] as const) {
  const nonRunnableTask = task({ state });
  const nonRunnableRecords = controllerRecords(authority, nonRunnableTask, []);
  const nonRunnableController = createAuthorityController(authority.id, nonRunnableRecords);
  assert.equal(nonRunnableController.acquireTaskLease(nonRunnableTask.id, "runner-a").code, "invalid_transition", `A ${state} task must not consume a runner lease.`);
  assert.equal(nonRunnableRecords.getTaskRecord(authority.id, nonRunnableTask.id)?.task.lease, undefined, `A ${state} task must remain unleased after a rejected claim.`);
}
assert.equal(createAuthorityController(authority.id, {
  ...controllerRecords(authority, persistedBlockedTask, []),
  tryClaimTaskLease: () => {
    throw new Error("controller write unavailable");
  },
}).acquireTaskLease(persistedBlockedTask.id, "runner-a").code, "lease_inactive", "Lease acquisition must fail closed when the atomic controller operation is unavailable.");

const fixture = makeGitFixture("components/games/games-hub.tsx", "export const status = 'ready';\n");
const verifiedRange = inspectGitRange(fixture.path, fixture.baseSha, fixture.headSha);

const candidateTask = task({
  state: "ready-to-release",
  implementerId: ready.task!.implementerId,
  lease: ready.task!.lease,
  candidate: verifiedRange,
});
const eligible = assessFixture(authority, candidateTask, fixture);
assert.equal(eligible.pullRequestEligible, true);
assert.equal(eligible.requiresSeparateHumanMerge, true, "Eligibility alone must never merge a PR.");
const ownerAuthority: StandingAuthority = { ...authority, publishMode: "owner-exact-head" };
const withoutReview = trustedEvidenceFor(candidateTask, fixture.headSha).filter((item) => item.kind !== "independent-review");
const ownerPreparation = assessFixture(ownerAuthority, candidateTask, fixture, "runner-a", withoutReview);
assert.equal(ownerPreparation.pullRequestEligible, true, "Preparing a PR in owner mode must not require a second account.");
assert.equal(ownerPreparation.requiresOwnerAuthorization, true, "An explicit exact-head owner decision remains necessary.");
assert.equal(ownerPreparation.requiresSeparateHumanMerge, true, "Preparing a PR must not publish it.");
assert.equal(assessFixture(authority, candidateTask, fixture, "runner-a", withoutReview).pullRequestEligible, false,
  "Legacy independent-review authorities retain their existing requirement.");
assert.equal(transitionFixture({ ...authority, publishMode: "unknown" as StandingAuthority["publishMode"] }, task()).code, "authority_scope_denied");
assert.equal(assessFixture(authority, candidateTask, fixture, "runner-b").pullRequestEligible, false, "Only the runner that holds the lease can prepare the pull request.");
assert.equal(transitionFixture(authority, candidateTask, "released").code, "invalid_transition", "A trusted merged-pull-request receipt is required to record release.");
const invalidMergeReceipt = {
  repositoryRemote: authority.repositoryRemote,
  branch: authority.targetBranch,
  candidateBaseSha: fixture.baseSha,
  candidateHeadSha: fixture.headSha,
  mergeCommitSha: fixture.headSha,
  pullRequestNumber: 330,
  mergedAt: now,
  source: "untrusted-source" as "pull-request-provider",
};
assert.equal(controller(authority, candidateTask, [], { mergeReceipt: invalidMergeReceipt }).recordTrustedMerge(candidateTask.id).code, "release_denied");
const rejectedReceiptRecords = controllerRecords(authority, candidateTask, [], { mergeReceipt: invalidMergeReceipt });
assert.equal(createAuthorityController(authority.id, rejectedReceiptRecords).recordTrustedMerge(candidateTask.id).code, "release_denied");
assert.equal(rejectedReceiptRecords.getTaskRecord(authority.id, candidateTask.id)?.task.state, "ready-to-release", "A rejected receipt must not mark a task as released.");
const validMergeReceipt = {
  repositoryRemote: authority.repositoryRemote,
  branch: authority.targetBranch,
  candidateBaseSha: fixture.baseSha,
  candidateHeadSha: fixture.headSha,
  mergeCommitSha: fixture.headSha,
  pullRequestNumber: 330,
  mergedAt: now,
  source: "pull-request-provider",
} as const;
assert.equal(controller(ownerAuthority, candidateTask, [], { mergeReceipt: validMergeReceipt }).recordTrustedMerge(candidateTask.id).code, "release_denied",
  "An owner-mode PR must not be recorded as released before protected owner authorization is integrated.");
for (const badReceipt of [
  { ...validMergeReceipt, branch: "unexpected-branch" },
  { ...validMergeReceipt, repositoryRemote: "https://github.com/other/repository" },
  { ...validMergeReceipt, candidateBaseSha: "e".repeat(40) },
  { ...validMergeReceipt, candidateHeadSha: fixture.baseSha },
  { ...validMergeReceipt, mergeCommitSha: "not-a-commit" },
  { ...validMergeReceipt, pullRequestNumber: 0 },
  { ...validMergeReceipt, mergedAt: "not-a-date" },
]) {
  const guardedRecords = controllerRecords(authority, candidateTask, [], { mergeReceipt: badReceipt });
  assert.equal(createAuthorityController(authority.id, guardedRecords).recordTrustedMerge(candidateTask.id).code, "release_denied");
  assert.equal(guardedRecords.getTaskRecord(authority.id, candidateTask.id)?.task.state, "ready-to-release", "The guard must reject a mismatched provider receipt before persistence.");
}
const pausedMergeRecords = controllerRecords({ ...authority, state: "paused" }, candidateTask, [], { mergeReceipt: validMergeReceipt });
const pausedDuringMerge = createAuthorityController(authority.id, {
  ...pausedMergeRecords,
  // The initial read can race with a pause; the transaction must use the
  // current controller-owned authority rather than this stale snapshot.
  getAuthorityRecord: () => ({ source: "authority-controller", recordedAt: now, authority: copyAuthority(authority) }),
});
assert.equal(pausedDuringMerge.recordTrustedMerge(candidateTask.id).code, "authority_inactive");
assert.equal(pausedMergeRecords.getTaskRecord(authority.id, candidateTask.id)?.task.state, "ready-to-release", "An authority paused inside the write transaction must prevent the released transition.");
const mergeController = controller(authority, candidateTask, [], { mergeReceipt: validMergeReceipt });
const released = mergeController.recordTrustedMerge(candidateTask.id);
assert.equal(released.ok, true);
assert.equal(released.task?.state, "released");
assert.equal(mergeController.recordTrustedMerge(candidateTask.id).code, "invalid_transition", "A controller-owned merge record may only release the current ready task once.");

const expiredLeaseAssessment = assessFixture(authority, {
  ...candidateTask,
  lease: { ...candidateTask.lease!, expiresAt: "2026-10-13T22:30:00.000Z" },
}, fixture);
assert.equal(expiredLeaseAssessment.pullRequestEligible, false, "An expired lease must block pull-request eligibility.");

const staleChecks = assessFixture(authority, candidateTask, fixture, "runner-a", trustedEvidenceFor(candidateTask, fixture.baseSha));
assert.equal(staleChecks.pullRequestEligible, false);

const missingConfiguredAcceptance = assessFixture(authority, candidateTask, fixture, "runner-a", trustedEvidenceFor(candidateTask, fixture.headSha).filter((item) => item.kind !== "accessibility"));
assert.equal(missingConfiguredAcceptance.pullRequestEligible, false, "Every configured authority acceptance criterion must pass for the current candidate head.");

const mismatchedFiles = assessFixture(authority, {
  ...candidateTask,
  candidate: { ...candidateTask.candidate!, changedFiles: ["scripts/autodev/standing-authority.ts"] },
}, fixture);
assert.equal(mismatchedFiles.pullRequestEligible, false, "Candidate file lists must match the exact Git range.");

const protectedFixture = makeGitFixture("scripts/autodev/release-control.ts", "export const blocked = true;\n");
const protectedRange = inspectGitRange(protectedFixture.path, protectedFixture.baseSha, protectedFixture.headSha);
const protectedPath = assessFixture(authority, {
  ...candidateTask,
  candidate: protectedRange,
}, protectedFixture);
assert.equal(protectedPath.pullRequestEligible, false, "Protected paths must be rejected from the verified Git range.");

const executableTestAuthority: StandingAuthority = {
  ...authority,
  allowedSystems: ["tests"],
  approvedTasks: [{
    taskId: "task-test-runner-safety",
    title: "Validate a safe test helper",
    system: "tests",
    allowedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"],
  }],
};
const unsafeDeployCommand = ["npx", "wrangler", "pages", "deploy"].join(" ");
const executableTestFixture = makeGitFixture(
  "scripts/test-live-operation.ts",
  `import { execaCommand } from "execa";\nawait execaCommand('${unsafeDeployCommand}');\n`,
);
const executableTestRange = inspectGitRange(executableTestFixture.path, executableTestFixture.baseSha, executableTestFixture.headSha);
const executableTestTask = task({
  id: "task-test-runner-safety",
  title: "Validate a safe test helper",
  system: "tests",
  state: "ready-to-release",
  implementerId: ready.task!.implementerId,
  lease: ready.task!.lease,
  candidate: executableTestRange,
});
let unsafeValidationInvoked = false;
const unsafeValidation = controller(executableTestAuthority, {
  ...executableTestTask,
  state: "implementing",
}, [], {
  pullRequestTarget: trustedTargetFor(executableTestAuthority, executableTestRange.baseSha),
  validation: { repositoryPath: executableTestFixture.path, run: () => {
    unsafeValidationInvoked = true;
    return { ok: true, detail: "unsafe" };
  } },
}).runCandidateValidation(executableTestTask.id, "runner-a");
assert.equal(unsafeValidation.code, "release_denied", "Unsafe executable tests must be rejected before their validator runs.");
assert.equal(unsafeValidationInvoked, false, "The controller must not invoke candidate validation after an unsafe-test preflight failure.");
assert.equal(
  assessFixture(executableTestAuthority, executableTestTask, executableTestFixture).pullRequestEligible,
  false,
  "Executable tests that invoke production deployment commands must block autonomous release.",
);

const nestedExecutableTestFixture = makeGitFixture(
  "scripts/test-github-workflow-boundary/owner-console-preview.ts",
  "export const preview = 'manual-only';\n",
);
const nestedExecutableTestRange = inspectGitRange(nestedExecutableTestFixture.path, nestedExecutableTestFixture.baseSha, nestedExecutableTestFixture.headSha);
const nestedExecutableTestTask = {
  ...executableTestTask,
  candidate: nestedExecutableTestRange,
};
let nestedValidationInvoked = false;
const nestedValidation = controller(executableTestAuthority, {
  ...nestedExecutableTestTask,
  state: "implementing",
}, [], {
  pullRequestTarget: trustedTargetFor(executableTestAuthority, nestedExecutableTestRange.baseSha),
  validation: { repositoryPath: nestedExecutableTestFixture.path, run: () => {
    nestedValidationInvoked = true;
    return { ok: true, detail: "nested-unsafe" };
  } },
}).runCandidateValidation(nestedExecutableTestTask.id, "runner-a");
assert.equal(nestedValidation.code, "release_denied", "Nested executable test helpers must be rejected before their validator runs.");
assert.equal(nestedValidationInvoked, false, "The controller must not execute changed nested test helpers under standing authority.");
assert.equal(
  assessFixture(executableTestAuthority, nestedExecutableTestTask, nestedExecutableTestFixture).pullRequestEligible,
  false,
  "Nested executable test helpers must block autonomous release.",
);

const deletedProtectedFixture = makeDeletedProtectedFixture();
const deletedProtectedRange = inspectGitRange(deletedProtectedFixture.path, deletedProtectedFixture.baseSha, deletedProtectedFixture.headSha);
assert.ok(deletedProtectedRange.changedFiles.includes("scripts/autodev/release-control.ts"), "Deleted protected files must remain in the verified file set.");
const deletedProtected = assessFixture(authority, {
  ...candidateTask,
  candidate: deletedProtectedRange,
}, deletedProtectedFixture);
assert.equal(deletedProtected.pullRequestEligible, false, "Deleting a protected path must prevent pull-request eligibility.");

const renamedProtectedFixture = makeRenamedProtectedFixture();
const renamedProtectedRange = inspectGitRange(renamedProtectedFixture.path, renamedProtectedFixture.baseSha, renamedProtectedFixture.headSha);
assert.ok(renamedProtectedRange.changedFiles.includes("scripts/autodev/release-control.ts"), "The source path of a protected rename must remain in the verified file set.");
const renamedProtected = assessFixture(authority, {
  ...candidateTask,
  candidate: renamedProtectedRange,
}, renamedProtectedFixture);
assert.equal(renamedProtected.pullRequestEligible, false, "Renaming a protected path must prevent pull-request eligibility.");

const typeChangedProtectedFixture = makeTypeChangedProtectedFixture();
const typeChangedProtectedRange = inspectGitRange(typeChangedProtectedFixture.path, typeChangedProtectedFixture.baseSha, typeChangedProtectedFixture.headSha);
assert.ok(typeChangedProtectedRange.changedFiles.includes("scripts/autodev/release-control.ts"), "Type changes to protected files must remain in the verified file set.");
const typeChangedProtected = assessFixture(authority, {
  ...candidateTask,
  candidate: typeChangedProtectedRange,
}, typeChangedProtectedFixture);
assert.equal(typeChangedProtected.pullRequestEligible, false, "Changing a protected path into a symlink must prevent pull-request eligibility.");

const typeChangedUiFixture = makeTypeChangedUiFixture();
const typeChangedUiRange = inspectGitRange(typeChangedUiFixture.path, typeChangedUiFixture.baseSha, typeChangedUiFixture.headSha);
const typeChangedUi = assessFixture(authority, {
  ...candidateTask,
  candidate: typeChangedUiRange,
}, typeChangedUiFixture);
assert.equal(typeChangedUi.pullRequestEligible, false, "A non-regular UI Git entry must be rejected before content classification.");

const targetBypassFixture = makeTargetBypassFixture();
const targetBypassRange = inspectGitRange(targetBypassFixture.path, targetBypassFixture.untrustedBaseSha, targetBypassFixture.headSha);
const targetBypass = assessFixture(authority, {
  ...candidateTask,
  candidate: targetBypassRange,
}, targetBypassFixture);
assert.equal(targetBypass.pullRequestEligible, false, "The candidate base must match the trusted pull-request target tip.");

const replacementObjectFixture = makeReplacementObjectFixture();
const replacementObjectRange = inspectGitRange(replacementObjectFixture.path, replacementObjectFixture.baseSha, replacementObjectFixture.protectedHeadSha);
assert.equal(replacementObjectRange.headSha, replacementObjectFixture.protectedHeadSha, "Verified candidate identity must remain the requested protected commit.");
assert.ok(replacementObjectRange.changedFiles.includes("scripts/autodev/release-control.ts"), "Git replacement objects must not hide protected changed paths.");
assert.equal(assessFixture(authority, {
  ...candidateTask,
  candidate: replacementObjectRange,
}, replacementObjectFixture).pullRequestEligible, false, "A local replacement object must not turn a protected candidate into a low-risk release.");

const outOfScopeFixture = makeGitFixture("components/events/authority-note.tsx", "export const eventNote = 'scope';\n");
const outOfScopeRange = inspectGitRange(outOfScopeFixture.path, outOfScopeFixture.baseSha, outOfScopeFixture.headSha);
const outOfScope = assessFixture(authority, {
  ...candidateTask,
  candidate: outOfScopeRange,
}, outOfScopeFixture);
assert.equal(outOfScope.pullRequestEligible, false, "Every verified file must be within the authority scope.");
const broadAuthority = { ...authority, allowedSystems: [...authority.allowedSystems, "events" as const] };
const taskScopedAssessment = assessFixture(broadAuthority, { ...candidateTask, candidate: outOfScopeRange }, outOfScopeFixture);
assert.equal(taskScopedAssessment.pullRequestEligible, false, "A UI task cannot prepare an events candidate even when its broader authority permits events.");

const eventsAuthority: StandingAuthority = {
  ...authority,
  allowedSystems: ["events"],
  excludedSystems: [...authority.excludedSystems],
  approvedTasks: [{
    taskId: "task-events-page",
    title: "Tighten event lobby spacing",
    system: "events",
    allowedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"],
  }],
};
const browserFacingEventFixture = makeGitFixture("app/events/page.tsx", "export default function Page() { return <main>Events</main>; }\n");
const browserFacingEventRange = inspectGitRange(browserFacingEventFixture.path, browserFacingEventFixture.baseSha, browserFacingEventFixture.headSha);
const browserFacingEventTask = task({
  id: "task-events-page",
  title: "Tighten event lobby spacing",
  system: "events",
  requestedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"],
  state: "ready-to-release",
  implementerId: ready.task!.implementerId,
  lease: ready.task!.lease,
  candidate: browserFacingEventRange,
});
const missingBrowserQa = assessFixture(
  eventsAuthority,
  browserFacingEventTask,
  browserFacingEventFixture,
  "runner-a",
  trustedEvidenceFor(browserFacingEventTask, browserFacingEventRange.headSha).filter((item) => item.kind !== "browser-qa"),
);
assert.equal(missingBrowserQa.pullRequestEligible, false, "Every browser-facing route must retain current-head browser QA evidence regardless of its system classification.");

const removedAuthGuardFixture = makeAuthGuardRemovalFixture();
const removedAuthGuardRange = inspectGitRange(removedAuthGuardFixture.path, removedAuthGuardFixture.baseSha, removedAuthGuardFixture.headSha);
const removedAuthGuard = assessFixture(authority, {
  ...candidateTask,
  candidate: removedAuthGuardRange,
}, removedAuthGuardFixture);
assert.equal(removedAuthGuard.pullRequestEligible, false, "Removing protected behavior must retain the stricter base-content classification.");

const selfReviewed = assessFixture(authority, candidateTask, fixture, "runner-a", trustedEvidenceFor(candidateTask, fixture.headSha, "runner-a"));
assert.equal(selfReviewed.pullRequestEligible, false, "An implementer cannot supply its own independent review.");

const missingImplementer = assessFixture(authority, {
  ...candidateTask,
  implementerId: "",
}, fixture);
assert.equal(missingImplementer.pullRequestEligible, false, "Pull-request preparation requires a named implementation actor.");

const anonymousReview = assessFixture(authority, candidateTask, fixture, "runner-a", trustedEvidenceFor(candidateTask, fixture.headSha, ""));
assert.equal(anonymousReview.pullRequestEligible, false, "Pull-request preparation requires a named independent review actor.");

const missingPrAction = assessFixture(authority, {
  ...candidateTask,
  requestedActions: ["investigate", "implement-in-branch", "validate"],
}, fixture);
assert.equal(missingPrAction.pullRequestEligible, false, "A task must explicitly request pull-request preparation.");

const wrongRemote = assessFixture({ ...authority, repositoryRemote: "https://github.com/other/repository.git" }, candidateTask, fixture);
assert.equal(wrongRemote.pullRequestEligible, false, "The verified Git range must belong to the authority's approved repository.");

const credentialedRemote = "https://x-access-token:do-not-expose-this-token@github.com/rafaeldeak-lab/dzn-network.git";
runGit(fixture.path, ["remote", "set-url", "origin", credentialedRemote]);
const sanitizedRange = inspectGitRange(fixture.path, fixture.baseSha, fixture.headSha);
assert.equal(sanitizedRange.repositoryRemote, authority.repositoryRemote, "Credential-bearing HTTPS remotes must be normalized before they enter candidate metadata.");
const credentialedRemoteMismatch = assessFixture(authority, {
  ...candidateTask,
  candidate: {
    ...sanitizedRange,
    repositoryRemote: credentialedRemote,
  },
}, fixture);
assert.equal(credentialedRemoteMismatch.pullRequestEligible, false);
assert.equal(JSON.stringify(credentialedRemoteMismatch.details ?? {}).includes("do-not-expose-this-token"), false, "Denial details must not reflect credential-bearing remote URLs.");
const queryCredentialRemote = "https://github.com/rafaeldeak-lab/dzn-network.git?access_token=do-not-expose-query-token#secret-fragment";
runGit(fixture.path, ["remote", "set-url", "origin", queryCredentialRemote]);
const querySanitizedRange = inspectGitRange(fixture.path, fixture.baseSha, fixture.headSha);
assert.equal(querySanitizedRange.repositoryRemote, authority.repositoryRemote, "Query strings and fragments must be removed before remote metadata is retained.");
assert.equal(JSON.stringify(querySanitizedRange).includes("do-not-expose-query-token"), false, "Candidate metadata must never retain remote query credentials.");
assert.equal(JSON.stringify(querySanitizedRange).includes("secret-fragment"), false, "Candidate metadata must never retain remote fragments.");
const sshCredentialRemote = "ssh://deploy-secret@github.com/rafaeldeak-lab/dzn-network.git?access_token=do-not-expose-ssh-token#ssh-fragment";
runGit(fixture.path, ["remote", "set-url", "origin", sshCredentialRemote]);
const sshSanitizedRange = inspectGitRange(fixture.path, fixture.baseSha, fixture.headSha);
assert.equal(sshSanitizedRange.repositoryRemote, "ssh://github.com/rafaeldeak-lab/dzn-network.git", "SSH URL credentials, queries, and fragments must be removed before remote metadata is retained.");
assert.equal(JSON.stringify(sshSanitizedRange).includes("deploy-secret"), false, "Candidate metadata must never retain SSH user credentials.");
assert.equal(JSON.stringify(sshSanitizedRange).includes("do-not-expose-ssh-token"), false, "Candidate metadata must never retain SSH query credentials.");
const scpCredentialRemote = "deploy-secret@github.com:rafaeldeak-lab/dzn-network.git";
runGit(fixture.path, ["remote", "set-url", "origin", scpCredentialRemote]);
const scpSanitizedRange = inspectGitRange(fixture.path, fixture.baseSha, fixture.headSha);
assert.equal(scpSanitizedRange.repositoryRemote, "github.com:rafaeldeak-lab/dzn-network.git", "SCP-style remote user credentials must be removed before remote metadata is retained.");
assert.equal(JSON.stringify(scpSanitizedRange).includes("deploy-secret"), false, "Candidate metadata must never retain SCP-style remote credentials.");
runGit(fixture.path, ["remote", "set-url", "origin", authority.repositoryRemote]);

const failedEvidence = assessFixture(authority, candidateTask, fixture, "runner-a", [
  ...trustedEvidenceFor(candidateTask, fixture.headSha),
  trustedEvidenceReceipt(candidateTask, { kind: "tests", status: "fail", candidateHead: fixture.headSha, detail: "A later verification failed." }),
]);
assert.equal(failedEvidence.pullRequestEligible, false, "A current-head failed verification must block pull-request eligibility.");

const untrustedEvidence = assessFixture(authority, candidateTask, fixture, "runner-a", trustedEvidenceFor(candidateTask, fixture.headSha).map((item) => ({ ...item, source: "untrusted-runner" as "authority-controller" })));
assert.equal(untrustedEvidence.pullRequestEligible, false, "Self-reported evidence must not satisfy controller-owned release evidence requirements.");

const staleBaseEvidence = assessFixture(authority, candidateTask, fixture, "runner-a", trustedEvidenceFor(candidateTask, fixture.headSha)
  .map((item) => ({ ...item, candidateBase: "0".repeat(40) })));
assert.equal(staleBaseEvidence.pullRequestEligible, false, "Evidence for the same head against a different base must not be reused.");
const staleDiffEvidence = assessFixture(authority, candidateTask, fixture, "runner-a", trustedEvidenceFor(candidateTask, fixture.headSha)
  .map((item) => ({ ...item, candidateDiffSha256: "0".repeat(64) })));
assert.equal(staleDiffEvidence.pullRequestEligible, false, "Evidence must match the independently verified diff, not just the head.");
const staleReview = assessFixture(authority, candidateTask, fixture, "runner-a", trustedEvidenceFor(candidateTask, fixture.headSha)
  .map((item) => item.kind === "independent-review" ? { ...item, candidateBase: "0".repeat(40) } : item));
assert.equal(staleReview.pullRequestEligible, false, "Current tests and preview cannot make a stale independent review valid.");
const legacyEvidence = assessFixture(authority, candidateTask, fixture, "runner-a", trustedEvidenceFor(candidateTask, fixture.headSha)
  .map((item) => ({ ...item, candidateBase: undefined, candidateDiffSha256: undefined }) as unknown as TrustedEvidenceReceipt));
assert.equal(legacyEvidence.pullRequestEligible, false, "Old receipts without the full candidate binding must fail closed.");

const unavailableControllerRecord = createAuthorityController(authority.id, {
  getAuthorityRecord: (authorityId) => authorityId === authority.id
    ? { source: "authority-controller", recordedAt: now, authority: copyAuthority(authority) }
    : undefined,
  getTaskRecord: () => {
    throw new Error("controller record unavailable");
  },
  getPullRequestTarget: () => trustedTargetFor(authority, fixture.baseSha),
  getEvidenceReceipts: () => [],
  tryClaimTaskLease: () => ({ ok: false, code: "lease_inactive", message: "unavailable" }),
  tryTransitionTask: () => ({ ok: false, code: "invalid_transition", message: "unavailable" }),
  tryRecordMergedPullRequest: () => ({ ok: false, code: "release_denied", message: "unavailable" }),
}, { repositoryPath: fixture.path, run: () => ({ ok: true, detail: "unused" }) }).assessLowRiskPullRequest(candidateTask.id, "runner-a");
assert.equal(unavailableControllerRecord.pullRequestEligible, false, "An unavailable controller record must fail closed.");

const unavailableTargetProvider = controller(authority, candidateTask, trustedEvidenceFor(candidateTask, fixture.headSha), { validation: { repositoryPath: fixture.path, run: () => ({ ok: true, detail: "unused" }) } })
  .assessLowRiskPullRequest(candidateTask.id, "runner-a");
assert.equal(unavailableTargetProvider.pullRequestEligible, false, "Pull-request eligibility must fail closed when the controller-owned target provider is unavailable.");
const unavailableRepository = controller(authority, candidateTask, trustedEvidenceFor(candidateTask, fixture.headSha), { pullRequestTarget: trustedTargetFor(authority, fixture.baseSha) })
  .assessLowRiskPullRequest(candidateTask.id, "runner-a");
assert.equal(unavailableRepository.pullRequestEligible, false, "Pull-request eligibility must fail closed without a host-owned repository.");
const trustedAssessment = controller(authority, candidateTask, trustedEvidenceFor(candidateTask, fixture.headSha), {
  pullRequestTarget: trustedTargetFor(authority, fixture.baseSha), validation: { repositoryPath: fixture.path, run: () => ({ ok: true, detail: "unused" }) },
});
const attemptedRedirect = Reflect.apply(trustedAssessment.assessLowRiskPullRequest, trustedAssessment, [candidateTask.id, "runner-a", "untrusted-path"]);
assert.equal(attemptedRedirect.pullRequestEligible, true, "Extra runner arguments cannot replace the host-owned assessment repository.");

const unreadableBlobFixture = makeGitFixture("components/games/large-controller-note.tsx", `export const note = \"${"a".repeat(1_100_000)}\";\n`);
const unreadableBlobRange = inspectGitRange(unreadableBlobFixture.path, unreadableBlobFixture.baseSha, unreadableBlobFixture.headSha);
const unreadableBlob = assessFixture(authority, { ...candidateTask, candidate: unreadableBlobRange }, unreadableBlobFixture);
assert.equal(unreadableBlob.pullRequestEligible, false, "A changed blob that cannot be fully classified must fail closed.");

const regression = assessPostMergeHealth(authority, candidateTask, "fail", "Production health check regressed.");
assert.equal(regression.shouldPauseFurtherWork, true);
assert.equal(assessPostMergeHealth(authority, candidateTask, "pass", "Health check passed.").shouldPauseFurtherWork, false);

rmSync(fixture.path, { force: true, recursive: true });
rmSync(validationFixture.path, { force: true, recursive: true });
rmSync(protectedFixture.path, { force: true, recursive: true });
rmSync(executableTestFixture.path, { force: true, recursive: true });
rmSync(nestedExecutableTestFixture.path, { force: true, recursive: true });
rmSync(outOfScopeFixture.path, { force: true, recursive: true });
rmSync(browserFacingEventFixture.path, { force: true, recursive: true });
rmSync(deletedProtectedFixture.path, { force: true, recursive: true });
rmSync(renamedProtectedFixture.path, { force: true, recursive: true });
rmSync(typeChangedProtectedFixture.path, { force: true, recursive: true });
rmSync(typeChangedUiFixture.path, { force: true, recursive: true });
rmSync(targetBypassFixture.path, { force: true, recursive: true });
rmSync(replacementObjectFixture.path, { force: true, recursive: true });
rmSync(removedAuthGuardFixture.path, { force: true, recursive: true });
rmSync(unreadableBlobFixture.path, { force: true, recursive: true });

console.log("AutoDev standing-authority controller tests passed.");

function makeGitFixture(file: string, changedContent: string) {
  const path = mkdtempSync(join(tmpdir(), "dzn-standing-authority-"));
  mkdirSync(join(path, file, ".."), { recursive: true });
  runGit(path, ["init", "--quiet"]);
  runGit(path, ["config", "user.email", "dzn-tests@example.invalid"]);
  runGit(path, ["config", "user.name", "DZN Tests"]);
  runGit(path, ["remote", "add", "origin", "https://github.com/rafaeldeak-lab/dzn-network.git"]);
  writeFileSync(join(path, file), "export const baseline = true;\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "baseline"]);
  const baseSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["update-ref", "refs/remotes/origin/main", baseSha]);
  writeFileSync(join(path, file), changedContent);
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "candidate"]);
  return { path, baseSha, headSha: runGit(path, ["rev-parse", "HEAD"]) };
}

function makeDeletedProtectedFixture() {
  const path = makeFixtureRepository();
  writeFileSync(join(path, "components/games/games-hub.tsx"), "export const baseline = true;\n");
  writeFileSync(join(path, "scripts/autodev/release-control.ts"), "export const release = true;\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "baseline"]);
  const baseSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["update-ref", "refs/remotes/origin/main", baseSha]);
  writeFileSync(join(path, "components/games/games-hub.tsx"), "export const status = 'ready';\n");
  rmSync(join(path, "scripts/autodev/release-control.ts"));
  runGit(path, ["add", "-A"]);
  runGit(path, ["commit", "--quiet", "-m", "delete protected control"]);
  return { path, baseSha, headSha: runGit(path, ["rev-parse", "HEAD"]) };
}

function makeRenamedProtectedFixture() {
  const path = makeFixtureRepository();
  writeFileSync(join(path, "scripts/autodev/release-control.ts"), "export const release = true;\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "baseline"]);
  const baseSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["update-ref", "refs/remotes/origin/main", baseSha]);
  mkdirSync(join(path, "components/games"), { recursive: true });
  runGit(path, ["mv", "scripts/autodev/release-control.ts", "components/games/release-control.ts"]);
  runGit(path, ["commit", "--quiet", "-m", "rename protected control"]);
  return { path, baseSha, headSha: runGit(path, ["rev-parse", "HEAD"]) };
}

function makeTypeChangedProtectedFixture() {
  const path = makeFixtureRepository();
  writeFileSync(join(path, "scripts/autodev/release-control.ts"), "export const release = true;\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "baseline"]);
  const baseSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["update-ref", "refs/remotes/origin/main", baseSha]);
  writeFileSync(join(path, "symlink-target"), "scripts/autodev/unsafe-target.ts\n");
  const symlinkBlob = runGit(path, ["hash-object", "-w", "symlink-target"]);
  runGit(path, ["update-index", "--add", "--cacheinfo", `120000,${symlinkBlob},scripts/autodev/release-control.ts`]);
  runGit(path, ["commit", "--quiet", "-m", "type change protected control"]);
  return { path, baseSha, headSha: runGit(path, ["rev-parse", "HEAD"]) };
}

function makeTypeChangedUiFixture() {
  const path = makeFixtureRepository();
  writeFileSync(join(path, "components/games/games-hub.tsx"), "export const game = true;\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "baseline"]);
  const baseSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["update-ref", "refs/remotes/origin/main", baseSha]);
  writeFileSync(join(path, "symlink-target"), "components/games/unsafe-target.tsx\n");
  const symlinkBlob = runGit(path, ["hash-object", "-w", "symlink-target"]);
  runGit(path, ["update-index", "--add", "--cacheinfo", `120000,${symlinkBlob},components/games/games-hub.tsx`]);
  runGit(path, ["commit", "--quiet", "-m", "type change ui file"]);
  return { path, baseSha, headSha: runGit(path, ["rev-parse", "HEAD"]) };
}

function makeTargetBypassFixture() {
  const path = makeFixtureRepository();
  writeFileSync(join(path, "components/games/games-hub.tsx"), "export const baseline = true;\n");
  writeFileSync(join(path, "scripts/autodev/release-control.ts"), "export const release = true;\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "target baseline"]);
  const trustedBaseSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["update-ref", "refs/remotes/origin/main", trustedBaseSha]);
  writeFileSync(join(path, "scripts/autodev/release-control.ts"), "export const release = false;\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "protected intermediate change"]);
  const untrustedBaseSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["update-ref", "refs/remotes/origin/main", untrustedBaseSha]);
  writeFileSync(join(path, "components/games/games-hub.tsx"), "export const status = 'ready';\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "allowed-looking change"]);
  return { path, baseSha: trustedBaseSha, untrustedBaseSha, headSha: runGit(path, ["rev-parse", "HEAD"]) };
}

function makeReplacementObjectFixture() {
  const path = makeFixtureRepository();
  writeFileSync(join(path, "components/games/games-hub.tsx"), "export const baseline = true;\n");
  writeFileSync(join(path, "scripts/autodev/release-control.ts"), "export const release = true;\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "baseline"]);
  const baseSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["update-ref", "refs/remotes/origin/main", baseSha]);

  writeFileSync(join(path, "scripts/autodev/release-control.ts"), "export const release = false;\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "protected candidate"]);
  const protectedHeadSha = runGit(path, ["rev-parse", "HEAD"]);

  runGit(path, ["checkout", "--quiet", "--detach", baseSha]);
  writeFileSync(join(path, "components/games/games-hub.tsx"), "export const status = 'ready';\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "benign replacement"]);
  const benignHeadSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["replace", protectedHeadSha, benignHeadSha]);

  return { path, baseSha, protectedHeadSha };
}

function makeAuthGuardRemovalFixture() {
  const path = makeFixtureRepository();
  mkdirSync(join(path, "components/profile"), { recursive: true });
  writeFileSync(join(path, "components/profile/card.tsx"), "export function Card() { return useAuth().user.name; }\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "auth-protected baseline"]);
  const baseSha = runGit(path, ["rev-parse", "HEAD"]);
  runGit(path, ["update-ref", "refs/remotes/origin/main", baseSha]);
  writeFileSync(join(path, "components/profile/card.tsx"), "export function Card() { return 'public'; }\n");
  runGit(path, ["add", "."]);
  runGit(path, ["commit", "--quiet", "-m", "remove auth guard"]);
  return { path, baseSha, headSha: runGit(path, ["rev-parse", "HEAD"]) };
}

function assessFixture(authorityArg: StandingAuthority, taskArg: AuthorityTask, fixtureArg: { path: string; baseSha: string }, actingRunnerId = "runner-a", evidence = trustedEvidenceFor(taskArg, taskArg.candidate?.headSha ?? "")) {
  return controller(authorityArg, taskArg, evidence, {
    pullRequestTarget: trustedTargetFor(authorityArg, fixtureArg.baseSha),
    validation: { repositoryPath: fixtureArg.path, run: () => ({ ok: true, detail: "unused" }) },
  }).assessLowRiskPullRequest(taskArg.id, actingRunnerId);
}

function transitionFixture(authorityArg: StandingAuthority, taskArg: AuthorityTask, nextState: AuthorityTaskState = "authorised", runnerId = "runner-a") {
  return controller(authorityArg, taskArg, []).transitionTask(taskArg.id, nextState, runnerId);
}

function controller(
  authorityArg: StandingAuthority,
  taskOrTasks: AuthorityTask | AuthorityTask[],
  evidence: TrustedEvidenceReceipt[],
  options: { mergeReceipt?: TrustedMergedPullRequestReceipt; pullRequestTarget?: TrustedPullRequestTarget; validation?: HostValidation } = {},
) {
  return createAuthorityController(authorityArg.id, controllerRecords(authorityArg, taskOrTasks, evidence, options), options.validation);
}

function controllerRecords(
  authorityArg: StandingAuthority,
  taskOrTasks: AuthorityTask | AuthorityTask[],
  evidence: TrustedEvidenceReceipt[],
  options: { mergeReceipt?: TrustedMergedPullRequestReceipt; pullRequestTarget?: TrustedPullRequestTarget } = {},
): AuthorityControllerRecords {
  const tasks = new Map((Array.isArray(taskOrTasks) ? taskOrTasks : [taskOrTasks]).map((item) => [item.id, copyTask(item)]));

  return {
    getAuthorityRecord: (authorityId) => authorityId === authorityArg.id
      ? { source: "authority-controller", recordedAt: now, authority: copyAuthority(authorityArg) }
      : undefined,
    getTaskRecord: (authorityId, taskId) => authorityId === authorityArg.id && tasks.has(taskId)
      ? { source: "authority-controller", recordedAt: now, task: copyTask(tasks.get(taskId)!) }
      : undefined,
    getPullRequestTarget: (authorityId) => authorityId === authorityArg.id && options.pullRequestTarget
      ? { ...options.pullRequestTarget }
      : undefined,
    getEvidenceReceipts: (authorityId, taskId, candidate) => authorityId === authorityArg.id && tasks.get(taskId)?.candidate?.headSha === candidate.headSha
      ? evidence
      : [],
    tryClaimTaskLease: (authorityId, taskId, runnerId, guard) => {
      const current = tasks.get(taskId);
      if (authorityId !== authorityArg.id || !current) {
        return { ok: false, code: "lease_inactive", message: "No controller-owned task record is available for the lease claim." };
      }

      const guardDecision = guard(copyAuthority(authorityArg), copyTask(current));
      if (!guardDecision.ok) return guardDecision;

      const timestamp = new Date().toISOString();
      const currentNow = new Date(timestamp).getTime();
      const activeLease = current.lease;
      if (current.implementerId && current.implementerId !== runnerId) {
        return { ok: false, code: "task_locked", message: "Task implementation is already bound to another runner." };
      }
      if (activeLease) {
        const expiresAt = new Date(activeLease.expiresAt).getTime();
        const runtimeDeadline = new Date(activeLease.runtimeDeadline ?? activeLease.expiresAt).getTime();
        if (!Number.isFinite(expiresAt) || !Number.isFinite(runtimeDeadline) || expiresAt <= currentNow || runtimeDeadline <= currentNow) {
          return { ok: false, code: "lease_inactive", message: "The persisted lease is no longer live." };
        }
        if (activeLease.runnerId !== runnerId) {
          return { ok: false, code: "task_locked", message: "Task is already leased by another runner." };
        }
      }

      const occupiedSlots = Array.from(tasks.values()).filter((item) => {
        if (item.id === taskId || item.authorityId !== authorityArg.id || !item.lease) return false;
        const expiresAt = new Date(item.lease.expiresAt).getTime();
        const runtimeDeadline = new Date(item.lease.runtimeDeadline ?? item.lease.expiresAt).getTime();
        return !Number.isFinite(expiresAt) || !Number.isFinite(runtimeDeadline) || (expiresAt > currentNow && runtimeDeadline > currentNow);
      });
      if (occupiedSlots.length >= authorityArg.maxConcurrentTasks) {
        return { ok: false, code: "resource_limit_exceeded", message: "Authority concurrency limit has been reached." };
      }

      const runtimeDeadline = activeLease?.runtimeDeadline ?? new Date(currentNow + authorityArg.maxRuntimeMinutes * 60_000).toISOString();
      const claimed = {
        ...copyTask(current),
        implementerId: current.implementerId || runnerId,
        lease: {
          runnerId,
          acquiredAt: activeLease?.acquiredAt ?? timestamp,
          expiresAt: runtimeDeadline,
          runtimeDeadline,
        },
        updatedAt: timestamp,
      };
      tasks.set(taskId, claimed);
      return { source: "authority-controller" as const, recordedAt: timestamp, task: copyTask(claimed) };
    },
    tryTransitionTask: (authorityId, taskId, nextState, runnerId, guard) => {
      const current = tasks.get(taskId);
      if (authorityId !== authorityArg.id || !current) {
        return { ok: false, code: "invalid_transition", message: "No controller-owned task record is available for the transition." };
      }
      const guardDecision = guard(copyAuthority(authorityArg), copyTask(current));
      if (!guardDecision.ok) return guardDecision;
      const result = transitionStoredTask(authorityArg, current, nextState, runnerId);
      if (!result.ok || !result.task) return result;
      tasks.set(taskId, copyTask(result.task));
      return { source: "authority-controller" as const, recordedAt: result.task.updatedAt, task: copyTask(result.task) };
    },
    tryRecordMergedPullRequest: (authorityId, taskId, guard) => {
      const current = tasks.get(taskId);
      const receipt = options.mergeReceipt;
      if (authorityId !== authorityArg.id || !current || !receipt) {
        return { ok: false, code: "release_denied", message: "No controller-owned provider merge receipt is available." };
      }
      const guardDecision = guard(copyAuthority(authorityArg), copyTask(current), { ...receipt });
      if (!guardDecision.ok) return guardDecision;
      // The fake deliberately relies on the guard for these checks, so tests
      // fail if the controller stops checking current authority or receipt.
      const released = {
        ...copyTask(current),
        state: "released" as const,
        lease: undefined,
        updatedAt: receipt.mergedAt,
      };
      tasks.set(taskId, released);
      return {
        source: "authority-controller" as const,
        recordedAt: receipt.mergedAt,
        task: copyTask(released),
        receipt,
      };
    },
  };
}

function transitionStoredTask(authorityArg: StandingAuthority, current: AuthorityTask, nextState: AuthorityTaskState, runnerId: string): AuthorityDecision & { task?: AuthorityTask } {
  const allowedTransitions: Record<AuthorityTaskState, AuthorityTaskState[]> = {
    proposed: ["authorised", "blocked"],
    authorised: ["implementing", "blocked"],
    implementing: ["validating", "blocked"],
    validating: ["ready-to-release", "blocked"],
    "ready-to-release": ["blocked"],
    released: ["reverted"],
    blocked: ["authorised"],
    reverted: [],
  };
  if (!allowedTransitions[current.state].includes(nextState)) {
    return { ok: false, code: "invalid_transition", message: "Task state transition is not allowed." };
  }
  const nowValue = new Date();
  const requiresLease = nextState === "implementing" || nextState === "validating" || nextState === "ready-to-release";
  if (requiresLease) {
    const lease = current.lease;
    const expiresAt = lease ? new Date(lease.expiresAt).getTime() : Number.NaN;
    const deadline = lease ? new Date(lease.runtimeDeadline ?? lease.expiresAt).getTime() : Number.NaN;
    if (!lease || !Number.isFinite(expiresAt) || !Number.isFinite(deadline) || expiresAt <= nowValue.getTime() || deadline <= nowValue.getTime()) {
      return { ok: false, code: "lease_inactive", message: "Task must retain a live lease before it can continue." };
    }
    if (lease.runnerId !== runnerId) return { ok: false, code: "task_locked", message: "Only the current lease holder can advance the task." };
  }
  const requiredAction = current.state === "blocked" && nextState === "authorised"
    ? "retry-branch-failure"
    : nextState === "implementing"
      ? "implement-in-branch"
      : nextState === "validating"
        ? "validate"
        : nextState === "ready-to-release"
          ? "prepare-pr"
          : undefined;
  if (requiredAction && !current.requestedActions.includes(requiredAction)) {
    return { ok: false, code: "action_denied", message: "Task did not request the action required for this state transition." };
  }
  const attempts = current.state === "blocked" && nextState === "authorised" ? current.attempts + 1 : current.attempts;
  if (attempts >= authorityArg.maxAttemptsPerTask) {
    return { ok: false, code: "resource_limit_exceeded", message: "Retry would exceed the approved attempt limit." };
  }
  return {
    ok: true,
    code: "allowed",
    message: `Task transitioned to ${nextState}.`,
    task: {
      ...copyTask(current),
      state: nextState,
      attempts,
      updatedAt: nowValue.toISOString(),
    },
  };
}

function copyTask(taskArg: AuthorityTask): AuthorityTask {
  return {
    ...taskArg,
    requestedActions: [...taskArg.requestedActions],
    lease: taskArg.lease ? { ...taskArg.lease } : undefined,
    candidate: taskArg.candidate
      ? { ...taskArg.candidate, changedFiles: [...taskArg.candidate.changedFiles] }
      : undefined,
  };
}

function copyAuthority(authorityArg: StandingAuthority): StandingAuthority {
  return {
    ...authorityArg,
    allowedSystems: [...authorityArg.allowedSystems],
    excludedSystems: [...authorityArg.excludedSystems],
    allowedActions: [...authorityArg.allowedActions],
    approvedTasks: authorityArg.approvedTasks.map((binding) => ({ ...binding, allowedActions: [...binding.allowedActions] })),
    acceptanceCriteria: authorityArg.acceptanceCriteria.map((criterion) => ({ ...criterion })),
  };
}

function trustedEvidenceFor(taskArg: AuthorityTask, candidateHead: string, independentActorId = "release-reviewer-b") {
  return [
    trustedEvidenceReceipt(taskArg, { kind: "scope", status: "pass", candidateHead, detail: "Classifier records UI-only low risk." }),
    trustedEvidenceReceipt(taskArg, { kind: "tests", status: "pass", candidateHead, detail: "Targeted tests passed." }),
    trustedEvidenceReceipt(taskArg, { kind: "preview", status: "pass", candidateHead, detail: "Preview deployment passed." }),
    trustedEvidenceReceipt(taskArg, { kind: "browser-qa", status: "pass", candidateHead, detail: "Desktop and mobile QA passed." }),
    trustedEvidenceReceipt(taskArg, { kind: "independent-review", status: "pass", candidateHead, independent: true, actorId: independentActorId, detail: "Independent review found no issues." }),
    trustedEvidenceReceipt(taskArg, { kind: "accessibility", status: "pass", candidateHead, detail: "Keyboard and contrast checks passed." }),
  ];
}

function trustedEvidenceReceipt(taskArg: AuthorityTask, evidence: Omit<TrustedEvidenceReceipt, "authorityId" | "taskId" | "candidateBase" | "candidateDiffSha256" | "recordedAt" | "source">): TrustedEvidenceReceipt {
  return {
    ...evidence,
    authorityId: authority.id,
    taskId: taskArg.id,
    candidateBase: taskArg.candidate?.baseSha ?? "",
    candidateDiffSha256: taskArg.candidate?.diffSha256 ?? "",
    recordedAt: now,
    source: "authority-controller",
  };
}

function trustedTargetFor(authorityArg: StandingAuthority, headSha: string): TrustedPullRequestTarget {
  return {
    repositoryRemote: authorityArg.repositoryRemote,
    branch: authorityArg.targetBranch,
    headSha,
    source: "pull-request-provider",
  };
}

function makeFixtureRepository() {
  const path = mkdtempSync(join(tmpdir(), "dzn-standing-authority-"));
  mkdirSync(join(path, "components/games"), { recursive: true });
  mkdirSync(join(path, "scripts/autodev"), { recursive: true });
  runGit(path, ["init", "--quiet"]);
  runGit(path, ["config", "user.email", "dzn-tests@example.invalid"]);
  runGit(path, ["config", "user.name", "DZN Tests"]);
  runGit(path, ["remote", "add", "origin", "https://github.com/rafaeldeak-lab/dzn-network.git"]);
  return path;
}

function runGit(repositoryPath: string, args: string[]) {
  return execFileSync("git", ["-C", repositoryPath, ...args], { encoding: "utf8" }).trim();
}
