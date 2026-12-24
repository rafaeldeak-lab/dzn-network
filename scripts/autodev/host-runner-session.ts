import { randomUUID } from "node:crypto";
import { ChildProcess } from "node:child_process";
import { performance } from "node:perf_hooks";
import type { Readable, Writable } from "node:stream";
import type { AuthorityController } from "./standing-authority";
import { hasAuthorityStoreCheckpoint, isWindowsWatchdogLauncher, type WatchdogLaunchBinding } from "./windows-watchdog-launcher";
import { checkProtectedOfflinePermit, claimProtectedOfflineController } from "./protected-offline-permit";

type HostController = Pick<AuthorityController, "acquireTaskLease" | "transitionTask" | "runCandidateValidation">;

/**
 * This interface is provisioned by the trusted host, never by task code.
 * A launcher must start promptly and supply OS isolation, a minimal environment,
 * and a reliable way to stop the entire worker process tree. This module cannot
 * verify those properties and must not be used as a production runner until
 * they are proven.
 */
type HostLauncher = {
  // privateControl must terminate at a trusted supervisor and
  // must never be inherited by or otherwise exposed to the sandboxed worker.
  start(deadlineMs: number, usageCheckedAt: number, binding?: WatchdogLaunchBinding): { child: ChildProcess; privateControl?: Writable; privateReady?: Readable; refreshUsage(usageCheckedAt: number): boolean; stopTree(): Promise<void> };
};

type SessionResult = Readonly<{
  ok: boolean;
  stage: "usage" | "lease" | "transition" | "launch" | "worker" | "cleanup" | "validation";
  code: string;
}>;

// The protected host and its no-network isolation are not yet verified on an
// installed service. Reservations alone must never open this gate.
export function windowsOfflineDispatchEnabled(): boolean { return false; }

function result(stage: SessionResult["stage"], code: string, ok = false): SessionResult {
  return Object.freeze({ ok, stage, code });
}

/**
 * Host-only Windows entry point. Reject unknown launchers before acquiring a
 * lease or starting a process. Require a store-created checkpoint as well.
 * Neither identity proves host-selected binaries, ACLs, spend or release safety.
 * This production-facing entry point stays closed until there is an enforced,
 * host-owned zero-extra-spend boundary. In particular, a callback returning
 * true is not proof of that boundary and must not be allowed to start work.
 */
export async function runWindowsWatchdogSession(options: Parameters<typeof runBoundRunnerSession>[0], permit?: unknown): Promise<SessionResult> {
  if (!options) return result("launch", "untrusted_launcher");
  const launcher = options.launcher;
  if (!isWindowsWatchdogLauncher(launcher)) return result("launch", "untrusted_launcher");
  if (!hasAuthorityStoreCheckpoint(launcher)) return result("launch", "checkpoint_required");
  if (!windowsOfflineDispatchEnabled()) return result("usage", "spending_boundary_unavailable");
  const controller = options.stopSignal instanceof AbortSignal
    ? claimProtectedOfflineController(permit, launcher, options.taskId, options.stopSignal) : undefined;
  if (!controller) {
    return result("usage", "dispatch_reservation_unavailable");
  }
  // Never trust a caller-supplied usage callback. The host-created permit is
  // bound to one launcher, durable reservation, task and protected journal.
  return runBoundRunnerSession({ ...options, controller,
    authorizeUsage: async (signal) => windowsOfflineDispatchEnabled() && checkProtectedOfflinePermit(permit, launcher, options.taskId, signal) });
}

