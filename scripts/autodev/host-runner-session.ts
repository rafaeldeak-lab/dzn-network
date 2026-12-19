import { randomUUID } from "node:crypto";
import { ChildProcess } from "node:child_process";
import type { AuthorityController } from "./standing-authority";

type HostController = Pick<AuthorityController, "acquireTaskLease" | "transitionTask" | "runCandidateValidation">;

/**
 * This interface is provisioned by the trusted host, never by task code.
 * A launcher must start promptly and supply OS isolation, a minimal environment,
 * and a reliable way to stop the entire worker process tree. This module cannot
 * verify those properties and must not be used as a production runner until
 * they are proven.
 */
type HostLauncher = {
  start(): { child: ChildProcess; stopTree(): Promise<void> };
};

type SessionResult = Readonly<{
  ok: boolean;
  stage: "usage" | "lease" | "transition" | "launch" | "worker" | "cleanup" | "validation";
  code: string;
}>;

function result(stage: SessionResult["stage"], code: string, ok = false): SessionResult {
  return Object.freeze({ ok, stage, code });
}

async function bounded<T>(operation: Promise<T>, milliseconds: number): Promise<{ completed: true; value: T } | { completed: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation.then((value) => ({ completed: true as const, value })),
      new Promise<{ completed: false }>((resolve) => { timer = setTimeout(() => resolve({ completed: false }), milliseconds); }),
    ]);
  } finally { if (timer) clearTimeout(timer); }
}

/**
 * Bind one host-selected task and host-generated runner ID to one launched
 * worker. The worker receives no controller handle and cannot choose either
 * identifier. A host-provisioned usage gate is mandatory; no production
 * implementation of the zero-extra-spend gate is supplied here. The host must
 * also abort the signal on revocation or loss of spending assurance. This does
 * not implement scheduling, process isolation, candidate capture or release.
 */
export async function runBoundRunnerSession(options: {
  controller: HostController;
  taskId: string;
  authorizeUsage?: () => Promise<boolean>;
  launcher?: HostLauncher;
  stopSignal?: AbortSignal;
  maxRuntimeMs: number;
}): Promise<SessionResult> {
  const { controller, taskId, authorizeUsage, launcher, stopSignal, maxRuntimeMs } = options;
  if (typeof taskId !== "string" || !taskId.trim() || typeof authorizeUsage !== "function"
    || !launcher || typeof launcher.start !== "function" || !(stopSignal instanceof AbortSignal) || !Number.isSafeInteger(maxRuntimeMs)
    || maxRuntimeMs < 1 || maxRuntimeMs > 300_000) return result("usage", "host_configuration_missing");
  if (stopSignal.aborted) return result("usage", "session_cancelled");
  try {
    const gate = await bounded(Promise.resolve().then(authorizeUsage), 5_000);
    if (!gate.completed || gate.value !== true) return result("usage", "usage_not_authorized");
  } catch { return result("usage", "usage_not_authorized"); }
  if (stopSignal.aborted) return result("usage", "session_cancelled");

  const runnerId = `host-${randomUUID()}`;
  let claim: ReturnType<HostController["acquireTaskLease"]>;
  try { claim = controller.acquireTaskLease(taskId, runnerId); }
  catch { return result("lease", "lease_unavailable"); }
  if (!claim.ok || claim.task?.id !== taskId || claim.task.state !== "authorised"
    || claim.task.implementerId !== runnerId || claim.task.lease?.runnerId !== runnerId) return result("lease", "lease_denied");
  const expiresAt = Date.parse(claim.task.lease.expiresAt);
  const deadline = Date.parse(claim.task.lease.runtimeDeadline ?? claim.task.lease.expiresAt);
  const hostDeadline = Date.now() + maxRuntimeMs;
  const remaining = Math.min(expiresAt, deadline, hostDeadline) - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return result("lease", "lease_expired");

  function blockTask() {
    try { controller.transitionTask(taskId, "blocked", runnerId); } catch { /* The host must reconcile revoked or unavailable state. */ }
  }
  let transition: ReturnType<HostController["transitionTask"]>;
  try { transition = controller.transitionTask(taskId, "implementing", runnerId); }
  catch { return result("transition", "transition_unavailable"); }
  if (!transition.ok || transition.task?.id !== taskId || transition.task.state !== "implementing"
    || transition.task.lease?.runnerId !== runnerId) return result("transition", "transition_denied");
  if (stopSignal.aborted) { blockTask(); return result("worker", "session_cancelled"); }
  if (Math.min(expiresAt, deadline, hostDeadline) <= Date.now()) {
    blockTask(); return result("lease", "lease_expired");
  }

  let worker: ReturnType<HostLauncher["start"]>;
  try { worker = launcher.start(); }
  catch { blockTask(); return result("launch", "worker_unavailable"); }
  if (!worker || typeof worker !== "object") { blockTask(); return result("launch", "worker_invalid"); }
  const { child, stopTree } = worker;
  if (child instanceof ChildProcess) child.on("error", () => { /* observed below or rejected as invalid */ });
  const descriptors = child instanceof ChildProcess ? Array.from(child.stdio) : [];
  if (!(child instanceof ChildProcess) || !Number.isSafeInteger(child.pid) || !child.pid || child.pid < 1
    || typeof stopTree !== "function" || descriptors.length !== 3 || child.connected
    || child.stdin !== null || child.stdout !== null || child.stderr !== null) {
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
  const timeLeft = Math.min(expiresAt, deadline, hostDeadline) - Date.now();
  const finished = timeLeft > 0
    ? await bounded(Promise.race([exit, stoppedSignal]), timeLeft)
    : { completed: false as const };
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
  if (!finished.completed || finished.value.kind !== "exit" || finished.value.code !== 0 || finished.value.signal) {
    blockTask(); return result("worker", "worker_failed_or_timed_out");
  }

  try {
    const validation = controller.runCandidateValidation(taskId, runnerId);
    if (!validation.ok || validation.task?.id !== taskId || validation.task.state !== "validating"
      || validation.task.lease?.runnerId !== runnerId || !validation.candidate) {
      blockTask(); return result("validation", "validation_denied");
    }
    return result("validation", "validation_passed", true);
  } catch { blockTask(); return result("validation", "validation_unavailable"); }
}
