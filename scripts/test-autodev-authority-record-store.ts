import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createAuthorityController, type AuthorityTask, type StandingAuthority, type TrustedMergedPullRequestReceipt } from "./autodev/standing-authority";
import { confirmAuthorityWatchdogCleanup, isAuthorityStoreCheckpoint, isAuthorityStoreCheckpointBoundTo, openAuthorityRecordStore } from "./autodev/authority-record-store";
import { markCleanupProtocolReady, markNamedJobReady } from "./autodev/named-job-readiness";
import { createGitHubTargetReader } from "./autodev/github-target";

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
  if (process.argv[2] === "open-store") {
    const store = openAuthorityRecordStore(process.argv[3]);
    const launch = store.listWatchdogLaunches("authority", "one")[0];
    process.stdout.write(JSON.stringify({ protocol: launch?.job_protocol, cleanup: launch?.cleanup_protocol }));
    store.close(); return;
  }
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
  if (process.argv[2] === "claim-specific") {
    const store = openAuthorityRecordStore(process.argv[3]);
    const result = createAuthorityController(process.argv[4], store.records).acquireTaskLease(process.argv[5], process.argv[6]);
    process.stdout.write(JSON.stringify({ ok: result.ok, code: result.code }));
    store.close(); return;
  }
  if (process.argv[2] === "checkpoint") {
    const store = openAuthorityRecordStore(process.argv[3]);
    const recorded = store.recordWatchdogLaunch("concurrent-checkpoint", { taskId: "one", runnerId: process.argv[4],
      launchId: process.argv[5], watchdogPid: 12345, deadlineMs: Number(process.argv[6]) });
    process.stdout.write(JSON.stringify({ recorded }));
    store.close(); return;
  }
  const temporaryRoot = realpathSync(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, "dzn-authority-records-"));
  const expectedDirectory = realpathSync(directory);
  const path = join(directory, "test.sqlite");
  try {
    let store = openAuthorityRecordStore(path);
    assert.equal(store.singleDispatchAuthority(), undefined, "An empty journal cannot choose an authority.");
    store.initialiseAuthority(authority);
    assert.equal(store.singleDispatchAuthority(), authority.id, "The only active DZN authority may be selected.");
    store.initialiseTask(makeTask("one"));
    store.initialiseTask(makeTask("two"));
    assert.equal(store.reserveFixedRequest("owner-authorization", "persistent-job"), true);
    assert.equal(store.reserveFixedRequest("snapshot", "persistent-snapshot"), true);
    store.close();
    store = openAuthorityRecordStore(path);
    assert.equal(store.reserveFixedRequest("owner-authorization", "persistent-job"), false, "A restart must not erase a job reservation.");
    assert.equal(store.reserveFixedRequest("snapshot", "persistent-snapshot"), true, "A single retry remains available after restart.");
    store.close();
    store = openAuthorityRecordStore(path);
    assert.equal(store.reserveFixedRequest("snapshot", "persistent-snapshot"), false, "A restart must not reset snapshot retries.");
    assert.deepEqual(store.nextDispatchableTask(authority.id), { status: "empty" }, "Proposed jobs must not be dispatched.");
    store.initialiseAuthority({ ...authority, id: "paused-queue", state: "paused" });
    assert.equal(store.singleDispatchAuthority(), undefined, "Multiple authorities require explicit host configuration.");
    assert.deepEqual(store.nextDispatchableTask("paused-queue"), { status: "unavailable" }, "A paused authority must not expose runnable jobs.");
    store.initialiseAuthority({ ...authority, id: "foreign-queue", repositoryRemote: "https://github.com/other/project.git" });
    assert.deepEqual(store.nextDispatchableTask("foreign-queue"), { status: "unavailable" }, "Other repositories must not enter the DZN dispatcher.");
    store.initialiseAuthority({ ...authority, id: "paid-queue", maxExtraMonthlySpendUsd: 1 });
    assert.deepEqual(store.nextDispatchableTask("paid-queue"), { status: "unavailable" }, "A nonzero spending policy must block dispatch.");
    const volatileQueue = openAuthorityRecordStore(":memory:");
    try {
      volatileQueue.initialiseAuthority(authority);
      assert.equal(volatileQueue.singleDispatchAuthority(), undefined, "An in-memory journal cannot select host authority.");
      assert.deepEqual(volatileQueue.nextDispatchableTask(authority.id), { status: "unavailable" });
    }
    finally { volatileQueue.close(); }
    const pausedOnly = openAuthorityRecordStore(join(directory, "paused-only.sqlite"));
    try {
      pausedOnly.initialiseAuthority({ ...authority, state: "paused" });
      assert.equal(pausedOnly.singleDispatchAuthority(), undefined, "A paused authority cannot be selected.");
    } finally { pausedOnly.close(); }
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
    assert.deepEqual(store.nextDispatchableTask(authority.id), { status: "ready", taskId: "one" }, "The oldest approved job must be selected first.");
    assert.equal(controller.acquireTaskLease("one", "  ").code, "task_locked");
    assert.equal(store.records.getTaskRecord(authority.id, "one")?.task.lease, undefined, "A rejected runner ID must not consume capacity.");
    store.close();
    store = openAuthorityRecordStore(path);
    assert.equal(store.records.getTaskRecord(authority.id, "one")?.task.state, "authorised", "Task state survives a restart.");
    assert.deepEqual(store.nextDispatchableTask(authority.id), { status: "ready", taskId: "one" }, "The queue must survive a restart without claiming a job.");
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
    assert.deepEqual(store.nextDispatchableTask(authority.id), { status: "busy" }, "A live lease must occupy the dispatch limit.");
    const winner = results[0].ok ? "one" : "two";
    const runner = results[0].ok ? "first" : "second";
    assert.equal(controller.transitionTask(winner, "implementing", "impostor").code, "task_locked");
    assert.equal(controller.transitionTask(winner, "implementing", runner).ok, true);
    // The real launcher generates host-prefixed UUID identities; the claim
    // race above uses readable fixture IDs, so create a separate bound task.
    const hostRunner = `host-${randomUUID()}`;
    store.initialiseAuthority({ ...authority, id: "checkpoint-authority" });
    store.initialiseTask({ ...makeTask("one"), authorityId: "checkpoint-authority", state: "authorised" });
    const checkpointController = createAuthorityController("checkpoint-authority", store.records);
    assert.equal(checkpointController.acquireTaskLease("one", hostRunner).ok, true);
    assert.equal(checkpointController.transitionTask("one", "implementing", hostRunner).ok, true);
    const checkpointLease = store.records.getTaskRecord("checkpoint-authority", "one")?.task.lease;
    assert.ok(checkpointLease);
    const bound = { taskId: "one", runnerId: hostRunner, launchId: randomUUID(), watchdogPid: 12345,
      deadlineMs: Math.min(Date.now() + 20_000, Date.parse(checkpointLease.expiresAt)) };
    const volatileStore = openAuthorityRecordStore(":memory:");
    try {
      volatileStore.initialiseAuthority({ ...authority, id: "checkpoint-authority" });
      volatileStore.initialiseTask({ ...makeTask("one"), authorityId: "checkpoint-authority", state: "authorised" });
      const volatileController = createAuthorityController("checkpoint-authority", volatileStore.records);
      assert.equal(volatileController.acquireTaskLease("one", hostRunner).ok, true);
      assert.equal(volatileController.transitionTask("one", "implementing", hostRunner).ok, true);
      assert.equal(volatileStore.recordWatchdogLaunch("checkpoint-authority", bound), false,
        "An in-memory store cannot acknowledge a restart checkpoint.");
      assert.throws(() => volatileStore.createWatchdogCheckpoint("checkpoint-authority"), /file-backed/);
    } finally { volatileStore.close(); }
    assert.throws(() => store.createWatchdogCheckpoint("missing-authority"), /existing authority/);
    const checkpointWriter = store.createWatchdogCheckpoint("checkpoint-authority");
    assert.equal(isAuthorityStoreCheckpoint(checkpointWriter), true);
    assert.equal(isAuthorityStoreCheckpoint(() => true), false);
    assert.equal(isAuthorityStoreCheckpoint(checkpointWriter.bind(null)), false);
    assert.equal(isAuthorityStoreCheckpointBoundTo(checkpointWriter, store, "checkpoint-authority"), true);
    assert.equal(isAuthorityStoreCheckpointBoundTo(checkpointWriter, store, "another-authority"), false);
    assert.equal(isAuthorityStoreCheckpointBoundTo(checkpointWriter, {}, "checkpoint-authority"), false);
    assert.equal(isAuthorityStoreCheckpointBoundTo(checkpointWriter.bind(null), store, "checkpoint-authority"), false);
    const taskCheckpoint = store.createWatchdogCheckpoint("checkpoint-authority", "one");
    assert.equal(isAuthorityStoreCheckpointBoundTo(taskCheckpoint, store, "checkpoint-authority", "one"), true);
    assert.equal(isAuthorityStoreCheckpointBoundTo(taskCheckpoint, store, "checkpoint-authority", "other"), false);
    assert.equal(isAuthorityStoreCheckpointBoundTo(checkpointWriter, store, "checkpoint-authority", "one"), false,
      "An authority-wide checkpoint cannot stand in for a task-bound checkpoint.");
    assert.equal(taskCheckpoint({ ...bound, taskId: "other" }), false, "A task-bound checkpoint must reject another job.");
    assert.throws(() => store.createWatchdogCheckpoint("checkpoint-authority", "missing-task"), /existing authority/);
    assert.equal(Object.isFrozen(store), true, "The trusted store API cannot be replaced after checkpoint creation.");
    assert.equal(store.recordWatchdogLaunch("checkpoint-authority", { ...bound, runnerId: `host-${randomUUID()}` }), false,
      "Another runner cannot record a launch against the task lease.");
    assert.equal(store.recordWatchdogLaunch("checkpoint-authority", { ...bound, deadlineMs: Date.now() - 1 }), false,
      "An expired launch cannot be recorded.");
    assert.equal(store.recordWatchdogLaunch("checkpoint-authority", { ...bound, deadlineMs: Date.parse(checkpointLease.expiresAt) + 1 }), false,
      "A launch cannot exceed its lease deadline.");
    assert.equal(store.recordWatchdogLaunch("checkpoint-authority", { ...bound, watchdogPid: 0 }), false);
    assert.throws(() => markCleanupProtocolReady({ ...bound }), /Named-job readiness is required/);
    assert.equal(checkpointWriter({ ...bound, jobProtocol: "named-job-v1", cleanup_protocol: "cleanup-v2" } as typeof bound), true);
    assert.equal(store.listWatchdogLaunches("checkpoint-authority", "one")[0].job_protocol, "legacy",
      "A caller-supplied protocol field cannot assert a verified handshake.");
    assert.equal(store.listWatchdogLaunches("checkpoint-authority", "one")[0].cleanup_protocol, "unknown",
      "A caller-supplied field cannot assert a cleanup-capable handshake.");
    assert.equal(confirmAuthorityWatchdogCleanup(checkpointWriter, bound, 0), false,
      "An unbranded or copied launch cannot assert a cleanup receipt.");
    assert.equal(confirmAuthorityWatchdogCleanup(() => true, bound, 0), false);
    store.initialiseAuthority({ ...authority, id: "confirmed-cleanup" });
    store.initialiseTask({ ...makeTask("one"), authorityId: "confirmed-cleanup", state: "authorised" });
    const cleanupController = createAuthorityController("confirmed-cleanup", store.records);
    assert.equal(cleanupController.acquireTaskLease("one", hostRunner).ok, true);
    assert.equal(cleanupController.transitionTask("one", "implementing", hostRunner).ok, true);
    const cleanupLease = store.records.getTaskRecord("confirmed-cleanup", "one")!.task.lease!;
    const cleanupRecord = markCleanupProtocolReady(markNamedJobReady({ taskId: "one", runnerId: hostRunner,
      launchId: randomUUID(), watchdogPid: 12347, deadlineMs: Math.min(Date.now() + 20_000, Date.parse(cleanupLease.expiresAt)) }));
    const cleanupWriter = store.createWatchdogCheckpoint("confirmed-cleanup");
    assert.equal(cleanupWriter(cleanupRecord), true);
    assert.equal(confirmAuthorityWatchdogCleanup(cleanupWriter, { ...cleanupRecord }, 1), false, "A copied record is not the accepted launch.");
    assert.equal(confirmAuthorityWatchdogCleanup(cleanupWriter, cleanupRecord, 5), false, "Unknown outcomes cannot confirm cleanup.");
    assert.equal(confirmAuthorityWatchdogCleanup(cleanupWriter, cleanupRecord, 1), true);
    assert.equal(confirmAuthorityWatchdogCleanup(cleanupWriter, cleanupRecord, 1), false, "A receipt cannot be replayed.");
    const cleanupReceipt = store.listWatchdogLaunches("confirmed-cleanup", "one")[0];
    assert.ok(cleanupReceipt.cleanup_confirmed_at);
    assert.equal(cleanupReceipt.cleanup_outcome, 1);
    assert.ok(store.listAuditEvents("confirmed-cleanup", "one").some((entry) => String(entry.event).includes(`watchdog_cleanup_confirmed:${cleanupRecord.launchId}:1`)));
    const retryRecord = markCleanupProtocolReady(markNamedJobReady({ ...cleanupRecord, launchId: randomUUID() }));
    const competingRecord = markCleanupProtocolReady(markNamedJobReady({ ...cleanupRecord, launchId: randomUUID() }));
    assert.equal(cleanupWriter(retryRecord), true, "A confirmed launch can be followed by a new launch.");
    assert.equal(cleanupWriter(competingRecord), false, "An unconfirmed retry still excludes another launch.");
    assert.equal(confirmAuthorityWatchdogCleanup(cleanupWriter, competingRecord, 1), false, "A rejected launch cannot confirm cleanup.");
    assert.equal(confirmAuthorityWatchdogCleanup(cleanupWriter, retryRecord, 1), true);
    assert.equal(store.listWatchdogLaunches("confirmed-cleanup", "one").length, 2, "Both launch receipts must remain in the journal.");
    const closedPath = join(directory, "closed-cleanup-store.sqlite");
    const closedStore = openAuthorityRecordStore(closedPath);
    closedStore.initialiseAuthority({ ...authority, id: "closed-cleanup" });
    closedStore.initialiseTask({ ...makeTask("one"), authorityId: "closed-cleanup", state: "authorised" });
    const closedController = createAuthorityController("closed-cleanup", closedStore.records);
    assert.equal(closedController.acquireTaskLease("one", hostRunner).ok, true);
    assert.equal(closedController.transitionTask("one", "implementing", hostRunner).ok, true);
    const closedLease = closedStore.records.getTaskRecord("closed-cleanup", "one")!.task.lease!;
    const closedRecord = markCleanupProtocolReady(markNamedJobReady({ taskId: "one", runnerId: hostRunner,
      launchId: randomUUID(), watchdogPid: 12348, deadlineMs: Math.min(Date.now() + 20_000, Date.parse(closedLease.expiresAt)) }));
    const closedWriter = closedStore.createWatchdogCheckpoint("closed-cleanup");
    assert.equal(closedWriter(closedRecord), true);
    closedStore.close();
    assert.equal(confirmAuthorityWatchdogCleanup(closedWriter, closedRecord, 1), false, "A failed durable write cannot confirm cleanup.");
    const reopenedClosedStore = openAuthorityRecordStore(closedPath);
    try { assert.equal(reopenedClosedStore.listWatchdogLaunches("closed-cleanup", "one")[0].cleanup_confirmed_at, null); }
    finally { reopenedClosedStore.close(); }
    store.initialiseAuthority({ ...authority, id: "old-named-protocol" });
    store.initialiseTask({ ...makeTask("one"), authorityId: "old-named-protocol", state: "authorised" });
    const oldNamedController = createAuthorityController("old-named-protocol", store.records);
    assert.equal(oldNamedController.acquireTaskLease("one", hostRunner).ok, true);
    assert.equal(oldNamedController.transitionTask("one", "implementing", hostRunner).ok, true);
    const oldLease = store.records.getTaskRecord("old-named-protocol", "one")!.task.lease!;
    const oldNamed = markNamedJobReady({ taskId: "one", runnerId: hostRunner, launchId: randomUUID(), watchdogPid: 12346,
      deadlineMs: Math.min(Date.now() + 20_000, Date.parse(oldLease.expiresAt)) });
    assert.equal(store.recordWatchdogLaunch("old-named-protocol", oldNamed), true);
    assert.equal(store.listWatchdogLaunches("old-named-protocol", "one")[0].job_protocol, "named-job-v1");
    assert.equal(store.listWatchdogLaunches("old-named-protocol", "one")[0].cleanup_protocol, "unknown",
      "The older named-job brand alone cannot assert cleanup protocol support.");
    assert.equal(store.recordWatchdogLaunch("checkpoint-authority", bound), false, "A launch identifier cannot be reused.");
    assert.equal(store.recordWatchdogLaunch("checkpoint-authority", { ...bound, launchId: randomUUID() }), false,
      "A new launch ID cannot permit a second watchdog for the same task and runner without cleanup proof.");
    // Model a future recovery path that transfers the task to a different host.
    // Changing the task record is a test fixture, not an authorized recovery API.
    const savedTask = store.records.getTaskRecord("checkpoint-authority", "one")!.task;
    const replacementRunner = `host-${randomUUID()}`;
    const { DatabaseSync } = createRequire(`${process.cwd()}/package.json`)("node:sqlite") as {
      DatabaseSync: new (path: string) => { exec(sql: string): void; prepare(sql: string): {
        run(...params: string[]): unknown; get(...params: string[]): Record<string, unknown> | undefined;
      }; close(): void };
    };
    const fixtureDb = new DatabaseSync(path);
    try {
      const setTask = fixtureDb.prepare("UPDATE tasks SET value = ? WHERE authority_id = ? AND id = ?");
      const reassigned = { ...savedTask, implementerId: replacementRunner,
        lease: { ...savedTask.lease!, runnerId: replacementRunner } };
      setTask.run(JSON.stringify(reassigned), "checkpoint-authority", "one");
      assert.equal(store.recordWatchdogLaunch("checkpoint-authority", { ...bound, runnerId: replacementRunner, launchId: randomUUID() }), false,
        "A different runner cannot launch the same task while the previous launch lacks cleanup proof.");
      setTask.run(JSON.stringify(savedTask), "checkpoint-authority", "one");
    } finally { fixtureDb.close(); }
    assert.equal(store.listWatchdogLaunches("checkpoint-authority", "one").length, 1);
    // A crashed host may leave a watchdog running past a stored lease deadline.
    // Simulate that state without treating a PID or deadline as cleanup proof.
    store.initialiseAuthority({ ...authority, id: "crash-capacity" });
    store.initialiseTask({ ...makeTask("one"), authorityId: "crash-capacity", state: "authorised" });
    store.initialiseTask({ ...makeTask("two"), authorityId: "crash-capacity", state: "authorised" });
    const crashController = createAuthorityController("crash-capacity", store.records);
    const crashRunner = `host-${randomUUID()}`;
    assert.equal(crashController.acquireTaskLease("one", crashRunner).ok, true);
    assert.equal(crashController.transitionTask("one", "implementing", crashRunner).ok, true);
    const crashTask = store.records.getTaskRecord("crash-capacity", "one")!.task;
    assert.equal(store.recordWatchdogLaunch("crash-capacity", { taskId: "one", runnerId: crashRunner,
      launchId: randomUUID(), watchdogPid: 12345, deadlineMs: Math.min(Date.now() + 20_000, Date.parse(crashTask.lease!.expiresAt)) }), true);
    const expiredAt = new Date(Date.now() - 1_000).toISOString();
    const expiredTask = { ...crashTask, lease: { ...crashTask.lease!, expiresAt: expiredAt, runtimeDeadline: expiredAt } };
    const expiryFixture = new DatabaseSync(path);
    try { expiryFixture.prepare("UPDATE tasks SET value = ? WHERE authority_id = ? AND id = ?")
      .run(JSON.stringify(expiredTask), "crash-capacity", "one"); }
    finally { expiryFixture.close(); }
    const afterCrash = crashController.acquireTaskLease("two", `host-${randomUUID()}`);
    if (afterCrash.code !== "resource_limit_exceeded") store.close();
    assert.equal(afterCrash.code, "resource_limit_exceeded", "An unconfirmed watchdog keeps its concurrency slot after lease expiry.");
    assert.equal(store.records.getTaskRecord("crash-capacity", "two")?.task.lease, undefined);
    const restarted = openAuthorityRecordStore(path);
    try {
      const restartedDecision = createAuthorityController("crash-capacity", restarted.records).acquireTaskLease("two", `host-${randomUUID()}`);
      assert.equal(restartedDecision.code, "resource_limit_exceeded", "Restarting the host cannot release an unconfirmed slot.");
    } finally { restarted.close(); }
    const otherHost = await new Promise<{ ok: boolean; code: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ["--import", "tsx", __filename, "claim-specific", path, "crash-capacity", "two", `host-${randomUUID()}`],
        { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.on("data", (chunk) => { stdout += String(chunk); });
      child.stderr.on("data", (chunk) => { stderr += String(chunk); });
      child.on("error", reject);
      child.on("close", (code) => { if (code !== 0) reject(new Error(stderr)); else resolve(JSON.parse(stdout)); });
    });
    assert.equal(otherHost.code, "resource_limit_exceeded", "A different host process cannot release the unconfirmed slot.");
    const alteredFixture = new DatabaseSync(path);
    try { alteredFixture.prepare("UPDATE tasks SET value = ? WHERE authority_id = ? AND id = ?")
      .run(JSON.stringify({ ...expiredTask, id: "other-id", lease: undefined }), "crash-capacity", "one"); }
    finally { alteredFixture.close(); }
    assert.equal(crashController.acquireTaskLease("two", `host-${randomUUID()}`).code, "resource_limit_exceeded",
      "A missing lease or inconsistent task payload cannot hide a recorded launch.");
    store.initialiseAuthority({ ...authority, id: "crash-capacity-two", maxConcurrentTasks: 2 });
    store.initialiseTask({ ...makeTask("one"), authorityId: "crash-capacity-two", state: "authorised" });
    store.initialiseTask({ ...makeTask("two"), authorityId: "crash-capacity-two", state: "authorised" });
    const twoSlotController = createAuthorityController("crash-capacity-two", store.records), twoSlotRunner = `host-${randomUUID()}`;
    assert.equal(twoSlotController.acquireTaskLease("one", twoSlotRunner).ok, true);
    assert.equal(twoSlotController.transitionTask("one", "implementing", twoSlotRunner).ok, true);
    const twoSlotTask = store.records.getTaskRecord("crash-capacity-two", "one")!.task;
    assert.equal(store.recordWatchdogLaunch("crash-capacity-two", { taskId: "one", runnerId: twoSlotRunner,
      launchId: randomUUID(), watchdogPid: 12346, deadlineMs: Math.min(Date.now() + 20_000, Date.parse(twoSlotTask.lease!.expiresAt)) }), true);
    assert.deepEqual(store.nextDispatchableTask("crash-capacity-two"), { status: "ready", taskId: "two" },
      "A lease and its unconfirmed watchdog count as one slot while another approved job is available.");
    assert.equal(twoSlotController.acquireTaskLease("two", `host-${randomUUID()}`).ok, true,
      "A live lease and its recorded watchdog occupy one slot, not two.");
    store.initialiseAuthority({ ...authority, id: "expired-without-launch" });
    store.initialiseTask({ ...makeTask("one"), authorityId: "expired-without-launch", state: "implementing", lease: expiredTask.lease });
    store.initialiseTask({ ...makeTask("two"), authorityId: "expired-without-launch", state: "authorised" });
    assert.equal(createAuthorityController("expired-without-launch", store.records).acquireTaskLease("two", `host-${randomUUID()}`).ok, true,
      "An expired lease with no recorded launch does not consume capacity.");
    store.initialiseAuthority({ ...authority, id: "orphan-capacity" });
    store.initialiseTask({ ...makeTask("one"), authorityId: "orphan-capacity", state: "authorised" });
    const orphanFixture = new DatabaseSync(path);
    try {
      orphanFixture.exec("PRAGMA foreign_keys=OFF");
      orphanFixture.prepare(`INSERT INTO watchdog_launches (launch_id, authority_id, task_id, runner_id, watchdog_pid, deadline_ms, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), "orphan-capacity", "missing-task", `host-${randomUUID()}`,
        "12347", String(Date.now() + 20_000), new Date().toISOString());
    } finally { orphanFixture.close(); }
    const orphanDecision = createAuthorityController("orphan-capacity", store.records).acquireTaskLease("one", `host-${randomUUID()}`);
    assert.equal(orphanDecision.code, "resource_limit_exceeded", "An unmatched launch requires reconciliation before another task can start.");
    const refusedRelease = store.records.tryRecordMergedPullRequest("checkpoint-authority", "one", () => ({ ok: true, code: "allowed", message: "test" }));
    assert.equal("code" in refusedRelease && refusedRelease.code, "release_denied", "A launch record cannot authorize a release.");
    store.initialiseAuthority({ ...authority, id: "concurrent-checkpoint" });
    store.initialiseTask({ ...makeTask("one"), authorityId: "concurrent-checkpoint", state: "authorised" });
    const raceRunner = `host-${randomUUID()}`, raceController = createAuthorityController("concurrent-checkpoint", store.records);
    assert.equal(raceController.acquireTaskLease("one", raceRunner).ok, true);
    assert.equal(raceController.transitionTask("one", "implementing", raceRunner).ok, true);
    const raceLease = store.records.getTaskRecord("concurrent-checkpoint", "one")?.task.lease;
    assert.ok(raceLease);
    const raceDeadline = String(Math.min(Date.now() + 20_000, Date.parse(raceLease.expiresAt)));
    const checkpoint = (launchId: string) => new Promise<{ recorded: boolean }>((resolve, reject) => {
      const child = spawn(process.execPath, ["--import", "tsx", __filename, "checkpoint", path, raceRunner, launchId, raceDeadline],
        { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.on("data", (chunk) => { stdout += String(chunk); });
      child.stderr.on("data", (chunk) => { stderr += String(chunk); });
      child.on("error", reject);
      child.on("close", (code) => { if (code !== 0) reject(new Error(stderr)); else resolve(JSON.parse(stdout)); });
    });
    const checkpointRace = await Promise.all([checkpoint(randomUUID()), checkpoint(randomUUID())]);
    assert.equal(checkpointRace.filter((item) => item.recorded).length, 1,
      "Concurrent hosts cannot record two watchdogs for the same task lease.");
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
    assert.equal(store.listWatchdogLaunches("checkpoint-authority", "one").length, 1,
      "A recorded host launch must survive closing and reopening the store.");
    store.close();

    const upgradePath = join(directory, "legacy-upgrade.sqlite");
    const upgradeDb = new DatabaseSync(upgradePath);
    upgradeDb.exec(`CREATE TABLE watchdog_launches (launch_id TEXT PRIMARY KEY, authority_id TEXT NOT NULL, task_id TEXT NOT NULL,
      runner_id TEXT NOT NULL, watchdog_pid INTEGER NOT NULL, deadline_ms INTEGER NOT NULL, recorded_at TEXT NOT NULL);
      INSERT INTO watchdog_launches VALUES ('first', 'authority', 'one', 'runner-a', 10, 100, 'time');`);
    upgradeDb.close();
    const openLegacy = () => new Promise<{ protocol: string; cleanup: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ["--import", "tsx", __filename, "open-store", upgradePath], { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.on("data", (chunk) => { stdout += String(chunk); });
      child.stderr.on("data", (chunk) => { stderr += String(chunk); });
      child.on("error", reject);
      child.on("close", (code) => { if (code !== 0) reject(new Error(stderr)); else resolve(JSON.parse(stdout)); });
    });
    const upgrades = await Promise.all([openLegacy(), openLegacy()]);
    assert.deepEqual(upgrades, [{ protocol: "legacy", cleanup: "unknown" }, { protocol: "legacy", cleanup: "unknown" }],
      "Concurrent host upgrades must preserve existing launches as legacy.");

    const oldNamedPath = join(directory, "old-named-upgrade.sqlite");
    const oldNamedDb = new DatabaseSync(oldNamedPath);
    oldNamedDb.exec(`CREATE TABLE watchdog_launches (launch_id TEXT PRIMARY KEY, authority_id TEXT NOT NULL, task_id TEXT NOT NULL,
      runner_id TEXT NOT NULL, watchdog_pid INTEGER NOT NULL, deadline_ms INTEGER NOT NULL, recorded_at TEXT NOT NULL,
      job_protocol TEXT NOT NULL DEFAULT 'legacy' CHECK(job_protocol IN ('legacy', 'named-job-v1')));
      CREATE UNIQUE INDEX watchdog_one_launch_per_runner ON watchdog_launches(authority_id, task_id, runner_id);
      INSERT INTO watchdog_launches VALUES ('first', 'authority', 'one', 'runner-a', 10, 100, 'time', 'named-job-v1');`);
    oldNamedDb.close();
    const upgradedNamed = openAuthorityRecordStore(oldNamedPath);
    try {
      const oldRecord = upgradedNamed.listWatchdogLaunches("authority", "one")[0];
      assert.equal(oldRecord.job_protocol, "named-job-v1");
      assert.equal(oldRecord.cleanup_protocol, "unknown", "Existing named launches must not be upgraded to cleanup-capable.");
    } finally { upgradedNamed.close(); }
    const oldWriter = new DatabaseSync(oldNamedPath);
    try {
      assert.equal(oldWriter.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get("watchdog_one_launch_per_runner"), undefined,
        "The old per-runner index cannot block a safely confirmed retry.");
      oldWriter.prepare(`INSERT INTO watchdog_launches
        (launch_id, authority_id, task_id, runner_id, watchdog_pid, deadline_ms, recorded_at, job_protocol)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run("second", "authority", "two", "runner-b", "11", "100", "time", "named-job-v1");
    } finally { oldWriter.close(); }
    const reopenedOldWriter = openAuthorityRecordStore(oldNamedPath);
    try {
      assert.equal(reopenedOldWriter.listWatchdogLaunches("authority", "two")[0].cleanup_protocol, "unknown",
        "A readiness-only writer using the upgraded schema must not create a cleanup-capable record.");
    } finally { reopenedOldWriter.close(); }

    const invalidSchemaPath = join(directory, "invalid-protocol-schema.sqlite");
    const invalidSchema = new DatabaseSync(invalidSchemaPath);
    invalidSchema.exec(`CREATE TABLE watchdog_launches (launch_id TEXT PRIMARY KEY, authority_id TEXT NOT NULL, task_id TEXT NOT NULL,
      runner_id TEXT NOT NULL, watchdog_pid INTEGER NOT NULL, deadline_ms INTEGER NOT NULL, recorded_at TEXT NOT NULL,
      job_protocol TEXT DEFAULT 'named-job-v1');`);
    invalidSchema.close();
    assert.throws(() => openAuthorityRecordStore(invalidSchemaPath), /Unexpected watchdog protocol schema/,
      "An existing schema that could misclassify old launches must fail closed.");

    const invalidCleanupPath = join(directory, "invalid-cleanup-schema.sqlite");
    const invalidCleanup = new DatabaseSync(invalidCleanupPath);
    invalidCleanup.exec(`CREATE TABLE watchdog_launches (launch_id TEXT PRIMARY KEY, authority_id TEXT NOT NULL, task_id TEXT NOT NULL,
      runner_id TEXT NOT NULL, watchdog_pid INTEGER NOT NULL, deadline_ms INTEGER NOT NULL, recorded_at TEXT NOT NULL,
      job_protocol TEXT NOT NULL DEFAULT 'legacy', cleanup_protocol TEXT DEFAULT 'cleanup-v2');`);
    invalidCleanup.close();
    assert.throws(() => openAuthorityRecordStore(invalidCleanupPath), /Unexpected watchdog cleanup protocol schema/,
      "An existing schema that defaults older launches to cleanup-capable must fail closed.");

    const invalidLegacyIndexPath = join(directory, "invalid-legacy-index.sqlite");
    const invalidLegacyIndex = new DatabaseSync(invalidLegacyIndexPath);
    invalidLegacyIndex.exec(`CREATE TABLE unrelated (id TEXT); CREATE INDEX watchdog_one_launch_per_runner ON unrelated(id);`);
    invalidLegacyIndex.close();
    assert.throws(() => openAuthorityRecordStore(invalidLegacyIndexPath), /Unexpected watchdog index/,
      "A same-named index on another table must not be removed by the upgrade.");

    const invalidTaskIndexPath = join(directory, "invalid-task-index.sqlite");
    const invalidTaskIndex = new DatabaseSync(invalidTaskIndexPath);
    invalidTaskIndex.exec(`CREATE TABLE unrelated (id TEXT); CREATE INDEX watchdog_one_launch_per_task ON unrelated(id);`);
    invalidTaskIndex.close();
    assert.throws(() => openAuthorityRecordStore(invalidTaskIndexPath), /Unexpected watchdog index/,
      "A same-named current index on another table must not be removed by the upgrade.");

    const incompleteReceiptPath = join(directory, "incomplete-cleanup-receipt.sqlite");
    const incompleteReceipt = new DatabaseSync(incompleteReceiptPath);
    incompleteReceipt.exec(`CREATE TABLE watchdog_launches (launch_id TEXT PRIMARY KEY, authority_id TEXT NOT NULL, task_id TEXT NOT NULL,
      runner_id TEXT NOT NULL, watchdog_pid INTEGER NOT NULL, deadline_ms INTEGER NOT NULL, recorded_at TEXT NOT NULL,
      job_protocol TEXT NOT NULL DEFAULT 'legacy', cleanup_protocol TEXT NOT NULL DEFAULT 'unknown',
      cleanup_confirmed_at TEXT, cleanup_outcome INTEGER);
      INSERT INTO watchdog_launches VALUES ('first', 'authority', 'one', 'runner-a', 10, 100, 'time',
        'named-job-v1', 'cleanup-v2', '2026-12-21T21:00:00.000Z', NULL);`);
    incompleteReceipt.close();
    assert.throws(() => openAuthorityRecordStore(incompleteReceiptPath), /Invalid watchdog cleanup receipt/,
      "An incomplete receipt must not free a concurrency slot.");

    const legacyPath = join(directory, "legacy-conflicting-launches.sqlite");
    const legacyDb = new DatabaseSync(legacyPath);
    legacyDb.exec(`CREATE TABLE watchdog_launches (launch_id TEXT PRIMARY KEY, authority_id TEXT NOT NULL, task_id TEXT NOT NULL,
      runner_id TEXT NOT NULL, watchdog_pid INTEGER NOT NULL, deadline_ms INTEGER NOT NULL, recorded_at TEXT NOT NULL);
      CREATE UNIQUE INDEX watchdog_one_launch_per_runner ON watchdog_launches(authority_id, task_id, runner_id);
      INSERT INTO watchdog_launches VALUES ('first', 'authority', 'one', 'runner-a', 10, 100, 'time');
      INSERT INTO watchdog_launches VALUES ('second', 'authority', 'one', 'runner-b', 11, 100, 'time');`);
    legacyDb.close();
    assert.throws(() => openAuthorityRecordStore(legacyPath), /UNIQUE constraint failed/,
      "An existing store with conflicting launches must fail closed instead of discarding history.");
    const retainedDb = new DatabaseSync(legacyPath);
    try {
      assert.equal(Number(retainedDb.prepare("SELECT COUNT(*) AS count FROM watchdog_launches").get()?.count), 2,
        "Failed upgrade must preserve both recorded launches for investigation.");
    } finally { retainedDb.close(); }

    const auditPath = join(directory, "merge-audit.sqlite");
    const head = "b".repeat(40), base = "a".repeat(40), mergeCommit = "c".repeat(40);
    let finishRead: (() => void) | undefined;
    let delayed = true, calls = 0;
    const provider = createGitHubTargetReader({ owner: "rafaeldeak-lab", repository: "dzn-network", targetBranch: "main", token: "test-only-token",
      fetchImpl: async (input) => {
        calls++;
        if (String(input).endsWith(`/git/commits/${mergeCommit}`)) return Response.json({ sha: mergeCommit, parents: [{ sha: base }, { sha: head }] });
        const reply = Response.json({ number: 12, state: "closed", merged: true, merged_at: "2026-12-17T08:00:00Z", merge_commit_sha: mergeCommit,
          base: { ref: "main", repo: { full_name: "rafaeldeak-lab/dzn-network" } },
          head: { sha: head, repo: { full_name: "rafaeldeak-lab/dzn-network" } } });
        return delayed ? await new Promise<Response>((resolve) => { finishRead = () => resolve(reply); }) : reply;
      } });
    store = openAuthorityRecordStore(auditPath, { mergeObserver: provider });
    store.initialiseAuthority(authority);
    store.initialiseTask({ ...makeTask("one"), state: "ready-to-release", candidate: { baseSha: base, headSha: head,
      repositoryRemote: authority.repositoryRemote, changedFiles: ["components/home/test.mjs"], diffSha256: "d".repeat(64) } });
    const pendingObservation = store.observeMergedPullRequest(authority.id, "one", 12);
    assert.equal(calls, 1);
    store.setAuthorityState(authority.id, "paused");
    assert.ok(finishRead);
    finishRead();
    assert.equal((await pendingObservation).ok, true, "A real merge observation is retained even when authority is paused in flight.");
    assert.equal(store.listMergeObservations(authority.id, "one").length, 1);
    assert.equal(store.records.getTaskRecord(authority.id, "one")?.task.state, "ready-to-release", "An observation never marks a task released.");
    assert.equal(createAuthorityController(authority.id, store.records).recordTrustedMerge("one").ok, false, "An audit observation is not release authority.");
    delayed = false;
    const repeats = await Promise.all([store.observeMergedPullRequest(authority.id, "one", 12), store.observeMergedPullRequest(authority.id, "one", 12)]);
    assert.ok(repeats.every((result) => result.ok));
    assert.equal(store.listMergeObservations(authority.id, "one").length, 1, "Concurrent provider observations are idempotent.");
    store.close();
    let conflictingTime = "2026-12-17T08:01:00Z";
    let conflictingCommit = mergeCommit;
    store = openAuthorityRecordStore(auditPath, { mergeObserver: { readMergedPullRequest: async () => ({
      source: "pull-request-provider", repositoryRemote: authority.repositoryRemote, branch: "main",
      candidateBaseSha: base, candidateHeadSha: head, mergeCommitSha: conflictingCommit, pullRequestNumber: 12, mergedAt: conflictingTime,
    }) } });
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false, "A conflicting timestamp must be denied.");
    conflictingTime = "2026-12-17T08:02:00Z";
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false);
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false);
    conflictingCommit = "f".repeat(40);
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false, "A different merge commit for the same pull request must be a conflict.");
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false);
    const conflicts = store.listMergeObservationConflicts(authority.id, "one");
    assert.equal(conflicts.length, 3, "Distinct conflicting facts must be preserved without duplicating retries.");
    store.close();
    store = openAuthorityRecordStore(auditPath, { mergeObserver: provider });
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false, "A later matching response must not hide an unresolved conflict.");
    store.close();
    store = openAuthorityRecordStore(auditPath, { mergeObserver: { readMergedPullRequest: async () => ({
      source: "pull-request-provider", repositoryRemote: authority.repositoryRemote, branch: "other-branch",
      candidateBaseSha: base, candidateHeadSha: head, mergeCommitSha: mergeCommit, pullRequestNumber: 12, mergedAt: "2026-12-17T08:00:00Z",
    }) } });
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false, "A mismatched provider observation must be rejected.");
    assert.equal(store.listMergeObservations(authority.id, "one").length, 1);
    store.close();
    store = openAuthorityRecordStore(auditPath, { mergeObserver: { readMergedPullRequest: async () => ({
      source: "pull-request-provider", repositoryRemote: authority.repositoryRemote, branch: "main",
      candidateBaseSha: "e".repeat(40), candidateHeadSha: head, mergeCommitSha: mergeCommit,
      pullRequestNumber: 12, mergedAt: "2026-12-17T08:00:00Z",
    }) } });
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false, "An observation of a different base must be rejected.");
    assert.equal(store.listMergeObservations(authority.id, "one").length, 1);
    store.close();
    const contentOnly = { kind: "squash-content-match-only", pullRequestNumber: 12, candidateBaseSha: base,
      candidateHeadSha: head, mergeCommitSha: mergeCommit, treeSha: "d".repeat(40) };
    store = openAuthorityRecordStore(auditPath, { mergeObserver: { readMergedPullRequest: async () => contentOnly as unknown as TrustedMergedPullRequestReceipt } });
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false,
      "A content-only squash comparison must never be accepted as a merge receipt.");
    assert.equal(store.listMergeObservations(authority.id, "one").length, 1);
    store.close();
    store = openAuthorityRecordStore(auditPath, { mergeObserver: { readMergedPullRequest: async () => { throw new Error("test-only-token"); } } });
    const failedObservation = await store.observeMergedPullRequest(authority.id, "one", 12);
    assert.equal(failedObservation.ok, false);
    assert.equal(JSON.stringify(failedObservation).includes("test-only-token"), false, "Provider errors must not expose credentials.");
    store.close();
    store = openAuthorityRecordStore(auditPath);
    const observations = store.listMergeObservations(authority.id, "one");
    assert.equal(observations.length, 1, "A merge observation survives a host restart.");
    assert.equal(observations[0].merge_commit_sha, mergeCommit);
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", 12)).ok, false, "An unconfigured observer fails closed.");
    assert.equal((await store.observeMergedPullRequest(authority.id, "one", "test-only-token" as unknown as number)).ok, false);
    const auditEvents = store.listAuditEvents(authority.id, "one");
    assert.ok(auditEvents.some((entry) => entry.event === "merge_observation_unverified:12"), "Unverified attempts must include the safe PR identifier.");
    assert.ok(auditEvents.some((entry) => entry.event === "merge_observation_unverified"), "Invalid identifiers must be recorded without echoing untrusted input.");
    assert.equal(auditEvents.filter((entry) => String(entry.event).startsWith("merge_observation_recorded:")).length, 1, "Only the first insertion is logged as a new observation.");
    assert.equal(auditEvents.filter((entry) => String(entry.event).startsWith("merge_observation_duplicate:")).length, 2, "Retries must be distinguished from new observations.");
    for (const conflict of conflicts) {
      assert.ok(auditEvents.some((entry) => entry.event === `merge_observation_conflict_recorded:${conflict.observation_id}:${conflict.id}`),
        "Each conflict must have its own attributable audit event.");
    }
    for (const conflict of conflicts.slice(1)) {
      assert.ok(auditEvents.some((entry) => entry.event === `merge_observation_conflict_duplicate:${conflict.observation_id}:${conflict.id}`),
        "A repeated conflict must be attributed to the specific conflict record.");
    }
    assert.ok(auditEvents.some((entry) => String(entry.event).startsWith("merge_observation_conflict_unresolved:")));
    assert.equal(JSON.stringify({ auditEvents, observations }).includes("test-only-token"), false, "Audit data must not contain provider credentials.");
    store.close();

    // Exercise only the durable journal: these synthetic rows are not real
    // owner approvals and this test never contacts or writes to GitHub.
    const publishPath = join(directory, "owner-publish-journal.sqlite");
    store = openAuthorityRecordStore(publishPath);
    const ownerAuthority: StandingAuthority = { ...authority, id: "owner-publish", publishMode: "owner-exact-head" };
    store.initialiseAuthority(ownerAuthority);
    const candidate = { baseSha: base, headSha: head, repositoryRemote: ownerAuthority.repositoryRemote,
      changedFiles: ["components/home/test.mjs"], diffSha256: "d".repeat(64) };
    store.initialiseTask({ ...makeTask("one"), authorityId: ownerAuthority.id, state: "ready-to-release", candidate });
    assert.deepEqual(store.nextOwnerPublishCandidate(ownerAuthority.id), { taskId: "one", baseSha: base, headSha: head },
      "A single approved candidate can be selected for owner-decision lookup.");
    store.initialiseTask({ ...makeTask("two"), authorityId: ownerAuthority.id, state: "ready-to-release",
      candidate: { ...candidate, headSha: "e".repeat(40) } });
    assert.equal(store.nextOwnerPublishCandidate(ownerAuthority.id), undefined, "Ambiguous candidates must not be selected.");
    const firstAuthorization = randomUUID(), secondAuthorization = randomUUID();
    const authorisedAt = new Date(Date.now() - 2_000).toISOString();
    const consumedAt = new Date(Date.now() - 1_000).toISOString();
    const publishExpiresAt = new Date(Date.parse(authorisedAt) + 15 * 60_000).toISOString();
    const seed = new DatabaseSync(publishPath);
    try {
      const insert = seed.prepare(`INSERT INTO owner_authorization_attempts (authorization_id, authority_id, task_id, pull_request_number,
        owner_discord_id, base_sha, head_sha, state, started_at, completed_at, authorized_at, expires_at, consumed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'consumed', ?, ?, ?, ?, ?)`);
      insert.run(firstAuthorization, ownerAuthority.id, "one", "12", "12345", base, head,
        authorisedAt, consumedAt, authorisedAt, publishExpiresAt, consumedAt);
      insert.run(secondAuthorization, ownerAuthority.id, "two", "13", "12345", base, "e".repeat(40),
        authorisedAt, consumedAt, authorisedAt, publishExpiresAt, consumedAt);
    } finally { seed.close(); }
    assert.equal(store.reserveOwnerPublishIntent(ownerAuthority.id, "one", randomUUID()), false, "An absent owner decision cannot be reserved.");
    assert.equal(store.reserveOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), true);
    assert.deepEqual(store.readReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization),
      { pullRequestNumber: 12, baseSha: base, headSha: head, expiresAt: publishExpiresAt });
    const oldNow = Date.now;
    try {
      Date.now = () => Date.parse(publishExpiresAt);
      assert.equal(store.readReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), undefined,
        "An expired owner decision cannot be used for a provider write.");
    } finally { Date.now = oldNow; }
    const savedPublishTask = store.records.getTaskRecord(ownerAuthority.id, "one")!.task;
    const recheckFixture = new DatabaseSync(publishPath);
    try {
      const update = recheckFixture.prepare("UPDATE tasks SET value = ? WHERE authority_id = ? AND id = ?");
      update.run(JSON.stringify({ ...savedPublishTask, candidate: { ...candidate, headSha: "f".repeat(40) } }), ownerAuthority.id, "one");
      assert.equal(store.readReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), undefined,
        "A changed candidate cannot reuse the reserved owner decision.");
      update.run(JSON.stringify(savedPublishTask), ownerAuthority.id, "one");
      const updateAuthority = recheckFixture.prepare("UPDATE authorities SET value = ? WHERE id = ?");
      updateAuthority.run(JSON.stringify({ ...ownerAuthority, state: "paused" }), ownerAuthority.id);
      assert.equal(store.readReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), undefined,
        "A paused authority cannot publish an already reserved candidate.");
      updateAuthority.run(JSON.stringify({ ...ownerAuthority, approvedTasks: [] }), ownerAuthority.id);
      assert.equal(store.readReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), undefined,
        "A task removed from the approved scope cannot publish an already reserved candidate.");
      updateAuthority.run(JSON.stringify(ownerAuthority), ownerAuthority.id);
    } finally { recheckFixture.close(); }
    assert.ok(store.readReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization));
    assert.equal(store.reserveOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), false, "An owner decision cannot be reused.");
    assert.equal(store.reserveOwnerPublishIntent(ownerAuthority.id, "two", secondAuthorization), false,
      "An unresolved write blocks other publication attempts.");
    const otherPublisher = openAuthorityRecordStore(publishPath);
    try {
      assert.equal(otherPublisher.takeReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), undefined,
        "Another store instance must not reconstruct the active process handoff.");
    } finally { otherPublisher.close(); }
    const takenPublishIntent = store.takeReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization);
    assert.deepEqual(takenPublishIntent, { pullRequestNumber: 12, baseSha: base, headSha: head, expiresAt: publishExpiresAt });
    assert.equal(store.takeReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), undefined,
      "An in-process handoff cannot be taken twice.");
    try {
      Date.now = () => Date.parse(publishExpiresAt);
      assert.equal(store.claimOwnerPublishWrite(ownerAuthority.id, "one", firstAuthorization, takenPublishIntent!), false,
        "The owner decision must still be valid when the write is claimed.");
    } finally { Date.now = oldNow; }
    assert.equal(store.claimOwnerPublishWrite(ownerAuthority.id, "one", firstAuthorization, takenPublishIntent!), false,
      "A failed final claim must not be replayed after the clock is restored.");
    store.close();
    store = openAuthorityRecordStore(publishPath);
    assert.ok(store.readReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), "The pending record survives a restart for inspection.");
    assert.equal(store.takeReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), undefined,
      "A restarted process must not reconstruct a write handoff from a reserved row.");
    assert.equal(store.markOwnerPublishUncertain(ownerAuthority.id, "one", firstAuthorization), true);
    assert.equal(store.confirmOwnerPublish({ authorizationId: firstAuthorization, authorityId: ownerAuthority.id, taskId: "one",
      pullRequestNumber: 12, baseSha: base, headSha: head, mergeCommitSha: "f".repeat(40) }), false,
    "An unprotected store and caller-supplied receipt must not confirm a merge.");
    assert.equal(store.readReservedOwnerPublishIntent(ownerAuthority.id, "one", firstAuthorization), undefined,
      "An uncertain write cannot be retried as a fresh provider request.");
    assert.equal(store.markOwnerPublishUncertain(ownerAuthority.id, "one", firstAuthorization), false);
    store.close();
    store = openAuthorityRecordStore(publishPath);
    assert.equal(store.listOwnerPublishIntents(ownerAuthority.id, "one")[0].state, "uncertain", "An uncertain write survives a host restart.");
    assert.equal(store.reserveOwnerPublishIntent(ownerAuthority.id, "two", secondAuthorization), false,
      "An uncertain write must not be silently retried after restart.");
    store.close();
    const invalidIntent = new DatabaseSync(publishPath);
    try { invalidIntent.exec("PRAGMA ignore_check_constraints=ON; UPDATE owner_publish_intents SET state = 'invalid'"); }
    finally { invalidIntent.close(); }
    assert.throws(() => openAuthorityRecordStore(publishPath), /Invalid owner publish intent/,
      "A corrupt journal must not silently allow a later publication.");

    const malformedPublishPath = join(directory, "malformed-owner-publish.sqlite");
    const malformedPublish = new DatabaseSync(malformedPublishPath);
    try { malformedPublish.exec("CREATE TABLE owner_publish_intents (authorization_id TEXT)"); } finally { malformedPublish.close(); }
    assert.throws(() => openAuthorityRecordStore(malformedPublishPath), /Unexpected owner publish intent schema/,
      "An incompatible publish journal must fail closed.");
    const invalidatedPath = join(directory, "invalidated-owner-publish.sqlite");
    const invalidated = openAuthorityRecordStore(invalidatedPath);
    try {
      invalidated.initialiseAuthority(ownerAuthority);
      invalidated.initialiseTask({ ...makeTask("one"), authorityId: ownerAuthority.id, state: "ready-to-release", candidate });
      const invalidatedId = randomUUID();
      const fixture = new DatabaseSync(invalidatedPath);
      try {
        fixture.prepare(`INSERT INTO owner_authorization_attempts (authorization_id, authority_id, task_id, pull_request_number,
          owner_discord_id, base_sha, head_sha, state, started_at, completed_at, authorized_at, expires_at, consumed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'consumed', ?, ?, ?, ?, ?)`)
          .run(invalidatedId, ownerAuthority.id, "one", "12", "12345", base, head,
            authorisedAt, consumedAt, authorisedAt, publishExpiresAt, consumedAt);
        assert.equal(invalidated.reserveOwnerPublishIntent(ownerAuthority.id, "one", invalidatedId), true);
        const taskBefore = invalidated.records.getTaskRecord(ownerAuthority.id, "one")!.task;
        const update = fixture.prepare("UPDATE tasks SET value = ? WHERE authority_id = ? AND id = ?");
        update.run(JSON.stringify({ ...taskBefore, candidate: { ...candidate, headSha: "f".repeat(40) } }), ownerAuthority.id, "one");
        assert.equal(invalidated.takeReservedOwnerPublishIntent(ownerAuthority.id, "one", invalidatedId), undefined);
        update.run(JSON.stringify(taskBefore), ownerAuthority.id, "one");
        assert.equal(invalidated.takeReservedOwnerPublishIntent(ownerAuthority.id, "one", invalidatedId), undefined,
          "A failed final recheck must consume the in-process handoff.");
      } finally { fixture.close(); }
    } finally { invalidated.close(); }
    const claimedPath = join(directory, "claimed-owner-publish.sqlite");
    const claimed = openAuthorityRecordStore(claimedPath);
    try {
      claimed.initialiseAuthority(ownerAuthority);
      claimed.initialiseTask({ ...makeTask("one"), authorityId: ownerAuthority.id, state: "ready-to-release", candidate });
      const claimedId = randomUUID(), fixture = new DatabaseSync(claimedPath);
      try {
        fixture.prepare(`INSERT INTO owner_authorization_attempts (authorization_id, authority_id, task_id, pull_request_number,
          owner_discord_id, base_sha, head_sha, state, started_at, completed_at, authorized_at, expires_at, consumed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'consumed', ?, ?, ?, ?, ?)`)
          .run(claimedId, ownerAuthority.id, "one", "12", "12345", base, head,
            authorisedAt, consumedAt, authorisedAt, publishExpiresAt, consumedAt);
        assert.equal(claimed.reserveOwnerPublishIntent(ownerAuthority.id, "one", claimedId), true);
        const intent = claimed.takeReservedOwnerPublishIntent(ownerAuthority.id, "one", claimedId);
        assert.ok(intent);
        assert.equal(claimed.claimOwnerPublishWrite(ownerAuthority.id, "one", claimedId, intent), true);
        assert.equal(claimed.listOwnerPublishIntents(ownerAuthority.id, "one")[0].state, "uncertain",
          "A claimed provider write must be journaled before the request.");
        assert.equal(claimed.claimOwnerPublishWrite(ownerAuthority.id, "one", claimedId, intent), false,
          "A claimed provider write cannot be issued twice.");
      } finally { fixture.close(); }
    } finally { claimed.close(); }
    const pausedPath = join(directory, "paused-owner-publish.sqlite");
    const paused = openAuthorityRecordStore(pausedPath);
    try {
      paused.initialiseAuthority(ownerAuthority);
      paused.initialiseTask({ ...makeTask("one"), authorityId: ownerAuthority.id, state: "ready-to-release", candidate });
      const pausedId = randomUUID(), fixture = new DatabaseSync(pausedPath);
      try {
        fixture.prepare(`INSERT INTO owner_authorization_attempts (authorization_id, authority_id, task_id, pull_request_number,
          owner_discord_id, base_sha, head_sha, state, started_at, completed_at, authorized_at, expires_at, consumed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'consumed', ?, ?, ?, ?, ?)`)
          .run(pausedId, ownerAuthority.id, "one", "12", "12345", base, head,
            authorisedAt, consumedAt, authorisedAt, publishExpiresAt, consumedAt);
        assert.equal(paused.reserveOwnerPublishIntent(ownerAuthority.id, "one", pausedId), true);
        const intent = paused.takeReservedOwnerPublishIntent(ownerAuthority.id, "one", pausedId);
        assert.ok(intent);
        paused.setAuthorityState(ownerAuthority.id, "paused");
        assert.equal(paused.claimOwnerPublishWrite(ownerAuthority.id, "one", pausedId, intent), false,
          "Pausing the authority after handoff must prevent the provider write.");
        assert.equal(paused.markOwnerPublishUncertain(ownerAuthority.id, "one", pausedId), true,
          "The invalidated handoff must remain blocked for reconciliation.");
      } finally { fixture.close(); }
    } finally { paused.close(); }
    console.log("Persistent authority records: passed");
  } finally {
    if (realpathSync(directory) !== expectedDirectory || dirname(expectedDirectory) !== temporaryRoot) {
      throw new Error("Unexpected authority test directory; cleanup was skipped.");
    }
    rmSync(expectedDirectory, { recursive: true, force: true });
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