async function bounded<T>(operation: Promise<T>, milliseconds: number): Promise<{ completed: true; value: T } | { completed: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = performance.now() + milliseconds;
  try {
    return await Promise.race([
      // Timers cannot run while the event loop is blocked. Recheck against a
      // monotonic clock when the operation actually settles so an overdue
      // result cannot win the race merely because its timer was delayed.
      operation.then((value) => performance.now() < deadline ? { completed: true as const, value } : { completed: false as const }),
      new Promise<{ completed: false }>((resolve) => { timer = setTimeout(() => resolve({ completed: false }), milliseconds); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}

// A trusted provider should honor this signal and stop its own work. The host
// still needs to contain providers that ignore cancellation; a signal alone is
// not a process, network, or spending boundary.
async function checkedUsage(check: (signal: AbortSignal) => Promise<boolean>, milliseconds: number,
  stopSignal: AbortSignal): Promise<{ completed: true; value: boolean } | { completed: false; reason: "cancelled" | "timeout" | "error" }> {
  const controller = new AbortController();
  const deadline = performance.now() + milliseconds;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { completed: true; value: boolean } | { completed: false; reason: "cancelled" | "timeout" | "error" }) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      stopSignal.removeEventListener("abort", onStop);
      if (!result.completed) controller.abort();
      resolve(result);
    };
    const onStop = () => finish({ completed: false, reason: "cancelled" });
    const timer = setTimeout(() => finish({ completed: false, reason: "timeout" }), milliseconds);
    if (stopSignal.aborted) { onStop(); return; }
    stopSignal.addEventListener("abort", onStop, { once: true });
    if (stopSignal.aborted) { onStop(); return; }
    Promise.resolve().then(() => controller.signal.aborted ? false : check(controller.signal)).then((value) => {
      if (stopSignal.aborted) finish({ completed: false, reason: "cancelled" });
      else if (performance.now() >= deadline) finish({ completed: false, reason: "timeout" });
      else finish({ completed: true, value });
    }, () => finish({ completed: false, reason: "error" }));
  });
}

/**
 * Bind one host-selected task and host-generated runner ID to one launched
 * worker. The worker receives no controller handle and cannot choose either
 * identifier. A host-provisioned usage gate is mandatory; no production
 * implementation of the zero-extra-spend gate is supplied here. Periodic
 * checks cannot prevent spending between checks. The host must also abort the
 * signal on revocation or loss of spending assurance. This does
 * not implement scheduling, process isolation, candidate capture or release.
 */
type SessionOptions = {
  controller: HostController;
  taskId: string;
  authorizeUsage?: (signal: AbortSignal) => Promise<boolean>;
  launcher?: HostLauncher;
  stopSignal?: AbortSignal;
  maxRuntimeMs: number;
  /** Host-selected cap; the authority must also explicitly allow each retry. */
  maxRetries?: number;
};

export async function runBoundRunnerSession(options: SessionOptions): Promise<SessionResult> {
  if (!options) return result("usage", "host_configuration_missing");
  const session: SessionOptions = { controller: options.controller, taskId: options.taskId, authorizeUsage: options.authorizeUsage,
    launcher: options.launcher, stopSignal: options.stopSignal, maxRuntimeMs: options.maxRuntimeMs, maxRetries: options.maxRetries };
  if (!Number.isSafeInteger(session.maxRuntimeMs) || session.maxRuntimeMs < 1 || session.maxRuntimeMs > 300_000
    || !Number.isSafeInteger(session.maxRetries ?? 0) || (session.maxRetries ?? 0) < 0 || (session.maxRetries ?? 0) > 2) {
    return result("usage", "host_configuration_missing");
  }
  // Retain one host-generated identity and one monotonic budget across attempts.
  // No identity or retry decision is supplied by the sandboxed worker.
  const runnerId = `host-${randomUUID()}`;
  const deadline = performance.now() + session.maxRuntimeMs;
  const maximumRetries = session.maxRetries ?? 0;
  for (let attempt = 0; ; attempt++) {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) {
      if (attempt > 0) { try { session.controller.transitionTask(session.taskId, "blocked", runnerId); } catch { /* host reconciliation required */ } }
      return result("lease", "lease_expired");
    }
    const outcome = await runBoundRunnerAttempt({ ...session, maxRuntimeMs: remaining }, runnerId, deadline);
    if (attempt > 0 && !outcome.ok && ["usage", "lease", "transition"].includes(outcome.stage)) {
      // A retry may have been authorised just before the gate, lease, or
      // transition became unavailable. Do not leave it silently runnable.
      try { session.controller.transitionTask(session.taskId, "blocked", runnerId); } catch { /* host reconciliation required */ }
    }
    // Only a nonzero worker exit after confirmed process-tree cleanup is
    // retryable. Timeouts, cancellation, failed spending checks, validation
    // and uncertain cleanup always remain blocked.
    if (outcome.code !== "worker_failed" || attempt >= maximumRetries || session.stopSignal?.aborted) return outcome;
    if (performance.now() >= deadline) return result("lease", "lease_expired");
    let retry: ReturnType<HostController["transitionTask"]>;
    try { retry = session.controller.transitionTask(session.taskId, "authorised", runnerId); }
    catch {
      // The transition may have committed before its response was lost.
      // Return it to blocked state rather than leaving an authorised retry.
      try { session.controller.transitionTask(session.taskId, "blocked", runnerId); } catch { /* host reconciliation required */ }
      return result("transition", "retry_unavailable");
    }
    if (!retry || !retry.ok || retry.task?.id !== session.taskId || retry.task.state !== "authorised"
      || retry.task.implementerId !== runnerId || retry.task.lease?.runnerId !== runnerId) {
      try { session.controller.transitionTask(session.taskId, "blocked", runnerId); } catch { /* host reconciliation required */ }
      return result("transition", "retry_denied");
    }
  }
}

