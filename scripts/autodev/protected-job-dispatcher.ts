import { isProtectedAuthorityStore, type openProtectedAuthorityStore } from "./protected-authority-store";
import { createAuthorityController } from "./standing-authority";
import { runWindowsWatchdogSession, windowsOfflineDispatchEnabled } from "./host-runner-session";
import { hasBoundAuthorityStoreCheckpoint } from "./windows-watchdog-launcher";
import { isOfflineProposalLauncher } from "./offline-proposal-launcher";
import { reserveProtectedOfflinePermit } from "./protected-offline-permit";

type SessionOptions = Parameters<typeof runWindowsWatchdogSession>[0];
type SessionResult = Awaited<ReturnType<typeof runWindowsWatchdogSession>>;

/**
 * Select a real approved job from the service's protected journal and pass it
 * to the Windows job entry. No task input chooses the store or controller.
 * This does not create worktrees, prove sandbox isolation or spend safety, or
 * publish. The Windows entry currently denies every launch until the concrete
 * spending boundary is available, including for jobs selected here.
 */
export async function dispatchNextProtectedJob(options: {
  store: ReturnType<typeof openProtectedAuthorityStore>;
  authorityId: string;
  launcher: SessionOptions["launcher"];
  stopSignal: AbortSignal;
  maxRuntimeMs: number;
}): Promise<SessionResult> {
  const denied = (stage: SessionResult["stage"], code: string): SessionResult => Object.freeze({ ok: false, stage, code });
  try {
    if (!options) return denied("lease", "protected_store_required");
    const { store, authorityId, launcher, stopSignal, maxRuntimeMs } = options;
    if (!isProtectedAuthorityStore(store)) return denied("lease", "protected_store_required");
    if (typeof authorityId !== "string" || !authorityId.trim() || authorityId.length > 200
      || !(stopSignal instanceof AbortSignal) || !Number.isSafeInteger(maxRuntimeMs)
      || maxRuntimeMs < 1 || maxRuntimeMs > 300_000) return denied("lease", "host_configuration_missing");
    if (stopSignal.aborted) return denied("usage", "session_cancelled");
    const next = store.nextDispatchableTask(authorityId);
    if (next.status === "empty") return denied("lease", "no_approved_job");
    if (next.status !== "ready") return denied("lease", "queue_unavailable");
    if (!isOfflineProposalLauncher(launcher) || !hasBoundAuthorityStoreCheckpoint(launcher, store, authorityId, next.taskId)) return denied("launch", "checkpoint_required");
    if (!windowsOfflineDispatchEnabled()) return denied("usage", "spending_boundary_unavailable");
    const permit = reserveProtectedOfflinePermit(store, authorityId, next.taskId, launcher);
    if (!permit) return denied("usage", "dispatch_reservation_unavailable");
    return await runWindowsWatchdogSession({ controller: createAuthorityController(authorityId, store.records),
      taskId: next.taskId, launcher, stopSignal, maxRuntimeMs }, permit);
  } catch { return denied("lease", "queue_unavailable"); }
}
