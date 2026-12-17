import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuthorityController, type AuthorityTask, type StandingAuthority } from "./autodev/standing-authority";
import { openAuthorityRecordStore } from "./autodev/authority-record-store";

const now = new Date().toISOString();
const authority: StandingAuthority = {
  id: "authority", approvedGoal: "Test bounded UI changes", state: "active",
  repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git", targetBranch: "main",
  allowedSystems: ["ui"], excludedSystems: ["billing", "release"],
  allowedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr", "retry-branch-failure"],
  policyVersion: "test-v1", maxConcurrentTasks: 1, maxAttemptsPerTask: 3, maxRuntimeMinutes: 5,
  maxChangedFiles: 5, subscriptionOnly: true, maxExtraMonthlySpendUsd: 0,
  approvedTasks: ["one", "two"].map((taskId) => ({ taskId, title: `UI task ${taskId}`, system: "ui", allowedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"] })),
  acceptanceCriteria: [{ id: "test", description: "Checks pass" }], approvedAt: now,
};
function makeTask(id: string): AuthorityTask {
  return { id, authorityId: authority.id, title: `UI task ${id}`, system: "ui", requestedActions: ["investigate", "implement-in-branch", "validate", "prepare-pr"],
    state: "proposed", attempts: 0, createdAt: now, updatedAt: now, implementerId: "" };
}

async function main() {
  if (process.argv[2] === "initialise") {
    const store = openAuthorityRecordStore(process.argv[3]);
    try {
      store.initialiseTask({ ...makeTask(process.argv[4]), title: "Shared concurrent task" });
      process.stdout.write(JSON.stringify({ created: true }));
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("equivalent task")) throw error;
      process.stdout.write(JSON.stringify({ created: false }));
    } finally { store.close(); }
    return;
  }
  if (process.argv[2] === "claim") {
    const store = openAuthorityRecordStore(process.argv[3]);
    const result = createAuthorityController(authority.id, store.records).acquireTaskLease(process.argv[4], process.argv[5]);
    process.stdout.write(JSON.stringify({ ok: result.ok, code: result.code }));
    store.close(); return;
  }
  const directory = mkdtempSync(join(tmpdir(), "dzn-authority-records-"));
  const path = join(directory, "test.sqlite");
  try {
    let store = openAuthorityRecordStore(path);
    store.initialiseAuthority(authority);
    store.initialiseTask(makeTask("one"));
    store.initialiseTask(makeTask("two"));
    store.initialiseAuthority({ ...authority, id: "legacy" });
    const acquiredAt = new Date(Date.now() - 4 * 60_000).toISOString();
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    store.initialiseTask({ ...makeTask("one"), authorityId: "legacy", state: "authorised", implementerId: "first", lease: { runnerId: "first", acquiredAt, expiresAt } });
    const renewed = createAuthorityController("legacy", store.records).acquireTaskLease("one", "first");
    assert.equal(renewed.ok, true);
    assert.equal(renewed.task?.lease?.runtimeDeadline, new Date(Date.parse(acquiredAt) + 5 * 60_000).toISOString(), "Legacy renewal must use the original acquisition time.");

    assert.throws(() => store.initialiseTask({ ...makeTask("duplicate"), title: "  ui   TASK one  " }), /equivalent task/, "Equivalent tasks cannot be queued twice under the same authority.");
    assert.equal(store.records.getTaskRecord(authority.id, "duplicate"), undefined, "A duplicate cannot be persisted.");
    store.initialiseAuthority({ ...authority, id: "another-authority" });
    store.initialiseTask({ ...makeTask("other-scope"), authorityId: "another-authority", title: "UI task one" });
    assert.ok(store.records.getTaskRecord("another-authority", "other-scope"), "A separate authority can have its own task with the same title.");
    store.initialiseAuthority({ ...authority, id: "invalid-limit", maxAttemptsPerTask: 0 });
    store.initialiseTask({ ...makeTask("one"), authorityId: "invalid-limit" });
    assert.equal(createAuthorityController("invalid-limit", store.records).transitionTask("one", "authorised", "first").code, "resource_limit_exceeded");
    assert.equal(store.records.getTaskRecord("invalid-limit", "one")?.task.state, "proposed", "Invalid limits must not persist a state change.");
    store.initialiseAuthority({ ...authority, id: "invalid-attempts" });
    store.initialiseTask({ ...makeTask("one"), authorityId: "invalid-attempts", attempts: -1 });
    assert.equal(createAuthorityController("invalid-attempts", store.records).transitionTask("one", "authorised", "first").code, "resource_limit_exceeded");
    assert.equal(store.records.getTaskRecord("invalid-attempts", "one")?.task.state, "proposed", "Invalid attempts must not persist a state change.");
    assert.throws(() => store.initialiseAuthority(authority), "An authority cannot silently overwrite its original grant.");
    let controller = createAuthorityController(authority.id, store.records);
    assert.equal(controller.transitionTask("one", "authorised", "first").ok, true);
    assert.equal(controller.transitionTask("two", "authorised", "second").ok, true);
    assert.equal(controller.acquireTaskLease("one", "  ").code, "task_locked");
    assert.equal(store.records.getTaskRecord(authority.id, "one")?.task.lease, undefined, "A rejected runner ID must not consume capacity.");
    store.close();
    store = openAuthorityRecordStore(path);
    assert.equal(store.records.getTaskRecord(authority.id, "one")?.task.state, "authorised", "Task state survives a restart.");
    store.close();

    function initialise(taskId: string) {
      return new Promise<{ created: boolean }>((resolve, reject) => {
        const child = spawn(process.execPath, ["--import", "tsx", __filename, "initialise", path, taskId], { stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "", stderr = "";
        child.stdout.on("data", (chunk) => { stdout += String(chunk); });
        child.stderr.on("data", (chunk) => { stderr += String(chunk); });
        child.on("error", reject);
        child.on("close", (code) => { if (code !== 0) reject(new Error(stderr)); else resolve(JSON.parse(stdout)); });
      });
    }
    const duplicateRace = await Promise.all([initialise("race-one"), initialise("race-two")]);
    assert.equal(duplicateRace.filter((result) => result.created).length, 1, "Competing processes cannot queue equivalent tasks twice.");

    function claim(taskId: string, runnerId: string) {
      return new Promise<{ ok: boolean; code: string }>((resolve, reject) => {
        const child = spawn(process.execPath, ["--import", "tsx", __filename, "claim", path, taskId, runnerId], { stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "", stderr = "";
        child.stdout.on("data", (chunk) => { stdout += String(chunk); });
        child.stderr.on("data", (chunk) => { stderr += String(chunk); });
        child.on("error", reject);
        child.on("close", (code) => { if (code !== 0) reject(new Error(stderr)); else resolve(JSON.parse(stdout)); });
      });
    }
    const results = await Promise.all([claim("one", "first"), claim("two", "second")]);
    assert.equal(results.filter((result) => result.ok).length, 1, "Competing processes cannot exceed the authority concurrency limit.");
    assert.equal(results.filter((result) => result.code === "resource_limit_exceeded").length, 1);

    store = openAuthorityRecordStore(path);
    controller = createAuthorityController(authority.id, store.records);
    const winner = results[0].ok ? "one" : "two";
    const runner = results[0].ok ? "first" : "second";
    assert.equal(controller.transitionTask(winner, "implementing", "impostor").code, "task_locked");
    assert.equal(controller.transitionTask(winner, "implementing", runner).ok, true);
    assert.equal(controller.transitionTask(winner, "blocked", "impostor").code, "task_locked", "Another runner cannot interrupt a leased task.");
    assert.equal(store.records.getTaskRecord(authority.id, winner)?.task.state, "implementing");
    const releaseAttempt = store.records.tryTransitionTask(authority.id, winner, "ready-to-release", runner, () => ({ ok: true, code: "allowed", message: "test" }));
    assert.equal("code" in releaseAttempt && releaseAttempt.code, "release_denied");
    assert.throws(() => store.records.tryTransitionTask(authority.id, winner, "blocked", runner, () => { throw new Error("guard failed"); }));
    assert.equal(store.records.getTaskRecord(authority.id, winner)?.task.state, "implementing", "A failed guard rolls back the transaction.");
    assert.equal(controller.runCandidateValidation(winner, runner).ok, false, "An unconfigured host cannot validate.");
    assert.equal(controller.recordTrustedMerge(winner).ok, false, "Missing provider evidence cannot release.");
    store.setAuthorityState(authority.id, "paused");
    assert.equal(controller.transitionTask(winner, "blocked", runner).code, "authority_inactive");
    assert.throws(() => store.setAuthorityState(authority.id, "active" as "paused"), "Runtime callers cannot reactivate a paused grant.");
    store.setAuthorityState(authority.id, "revoked");
    assert.throws(() => store.setAuthorityState(authority.id, "paused"), "Revocation cannot be silently undone.");
    store.close();
    store = openAuthorityRecordStore(path);
    assert.equal(store.records.getAuthorityRecord(authority.id)?.authority.state, "revoked");
    store.close();
    console.log("Persistent authority records: passed");
  } finally { rmSync(directory, { recursive: true, force: true }); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