async function runBoundRunnerAttempt(options: SessionOptions, runnerId: string, sessionDeadline: number): Promise<SessionResult> {
  const { controller, taskId, authorizeUsage, launcher, stopSignal, maxRuntimeMs } = options;
  if (typeof taskId !== "string" || !taskId.trim() || typeof authorizeUsage !== "function"
    || !launcher || typeof launcher.start !== "function" || !(stopSignal instanceof AbortSignal) || !Number.isSafeInteger(maxRuntimeMs)
    || maxRuntimeMs < 1 || maxRuntimeMs > 300_000) return result("usage", "host_configuration_missing");
  if (stopSignal.aborted) return result("usage", "session_cancelled");
  let usageCheckedAt: number;
  try {
    // The provider may have sampled its state as soon as the check began.
    // Count the time spent waiting for it against the authorization lifetime.
    usageCheckedAt = performance.now();
    const usageBudget = Math.min(5_000, Math.max(1, Math.floor(sessionDeadline - usageCheckedAt)));
    const gate = await checkedUsage(authorizeUsage, usageBudget, stopSignal);
    if (stopSignal.aborted) return result("usage", "session_cancelled");
    if (performance.now() >= sessionDeadline || (!gate.completed && gate.reason === "timeout" && usageBudget < 5_000)) return result("lease", "lease_expired");
    if (!gate.completed || gate.value !== true || performance.now() - usageCheckedAt >= 1_000) return result("usage", "usage_not_authorized");
  } catch { return result("usage", "usage_not_authorized"); }
  if (stopSignal.aborted) return result("usage", "session_cancelled");

  let claim: ReturnType<HostController["acquireTaskLease"]>;
  try { claim = controller.acquireTaskLease(taskId, runnerId); }
  catch { return result("lease", "lease_unavailable"); }
  if (!claim.ok || claim.task?.id !== taskId || claim.task.state !== "authorised"
    || claim.task.implementerId !== runnerId || claim.task.lease?.runnerId !== runnerId) return result("lease", "lease_denied");
  const expiresAt = Date.parse(claim.task.lease.expiresAt);
  const deadline = Date.parse(claim.task.lease.runtimeDeadline ?? claim.task.lease.expiresAt);
  const hostDeadline = Date.now() + Math.max(0, Math.floor(sessionDeadline - performance.now()));
  const remaining = Math.min(expiresAt, deadline, hostDeadline) - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) {
    try { controller.transitionTask(taskId, "blocked", runnerId); } catch { /* host reconciliation required */ }
    return result("lease", "lease_expired");
  }

  function blockTask() {
    try { controller.transitionTask(taskId, "blocked", runnerId); } catch { /* The host must reconcile revoked or unavailable state. */ }
  }
  let transition: ReturnType<HostController["transitionTask"]>;
  try { transition = controller.transitionTask(taskId, "implementing", runnerId); }
  catch { blockTask(); return result("transition", "transition_unavailable"); }
  if (!transition || !transition.ok || transition.task?.id !== taskId || transition.task.state !== "implementing"
    || transition.task.lease?.runnerId !== runnerId) { blockTask(); return result("transition", "transition_denied"); }
  if (stopSignal.aborted) { blockTask(); return result("worker", "session_cancelled"); }
  if (performance.now() - usageCheckedAt >= 1_000) { blockTask(); return result("usage", "usage_not_authorized"); }
  if (Math.min(expiresAt, deadline, hostDeadline) <= Date.now()) {
    blockTask(); return result("lease", "lease_expired");
  }

  let worker: ReturnType<HostLauncher["start"]>;
  try { worker = launcher.start(Math.min(expiresAt, deadline, hostDeadline), usageCheckedAt, Object.freeze({ taskId, runnerId })); }
  catch { blockTask(); return result("launch", "worker_unavailable"); }
  if (!worker || typeof worker !== "object") { blockTask(); return result("launch", "worker_invalid"); }
  const { child, stopTree, privateControl, privateReady, refreshUsage } = worker;
  if (child instanceof ChildProcess) child.on("error", () => { /* observed below or rejected as invalid */ });
  const descriptors = child instanceof ChildProcess ? Array.from(child.stdio) : [];
  if (!(child instanceof ChildProcess) || !Number.isSafeInteger(child.pid) || !child.pid || child.pid < 1
    || typeof stopTree !== "function" || descriptors.length !== 3 || child.connected
    || child.stdin === null || child.stdin !== privateControl || child.stdin.destroyed || !child.stdin.writable
    || typeof refreshUsage !== "function" || child.stderr !== null
    || (child.stdout === null ? privateReady !== undefined
      : !isWindowsWatchdogLauncher(launcher) || !hasAuthorityStoreCheckpoint(launcher) || child.stdout !== privateReady)) {
    let cleaned = false;
    try {
      if (typeof stopTree === "function") cleaned = (await bounded(Promise.resolve().then(() => stopTree.call(worker)), 5_000)).completed;
      else if (child instanceof ChildProcess) child.kill();
    } catch { /* cleanup was not confirmed */ }
    blockTask(); return cleaned ? result("launch", "worker_invalid") : result("cleanup", "cleanup_unconfirmed");
  }

  const exit = new Promise<{ kind: "exit"; code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("error", () => resolve({ kind: "exit", code: null, signal: null }));
    child.once("close", (code, signal) => resolve({ kind: "exit", code, signal }));
  });
  let onStop: (() => void) | undefined;
  const stoppedSignal = new Promise<{ kind: "cancelled" }>((resolve) => {
    onStop = () => resolve({ kind: "cancelled" });
    stopSignal.addEventListener("abort", onStop, { once: true });
    if (stopSignal.aborted) onStop();
  });
  // A host-supplied check is periodically refreshed while the child is running.
  // Failure, rejection, and a stalled check all deny further work. This bounds
  // stale assurance; it cannot guarantee zero spend between checks.
  let monitoring = true;
  let usageTimer: ReturnType<typeof setTimeout> | undefined;
  let usagePending: Promise<{ completed: true; value: boolean } | { completed: false }> | undefined;
  const usageLost = new Promise<{ kind: "usage_lost" }>((resolve) => {
    const refresh = () => {
      usageTimer = setTimeout(async () => {
        if (!monitoring) return;
        const checkedAt = performance.now();
        usagePending = checkedUsage(authorizeUsage, 1_000, stopSignal).catch(() => ({ completed: false as const }));
        const check = await usagePending;
        if (!monitoring) return;
        if (!check.completed || check.value !== true) { if (monitoring) resolve({ kind: "usage_lost" }); return; }
        try {
          if (!refreshUsage.call(worker, checkedAt)) { if (monitoring) resolve({ kind: "usage_lost" }); return; }
        } catch { if (monitoring) resolve({ kind: "usage_lost" }); return; }
        usagePending = undefined;
        if (monitoring) refresh();
      }, 1_000);
    };
    refresh();
  });
  const timeLeft = Math.min(expiresAt, deadline, hostDeadline) - Date.now();
  const finished = timeLeft > 0
    ? await bounded(Promise.race([exit, stoppedSignal, usageLost]), timeLeft)
    : { completed: false as const };
  monitoring = false;
  if (usageTimer) clearTimeout(usageTimer);
  if (onStop) stopSignal.removeEventListener("abort", onStop);
  // Stop the whole tree even after a clean parent exit; validation must not
  // race a surviving descendant. Failure to prove cleanup denies validation.
  try {
    const stopped = await bounded(Promise.resolve().then(() => stopTree.call(worker)), 5_000);
    if (!stopped.completed) { blockTask(); return result("cleanup", "cleanup_unconfirmed"); }
  } catch { blockTask(); return result("cleanup", "cleanup_unconfirmed"); }
  if (stopSignal.aborted || (finished.completed && finished.value.kind === "cancelled")) {
    blockTask(); return result("worker", "session_cancelled");
  }
  if (finished.completed && finished.value.kind === "usage_lost") {
    blockTask(); return result("usage", "usage_not_authorized");
  }
  // The worker may exit just as a refresh is pending. Recheck after cleanup
  // so a stale or failed gate cannot admit a retry or candidate to validation.
  try {
    if (usagePending) {
      const pending = await usagePending;
      if (!pending.completed || pending.value !== true) {
        blockTask(); return result("usage", "usage_not_authorized");
      }
    }
    if (!finished.completed || finished.value.kind !== "exit" || finished.value.code === null || finished.value.signal) {
      blockTask(); return result("worker", "worker_failed_or_timed_out");
    }
    if (finished.value.code !== 0) {
      // The Windows watchdog reserves 1 for a worker failure; 2, 3 and 4
      // represent host loss, deadline and permit expiry and are never retryable.
      blockTask(); return result("worker", finished.value.code === 1 ? "worker_failed" : "worker_failed_or_timed_out");
    }
    const check = await checkedUsage(authorizeUsage, 1_000, stopSignal);
    if (!check.completed || check.value !== true || stopSignal.aborted
      || Math.min(expiresAt, deadline, hostDeadline) <= Date.now()) {
      blockTask(); return result("usage", "usage_not_authorized");
    }
  } catch { blockTask(); return result("usage", "usage_not_authorized"); }

  try {
    const validation = controller.runCandidateValidation(taskId, runnerId);
    if (!validation.ok || validation.task?.id !== taskId || validation.task.state !== "validating"
      || validation.task.lease?.runnerId !== runnerId || !validation.candidate) {
      blockTask(); return result("validation", "validation_denied");
    }
    return result("validation", "validation_passed", true);
  } catch { blockTask(); return result("validation", "validation_unavailable"); }
}
