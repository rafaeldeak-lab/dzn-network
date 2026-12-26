import assert from "node:assert/strict";
import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import { PassThrough } from "node:stream";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { runBoundRunnerSession, runWindowsWatchdogSession, windowsOfflineDispatchEnabled } from "./autodev/host-runner-session";
import { createOfflineProposalLauncher, isOfflineProposalLauncher } from "./autodev/offline-proposal-launcher";
import { createWindowsWatchdogLauncher } from "./autodev/windows-watchdog-launcher";
import { openProtectedAuthorityStore } from "./autodev/protected-authority-store";
import { dispatchNextProtectedJob } from "./autodev/protected-job-dispatcher";
import { prepareProtectedJobWorkspace } from "./autodev/prepare-protected-job-workspace";
import { openAuthorityRecordStore } from "./autodev/authority-record-store";
import { createAuthorityController, type AuthorityController, type AuthorityTask, type StandingAuthority, type VerifiedGitRange } from "./autodev/standing-authority";

type HostController = Pick<AuthorityController, "acquireTaskLease" | "transitionTask" | "runCandidateValidation">;
const candidate: VerifiedGitRange = { baseSha: "a".repeat(40), headSha: "b".repeat(40),
  repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git", changedFiles: ["components/home/a.mjs"], diffSha256: "c".repeat(64) };

function controller() {
  const calls: { op: string; taskId: string; runnerId: string }[] = [];
  let task: AuthorityTask = { id: "approved-task", authorityId: "authority", title: "Test", system: "ui",
    requestedActions: ["implement-in-branch", "validate"], state: "authorised", attempts: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), implementerId: "", candidate };
  const host: HostController = {
    acquireTaskLease(taskId, runnerId) {
      calls.push({ op: "lease", taskId, runnerId });
      const at = new Date().toISOString(), end = new Date(Date.now() + 30_000).toISOString();
      task = { ...task, implementerId: runnerId, lease: { runnerId, acquiredAt: at, expiresAt: end, runtimeDeadline: end } };
      return { ok: true, code: "allowed", message: "test", task };
    },
    transitionTask(taskId, nextState, runnerId) {
      calls.push({ op: nextState, taskId, runnerId });
      task = { ...task, state: nextState };
      return { ok: true, code: "allowed", message: "test", task };
    },
    runCandidateValidation(taskId, runnerId) {
      calls.push({ op: "validate", taskId, runnerId });
      task = { ...task, state: "validating" };
      return { ok: true, code: "allowed", message: "test", task, candidate, result: { ok: true, detail: "test" } };
    },
  };
  return { host, calls };
}

function launcher(script: string, options?: { pipes?: boolean; unguarded?: boolean; cleanupFails?: boolean }) {
  let starts = 0, stops = 0;
  const host = {
    start() {
      starts++;
      // This is a local fixture, not proof of an isolated production launcher.
      const env: NodeJS.ProcessEnv = { NODE_ENV: "test" };
      for (const key of ["SystemRoot", "SYSTEMROOT", "WINDIR", "PATH", "PATHEXT"]) if (process.env[key]) env[key] = process.env[key];
      const stdio: StdioOptions = options?.pipes ? "pipe" : options?.unguarded ? "ignore" : ["pipe", "ignore", "ignore"];
      const child = spawn(process.execPath, ["-e", script], { env, stdio, windowsHide: true });
      return { child: child as ChildProcess, privateControl: (child.stdin ?? undefined)!, refreshUsage() { return true; }, async stopTree() {
        stops++;
        if (options?.cleanupFails) throw new Error("fixture cleanup failure");
        // Exercise launchers whose cleanup method relies on its owning object.
        if (this.child.exitCode === null && this.child.signalCode === null) {
          const closed = once(this.child, "close");
          this.child.kill();
          await closed;
        }
      } };
    },
  };
  return { host, starts: () => starts, stops: () => stops };
}

async function main() {
  assert.equal(windowsOfflineDispatchEnabled(), false, "Local reservations alone must not activate the installed host.");
  // Never open the real host database from a Windows test process. The real
  // service-account boundary is verified during controlled installation.
  if (process.platform !== "win32") assert.throws(() => openProtectedAuthorityStore(), /Protected runner state is unavailable/,
    "A non-Windows process cannot open the production runner journal.");
  const invalidPin = { path: "C:\\invalid\\binary.exe", sha256: "0".repeat(64) };
  assert.equal(isOfflineProposalLauncher({}), false, "A supplied object is not a verified offline launcher.");
  if (process.platform === "win32") assert.throws(() => createWindowsWatchdogLauncher({
    watchdog: invalidPin, sandbox: invalidPin, worker: invalidPin, workspaceParent: "C:\\invalid",
    workspace: "C:\\invalid\\work", serviceWorkspaceRoot: "C:\\invalid", workerArgs: [],
  }), /Invalid service workspace root/, "The service workspace cannot be redirected by configuration.");
  if (process.platform === "win32") {
    const previousProfile = process.env.USERPROFILE;
    const fixedRoot = "C:\\Program Files\\DZN-Autopilot\\workspaces";
    const absentParent = join(fixedRoot, `missing-${randomUUID()}`);
    try {
      delete process.env.USERPROFILE;
      assert.throws(() => createWindowsWatchdogLauncher({ watchdog: invalidPin, sandbox: invalidPin, worker: invalidPin,
        workspaceParent: absentParent, workspace: join(absentParent, "job"), serviceWorkspaceRoot: fixedRoot, workerArgs: [],
      }), (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT",
      "The fixed service path must not depend on USERPROFILE; a missing workspace still fails closed.");
    } finally {
      if (previousProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = previousProfile;
    }
  }
  assert.throws(() => createOfflineProposalLauncher({ watchdog: invalidPin, sandbox: invalidPin, node: invalidPin,
    worker: invalidPin, model: invalidPin, runtimeDirectory: "C:\\invalid\\runtime", runtimeManifest: [],
    workspaceParent: "C:\\invalid", workspace: "C:\\invalid\\workspace", inputName: "input.txt", outputName: "output.txt",
    beforePermit: () => true }), /Offline host configuration is unavailable/,
  "An arbitrary callback must not stand in for a durable host checkpoint.");
  const active = new AbortController().signal;
  let untrustedQueueRead = false;
  const untrustedStore = { nextDispatchableTask() { untrustedQueueRead = true; return { status: "ready", taskId: "approved-task" }; } };
  assert.equal(prepareProtectedJobWorkspace(untrustedStore as unknown as ReturnType<typeof openProtectedAuthorityStore>, "authority", "approved-task"), undefined);
  assert.deepEqual(await dispatchNextProtectedJob({ store: untrustedStore as unknown as ReturnType<typeof openProtectedAuthorityStore>,
    authorityId: "authority", launcher: undefined, stopSignal: active, maxRuntimeMs: 3_000 }),
  { ok: false, stage: "lease", code: "protected_store_required" });
  assert.equal(untrustedQueueRead, false, "A task-supplied store must never select a production job.");
  const unknown = controller(), unknownLauncher = launcher("process.exit(0)");
  assert.deepEqual(await runWindowsWatchdogSession({ controller: unknown.host, taskId: "approved-task", launcher: unknownLauncher.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 }),
  { ok: false, stage: "launch", code: "untrusted_launcher" });
  assert.equal(unknownLauncher.starts(), 0, "An unknown Windows launcher must be rejected before it can spawn a worker.");
  assert.equal(unknown.calls.length, 0, "An unknown Windows launcher cannot acquire a task lease.");

  const noGate = controller(), neverStart = launcher("process.exit(0)");
  assert.equal((await runBoundRunnerSession({ controller: noGate.host, taskId: "approved-task", launcher: neverStart.host, stopSignal: active, maxRuntimeMs: 3_000 })).stage, "usage");
  assert.equal(noGate.calls.length, 0); assert.equal(neverStart.starts(), 0);
  assert.equal((await runBoundRunnerSession({ controller: noGate.host, taskId: "approved-task", launcher: neverStart.host,
    authorizeUsage: async () => false, stopSignal: active, maxRuntimeMs: 3_000 })).code, "usage_not_authorized");
  assert.equal((await runBoundRunnerSession({ controller: noGate.host, taskId: "approved-task", launcher: neverStart.host,
    authorizeUsage: async () => true, maxRuntimeMs: 3_000 })).code, "host_configuration_missing");
  assert.equal((await runBoundRunnerSession({ controller: noGate.host, taskId: "approved-task", launcher: neverStart.host,
    authorizeUsage: async () => { throw new Error("private provider details"); }, stopSignal: active, maxRuntimeMs: 3_000 })).code, "usage_not_authorized");
  assert.equal((await runBoundRunnerSession({ controller: noGate.host, taskId: "approved-task", launcher: neverStart.host,
    authorizeUsage: () => new Promise<boolean>(() => {}), stopSignal: active, maxRuntimeMs: 3_000 })).code, "lease_expired",
  "An unavailable usage check must not run beyond the session budget or launch a worker.");
  assert.equal(neverStart.starts(), 0, "Denied or missing spending assurance cannot start a process.");

  const cancellingGate = controller(), cancelledGateWorker = launcher("process.exit(0)"), cancelGate = new AbortController();
  let gateStarted!: () => void, gateSawAbort = false;
  const gateReady = new Promise<void>((resolve) => { gateStarted = resolve; });
  const cancelledGate = runBoundRunnerSession({ controller: cancellingGate.host, taskId: "approved-task", launcher: cancelledGateWorker.host,
    authorizeUsage: (signal?: AbortSignal) => new Promise<boolean>((resolve) => {
      gateStarted();
      if (!signal) { resolve(false); return; }
      signal.addEventListener("abort", () => { gateSawAbort = true; resolve(false); }, { once: true });
    }), stopSignal: cancelGate.signal, maxRuntimeMs: 3_000 });
  await gateReady; cancelGate.abort();
  assert.equal((await cancelledGate).code, "session_cancelled", "Cancellation during the first usage check must stop the session.");
  assert.equal(gateSawAbort, true, "Cancellation must signal a cooperative usage check to stop.");
  assert.equal(cancelledGateWorker.starts(), 0); assert.equal(cancellingGate.calls.length, 0);

  const ignoringGate = controller(), ignoringGateWorker = launcher("process.exit(0)"), cancelIgnoringGate = new AbortController();
  let ignoringStarted!: () => void;
  const ignoringReady = new Promise<void>((resolve) => { ignoringStarted = resolve; });
  const ignoredCancellation = runBoundRunnerSession({ controller: ignoringGate.host, taskId: "approved-task", launcher: ignoringGateWorker.host,
    authorizeUsage: () => { ignoringStarted(); return new Promise<boolean>(() => {}); },
    stopSignal: cancelIgnoringGate.signal, maxRuntimeMs: 3_000 });
  await ignoringReady; cancelIgnoringGate.abort();
  let cancellationTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const outcome = await Promise.race([ignoredCancellation, new Promise<never>((_, reject) => { cancellationTimeout = setTimeout(() => reject(new Error("Cancelled usage check did not return")), 1_000); })]);
    assert.equal(outcome.code, "session_cancelled", "A check that ignores cancellation cannot hold the session open.");
  } finally { if (cancellationTimeout) clearTimeout(cancellationTimeout); }
  assert.equal(ignoringGateWorker.starts(), 0); assert.equal(ignoringGate.calls.length, 0);

  const timeoutGate = controller(), timeoutGateWorker = launcher("process.exit(0)");
  let timedOutGateSawAbort = false;
  const timedOutGate = await runBoundRunnerSession({ controller: timeoutGate.host, taskId: "approved-task", launcher: timeoutGateWorker.host,
    authorizeUsage: (signal?: AbortSignal) => new Promise<boolean>((resolve) => {
      if (!signal) { resolve(false); return; }
      signal.addEventListener("abort", () => { timedOutGateSawAbort = true; resolve(false); }, { once: true });
    }), stopSignal: active, maxRuntimeMs: 250 });
  assert.equal(timedOutGate.code, "lease_expired");
  assert.equal(timedOutGateSawAbort, true, "A timed-out usage check must receive a cancellation signal.");
  assert.equal(timeoutGateWorker.starts(), 0); assert.equal(timeoutGate.calls.length, 0);

  const refreshCancel = controller(), refreshWorker = launcher("setTimeout(() => process.exit(0), 10000)"), cancelRefresh = new AbortController();
  let refreshStarted!: () => void, refreshSawAbort = false, refreshCalls = 0;
  const refreshReady = new Promise<void>((resolve) => { refreshStarted = resolve; });
  const refreshResult = runBoundRunnerSession({ controller: refreshCancel.host, taskId: "approved-task", launcher: refreshWorker.host,
    authorizeUsage: (signal?: AbortSignal) => {
      if (++refreshCalls === 1) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        refreshStarted();
        if (!signal) { resolve(false); return; }
        signal.addEventListener("abort", () => { refreshSawAbort = true; resolve(false); }, { once: true });
      });
    }, stopSignal: cancelRefresh.signal, maxRuntimeMs: 5_000 });
  let refreshTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([refreshReady, new Promise<never>((_, reject) => { refreshTimeout = setTimeout(() => reject(new Error("Usage refresh did not start")), 3_500); })]);
  } finally { if (refreshTimeout) clearTimeout(refreshTimeout); }
  cancelRefresh.abort();
  assert.equal((await refreshResult).code, "session_cancelled");
  assert.equal(refreshSawAbort, true, "Stopping a running worker must cancel an in-flight cooperative usage check.");
  assert.equal(refreshWorker.stops(), 1); assert.equal(refreshCancel.calls.some((call) => call.op === "validate"), false);

  const slowUsage = controller(), slowUsageWorker = launcher("process.exit(0)");
  assert.equal((await runBoundRunnerSession({ controller: slowUsage.host, taskId: "approved-task", launcher: slowUsageWorker.host,
    authorizeUsage: () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 1_100)),
    stopSignal: active, maxRuntimeMs: 5_000 })).code, "usage_not_authorized");
  assert.equal(slowUsage.calls.length, 0, "A delayed provider result cannot acquire a task lease.");
  assert.equal(slowUsageWorker.starts(), 0, "A stale provider result cannot launch a worker.");

  const stale = controller(), staleWorker = launcher("process.exit(0)");
  const slowTransition = { ...stale.host, transitionTask: (...args: Parameters<HostController["transitionTask"]>) => {
    const value = stale.host.transitionTask(...args);
    if (args[1] === "implementing") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_100);
    return value;
  } };
  assert.equal((await runBoundRunnerSession({ controller: slowTransition, taskId: "approved-task", launcher: staleWorker.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 5_000 })).code, "usage_not_authorized");
  assert.equal(staleWorker.starts(), 0, "An old usage check cannot authorize a late worker launch.");

  for (const lostResponse of ["throw", "invalid", "missing"] as const) {
    const uncertain = controller(), neverLaunch = launcher("process.exit(0)");
    const uncertainHost: HostController = { ...uncertain.host, transitionTask(taskId, nextState, runnerId) {
      const committed = uncertain.host.transitionTask(taskId, nextState, runnerId);
      if (nextState !== "implementing") return committed;
      if (lostResponse === "throw") throw new Error("response lost after commit");
      if (lostResponse === "missing") return undefined as unknown as ReturnType<HostController["transitionTask"]>;
      return { ok: false, code: "action_denied", message: "invalid response" };
    } };
    const outcome = await runBoundRunnerSession({ controller: uncertainHost, taskId: "approved-task", launcher: neverLaunch.host,
      authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 });
    assert.equal(outcome.code, lostResponse === "throw" ? "transition_unavailable" : "transition_denied");
    assert.deepEqual(uncertain.calls.map((call) => call.op), ["lease", "implementing", "blocked"],
      "An uncertain committed transition must be blocked before returning.");
    assert.equal(neverLaunch.starts(), 0);
  }

  const good = controller(), worker = launcher(`console.log(JSON.stringify({taskId:'other-task',runnerId:'forged',op:'release'})); process.exit(0);`);
  const success = await runBoundRunnerSession({ controller: good.host, taskId: "approved-task", launcher: worker.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 });
  assert.deepEqual(success, { ok: true, stage: "validation", code: "validation_passed" });
  assert.deepEqual(good.calls.map((call) => call.op), ["lease", "implementing", "validate"]);
  assert.ok(good.calls.every((call) => call.taskId === "approved-task"));
  assert.match(good.calls[0].runnerId, /^host-[0-9a-f-]{36}$/);
  assert.ok(good.calls.every((call) => call.runnerId === good.calls[0].runnerId), "Worker output cannot select another identity or task.");
  assert.equal(worker.stops(), 1, "Cleanup precedes validation even after successful exit.");
  const next = controller(), nextWorker = launcher("process.exit(0)");
  assert.equal((await runBoundRunnerSession({ controller: next.host, taskId: "approved-task", launcher: nextWorker.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 })).ok, true);
  assert.notEqual(next.calls[0].runnerId, good.calls[0].runnerId, "Each host-launched worker receives a distinct runner identity.");

  const failed = controller(), broken = launcher("process.exit(1)");
  assert.equal((await runBoundRunnerSession({ controller: failed.host, taskId: "approved-task", launcher: broken.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 })).stage, "worker");
  assert.deepEqual(failed.calls.map((call) => call.op), ["lease", "implementing", "blocked"]);

  const timed = controller(), slow = launcher("setTimeout(() => process.exit(0), 10000)");
  assert.equal((await runBoundRunnerSession({ controller: timed.host, taskId: "approved-task", launcher: slow.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 100 })).stage, "worker");
  assert.equal(slow.stops(), 1); assert.equal(timed.calls.some((call) => call.op === "validate"), false);

  const spending = controller(), spendWorker = launcher("setTimeout(() => process.exit(0), 10000)");
  let usageCalls = 0;
  assert.equal((await runBoundRunnerSession({ controller: spending.host, taskId: "approved-task", launcher: spendWorker.host,
    authorizeUsage: async () => ++usageCalls === 1, stopSignal: active, maxRuntimeMs: 5_000 })).code, "usage_not_authorized");
  assert.equal(usageCalls, 2, "A revoked usage gate must stop a running worker.");
  assert.equal(spendWorker.stops(), 1); assert.equal(spending.calls.some((call) => call.op === "validate"), false);

  const stalled = controller(), stalledWorker = launcher("setTimeout(() => process.exit(0), 10000)");
  let stalledCalls = 0;
  assert.equal((await runBoundRunnerSession({ controller: stalled.host, taskId: "approved-task", launcher: stalledWorker.host,
    authorizeUsage: () => ++stalledCalls === 1 ? Promise.resolve(true) : new Promise<boolean>(() => {}),
    stopSignal: active, maxRuntimeMs: 5_000 })).code, "usage_not_authorized");
  assert.equal(stalledWorker.stops(), 1); assert.equal(stalled.calls.some((call) => call.op === "validate"), false);

  const blockedGate = controller(), blockedWorker = launcher("setTimeout(() => process.exit(0), 10000)");
  let blockedCalls = 0;
  assert.equal((await runBoundRunnerSession({ controller: blockedGate.host, taskId: "approved-task", launcher: blockedWorker.host,
    authorizeUsage: async () => { if (++blockedCalls === 2) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_100); return true; },
    stopSignal: active, maxRuntimeMs: 5_000 })).code, "usage_not_authorized", "A synchronously blocked usage check cannot outrun its timeout.");
  assert.equal(blockedWorker.stops(), 1); assert.equal(blockedGate.calls.some((call) => call.op === "validate"), false);

  const beforeValidation = controller(), quickWorker = launcher("process.exit(0)");
  let finalGateCalls = 0;
  assert.equal((await runBoundRunnerSession({ controller: beforeValidation.host, taskId: "approved-task", launcher: quickWorker.host,
    authorizeUsage: async () => ++finalGateCalls === 1, stopSignal: active, maxRuntimeMs: 3_000 })).code, "usage_not_authorized");
  assert.equal(finalGateCalls, 2); assert.equal(beforeValidation.calls.some((call) => call.op === "validate"), false);

  const race = controller(), raceWorker = launcher("setTimeout(() => process.exit(0), 1200)");
  let raceCalls = 0;
  assert.equal((await runBoundRunnerSession({ controller: race.host, taskId: "approved-task", launcher: raceWorker.host,
    authorizeUsage: () => ++raceCalls === 1 ? Promise.resolve(true)
      : raceCalls === 2 ? new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500)) : Promise.resolve(true),
    stopSignal: active, maxRuntimeMs: 5_000 })).code, "usage_not_authorized");
  assert.equal(raceCalls, 2, "An in-flight rejected refresh must not be bypassed by a new successful check.");
  assert.equal(race.calls.some((call) => call.op === "validate"), false);

  const finishedDuringRefresh = controller(), shortWorker = launcher("setTimeout(() => process.exit(0), 1200)");
  let lateChecks = 0, latePermits = 0;
  const observableLauncher = { start() {
    return { ...shortWorker.host.start(), refreshUsage() { latePermits++; return true; } };
  } };
  const completed = await runBoundRunnerSession({ controller: finishedDuringRefresh.host, taskId: "approved-task", launcher: observableLauncher,
    authorizeUsage: () => ++lateChecks === 2 ? new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 500)) : Promise.resolve(true),
    stopSignal: active, maxRuntimeMs: 5_000 });
  assert.equal(completed.ok, true);
  assert.equal(latePermits, 0, "An in-flight refresh must not renew a worker after monitoring has stopped.");

  const dated = controller(), datedWorker = launcher("setTimeout(() => process.exit(0), 1800)");
  let datedCalls = 0, providerStartedAt = 0, permitCheckedAt = 0;
  const datedLauncher = { start() {
    return { ...datedWorker.host.start(), refreshUsage(checkedAt: number) { permitCheckedAt = checkedAt; return true; } };
  } };
  const datedResult = await runBoundRunnerSession({ controller: dated.host, taskId: "approved-task", launcher: datedLauncher,
    authorizeUsage: () => {
      if (++datedCalls !== 2) return Promise.resolve(true);
      providerStartedAt = performance.now();
      return new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 150));
    }, stopSignal: active, maxRuntimeMs: 5_000 });
  assert.equal(datedResult.ok, true);
  assert.ok(permitCheckedAt > 0 && permitCheckedAt <= providerStartedAt,
    "A renewed permit must be dated no later than the start of its provider check.");

  const delayed = controller(), delayedWorker = launcher("setTimeout(() => process.exit(0), 10000)");
  const slowLauncher = { start() {
    const end = Date.now() + 40;
    while (Date.now() < end) { /* simulate a slow trusted launcher */ }
    return delayedWorker.host.start();
  } };
  assert.equal((await runBoundRunnerSession({ controller: delayed.host, taskId: "approved-task", launcher: slowLauncher,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 20 })).stage, "worker");
  assert.equal(delayedWorker.stops(), 1);
  assert.equal(delayed.calls.some((call) => call.op === "validate"), false, "A late launcher must not extend the worker budget.");

  const cancelled = controller(), cancelledWorker = launcher("setTimeout(() => process.exit(0), 10000)");
  const stop = new AbortController();
  const cancelTimer = setTimeout(() => stop.abort(), 100);
  try {
    assert.equal((await runBoundRunnerSession({ controller: cancelled.host, taskId: "approved-task", launcher: cancelledWorker.host,
      authorizeUsage: async () => true, stopSignal: stop.signal, maxRuntimeMs: 3_000 })).code, "session_cancelled");
  } finally { clearTimeout(cancelTimer); }
  assert.equal(cancelledWorker.stops(), 1); assert.equal(cancelled.calls.some((call) => call.op === "validate"), false);

  const unsafe = controller(), piped = launcher("setTimeout(() => process.exit(0), 10000)", { pipes: true });
  assert.equal((await runBoundRunnerSession({ controller: unsafe.host, taskId: "approved-task", launcher: piped.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 })).code, "worker_invalid");
  assert.equal(unsafe.calls.some((call) => call.op === "validate"), false);

  const unguarded = controller(), unguardedWorker = launcher("setTimeout(() => process.exit(0), 10000)", { unguarded: true });
  assert.equal((await runBoundRunnerSession({ controller: unguarded.host, taskId: "approved-task", launcher: unguardedWorker.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 })).code, "worker_invalid");
  assert.equal(unguardedWorker.stops(), 1, "A worker without the private control pipe must be stopped.");
  assert.equal(unguarded.calls.some((call) => call.op === "validate"), false);

  const noRenewal = controller(), noRenewalWorker = launcher("setTimeout(() => process.exit(0), 10000)");
  const noRenewalLauncher = { start() {
    return { ...noRenewalWorker.host.start(), refreshUsage: undefined } as unknown as ReturnType<typeof noRenewalWorker.host.start>;
  } };
  assert.equal((await runBoundRunnerSession({ controller: noRenewal.host, taskId: "approved-task", launcher: noRenewalLauncher,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 })).code, "worker_invalid");
  assert.equal(noRenewalWorker.stops(), 1, "A worker without permit renewal must be stopped.");
  assert.equal(noRenewal.calls.some((call) => call.op === "validate"), false);

  const wrongPipe = controller(), wrongPipeWorker = launcher("setTimeout(() => process.exit(0), 10000)");
  const unrelatedPipe = new PassThrough();
  const wrongPipeLauncher = { start() { return { ...wrongPipeWorker.host.start(), privateControl: unrelatedPipe }; } };
  try {
    assert.equal((await runBoundRunnerSession({ controller: wrongPipe.host, taskId: "approved-task", launcher: wrongPipeLauncher,
      authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 })).code, "worker_invalid");
  } finally { unrelatedPipe.destroy(); }
  assert.equal(wrongPipeWorker.stops(), 1, "A mismatched private control pipe must stop the worker.");
  assert.equal(wrongPipe.calls.some((call) => call.op === "validate"), false);

  const closedPipe = controller(), closedPipeWorker = launcher("setTimeout(() => process.exit(0), 10000)");
  const closedPipeLauncher = { start() {
    const started = closedPipeWorker.host.start(); started.child.stdin!.destroy(); return started;
  } };
  assert.equal((await runBoundRunnerSession({ controller: closedPipe.host, taskId: "approved-task", launcher: closedPipeLauncher,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 })).code, "worker_invalid");
  assert.equal(closedPipeWorker.stops(), 1, "A closed private control pipe must stop the worker.");
  assert.equal(closedPipe.calls.some((call) => call.op === "validate"), false);

  const uncertain = controller(), badCleanup = launcher("process.exit(0)", { cleanupFails: true });
  assert.equal((await runBoundRunnerSession({ controller: uncertain.host, taskId: "approved-task", launcher: badCleanup.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000, maxRetries: 2 })).code, "cleanup_unconfirmed");
  assert.equal(badCleanup.starts(), 1, "A worker whose cleanup is unconfirmed must never be retried.");
  assert.equal(uncertain.calls.some((call) => call.op === "validate"), false);

  const store = openAuthorityRecordStore(":memory:");
  const at = new Date().toISOString();
  const authority: StandingAuthority = { id: "real-authority", approvedGoal: "Test bounded work", state: "active",
    repositoryRemote: candidate.repositoryRemote, targetBranch: "main", allowedSystems: ["ui"], excludedSystems: [],
    allowedActions: ["implement-in-branch", "validate"], policyVersion: "fixture", maxConcurrentTasks: 1,
    maxAttemptsPerTask: 2, maxRuntimeMinutes: 1, maxChangedFiles: 2, subscriptionOnly: true, maxExtraMonthlySpendUsd: 0,
    approvedTasks: [{ taskId: "real-task", title: "Fixture", system: "ui", allowedActions: ["implement-in-branch", "validate"] }],
    acceptanceCriteria: [{ id: "test", description: "Checks pass" }], approvedAt: at };
  try {
    store.initialiseAuthority(authority);
    store.initialiseTask({ id: "real-task", authorityId: authority.id, title: "Fixture", system: "ui",
      requestedActions: ["implement-in-branch", "validate"], state: "authorised", attempts: 0,
      createdAt: at, updatedAt: at, implementerId: "" });
    const realWorker = launcher("process.exit(0)");
    const observed = await runBoundRunnerSession({ controller: createAuthorityController(authority.id, store.records),
      taskId: "real-task", launcher: realWorker.host, authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000 });
    assert.equal(observed.code, "validation_denied", "The real controller cannot claim validation without a host validator.");
    assert.equal(store.records.getTaskRecord(authority.id, "real-task")?.task.state, "blocked");
  } finally { store.close(); }

  // Exercise the durable controller rather than a permissive mock: the same
  // session must retain its lease and consume an authorised retry attempt.
  const retryStore = openAuthorityRecordStore(":memory:");
  const retryActions = ["implement-in-branch", "validate", "retry-branch-failure"] as const;
  const retryAuthority: StandingAuthority = { ...authority, id: "retry-authority", allowedActions: [...retryActions],
    approvedTasks: [{ taskId: "retry-task", title: "Fixture", system: "ui", allowedActions: [...retryActions] }] };
  try {
    retryStore.initialiseAuthority(retryAuthority);
    retryStore.initialiseTask({ id: "retry-task", authorityId: retryAuthority.id, title: "Fixture", system: "ui",
      requestedActions: [...retryActions], state: "authorised", attempts: 0, createdAt: at, updatedAt: at, implementerId: "" });
    const first = launcher("process.exit(1)"), second = launcher("process.exit(0)");
    let starts = 0;
    const retryLauncher = { start() {
      starts++;
      if (starts === 1) return first.host.start();
      assert.equal(first.stops(), 1, "The previous process tree must be stopped before another launch.");
      return second.host.start();
    } };
    const retried = await runBoundRunnerSession({ controller: createAuthorityController(retryAuthority.id, retryStore.records),
      taskId: "retry-task", launcher: retryLauncher, authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000, maxRetries: 1 });
    assert.equal(starts, 2, "An explicitly approved retry must start another worker in the same session.");
    assert.equal(retried.code, "validation_denied", "A retry cannot bypass the trusted validation requirement.");
    const saved = retryStore.records.getTaskRecord(retryAuthority.id, "retry-task")?.task;
    assert.equal(saved?.attempts, 1, "The durable authority must record the retry.");
    assert.equal(saved?.state, "blocked");
    assert.equal(saved?.implementerId, saved?.lease?.runnerId, "The retry must retain the original leased actor.");
  } finally { retryStore.close(); }

  const deniedRetry = controller(), retryWorker = launcher("process.exit(1)");
  const denyHost: HostController = { ...deniedRetry.host, transitionTask(taskId, nextState, runnerId) {
    if (nextState === "authorised") return { ok: false, code: "action_denied", message: "retry not approved" };
    return deniedRetry.host.transitionTask(taskId, nextState, runnerId);
  } };
  assert.equal((await runBoundRunnerSession({ controller: denyHost, taskId: "approved-task", launcher: retryWorker.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000, maxRetries: 1 })).code, "retry_denied");
  assert.equal(retryWorker.starts(), 1, "The host retry option must not override the authority's permissions.");

  for (const lostResponse of ["throw", "invalid", "missing"] as const) {
    const uncertainRetry = controller(), failedWorker = launcher("process.exit(1)");
    const uncertainHost: HostController = { ...uncertainRetry.host, transitionTask(taskId, nextState, runnerId) {
      const committed = uncertainRetry.host.transitionTask(taskId, nextState, runnerId);
      if (nextState !== "authorised") return committed;
      if (lostResponse === "throw") throw new Error("response lost after commit");
      if (lostResponse === "missing") return undefined as unknown as ReturnType<HostController["transitionTask"]>;
      return { ok: false, code: "action_denied", message: "invalid response" };
    } };
    const outcome = await runBoundRunnerSession({ controller: uncertainHost, taskId: "approved-task", launcher: failedWorker.host,
      authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000, maxRetries: 1 });
    assert.equal(outcome.code, lostResponse === "throw" ? "retry_unavailable" : "retry_denied");
    assert.deepEqual(uncertainRetry.calls.map((call) => call.op), ["lease", "implementing", "blocked", "authorised", "blocked"],
      "An uncertain committed retry must be blocked before returning.");
    assert.equal(failedWorker.starts(), 1, "An uncertain retry must not launch a second worker.");
  }

  const noRetryBudget = controller(), failedWithNoBudget = launcher("process.exit(1)");
  assert.equal((await runBoundRunnerSession({ controller: noRetryBudget.host, taskId: "approved-task", launcher: failedWithNoBudget.host,
    authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000, maxRetries: 0 })).code, "worker_failed");
  assert.equal(failedWithNoBudget.starts(), 1, "Retries are opt-in and bounded by the host.");

  for (const exitCode of [2, 3, 4]) {
    const stopped = controller(), supervisor = launcher(`process.exit(${exitCode})`);
    assert.equal((await runBoundRunnerSession({ controller: stopped.host, taskId: "approved-task", launcher: supervisor.host,
      authorizeUsage: async () => true, stopSignal: active, maxRuntimeMs: 3_000, maxRetries: 1 })).code, "worker_failed_or_timed_out");
    assert.equal(supervisor.starts(), 1, "Supervisor loss, timeout or permit expiry must never trigger a retry.");
  }

  const staleRetry = controller(), staleRetryWorker = launcher("setTimeout(() => process.exit(1), 1200)");
  let staleCalls = 0;
  assert.equal((await runBoundRunnerSession({ controller: staleRetry.host, taskId: "approved-task", launcher: staleRetryWorker.host,
    authorizeUsage: () => ++staleCalls === 1 ? Promise.resolve(true)
      : new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500)),
    stopSignal: active, maxRuntimeMs: 5_000, maxRetries: 1 })).code, "usage_not_authorized");
  assert.equal(staleRetryWorker.starts(), 1, "An in-flight failed spending check must prevent retry.");
  assert.equal(staleRetry.calls.some((call) => call.op === "authorised"), false);

  const revokedRetry = controller(), revokedRetryWorker = launcher("process.exit(1)");
  let revokedChecks = 0;
  assert.equal((await runBoundRunnerSession({ controller: revokedRetry.host, taskId: "approved-task", launcher: revokedRetryWorker.host,
    authorizeUsage: async () => ++revokedChecks === 1, stopSignal: active, maxRuntimeMs: 3_000, maxRetries: 1 })).code, "usage_not_authorized");
  assert.equal(revokedRetryWorker.starts(), 1, "A revoked spending check must prevent the second worker from starting.");
  assert.deepEqual(revokedRetry.calls.map((call) => call.op), ["lease", "implementing", "blocked", "authorised", "blocked"],
    "A retry denied before launch must return the task to blocked state.");

  const expiredBudget = controller(), lateWorker = launcher("process.exit(0)");
  assert.equal((await runBoundRunnerSession({ controller: expiredBudget.host, taskId: "approved-task", launcher: lateWorker.host,
    authorizeUsage: () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 100)),
    stopSignal: active, maxRuntimeMs: 30, maxRetries: 1 })).code, "lease_expired");
  assert.equal(lateWorker.starts(), 0, "An initial spending check cannot extend the session deadline.");
  assert.equal(expiredBudget.calls.length, 0, "A spending check that exhausted the budget cannot strand a task lease.");
  console.log("Host-bound runner session: passed");
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
