import { isProtectedAuthorityStore, type openProtectedAuthorityStore } from "./protected-authority-store";
import { isOfflineProposalLauncher } from "./offline-proposal-launcher";
import { hasBoundAuthorityStoreCheckpoint } from "./windows-watchdog-launcher";
import { assessContinuingDispatch, createAuthorityController, type AuthorityController } from "./standing-authority";

type Store = ReturnType<typeof openProtectedAuthorityStore>;
type Binding = Readonly<{ store: Store; authorityId: string; taskId: string; launcher: object; controller: AuthorityController }>;
const permits = new WeakMap<object, Binding>();
const claimedPermits = new WeakSet<object>();

/** Reserve an exact host-selected offline start. This does not prove sandbox
 * isolation or establish any Cloudflare account or billing limit. */
export function reserveProtectedOfflinePermit(store: Store, authorityId: string, taskId: string, launcher: unknown): object | undefined {
  try {
    if (!isProtectedAuthorityStore(store) || typeof authorityId !== "string" || !authorityId || authorityId.length > 200
      || typeof taskId !== "string" || !taskId || taskId.length > 200 || !isOfflineProposalLauncher(launcher)
      || !hasBoundAuthorityStoreCheckpoint(launcher, store, authorityId, taskId)) return undefined;
    const selected = store.nextDispatchableTask(authorityId);
    if (store.singleDispatchAuthority() !== authorityId || selected.status !== "ready" || selected.taskId !== taskId
      || !store.reserveOfflineDispatch(authorityId, taskId)) return undefined;
    const permit = Object.freeze({});
    permits.set(permit, Object.freeze({ store, authorityId, taskId, launcher: launcher as object,
      controller: createAuthorityController(authorityId, store.records) }));
    return permit;
  } catch { return undefined; }
}

/** Claim once; the controller comes from the protected journal, never a task caller. */
export function claimProtectedOfflineController(permit: unknown, launcher: unknown, taskId: string, signal: AbortSignal): AuthorityController | undefined {
  if (!checkProtectedOfflinePermit(permit, launcher, taskId, signal)) return undefined;
  const identity = permit as object;
  if (claimedPermits.has(identity)) return undefined;
  const controller = permits.get(identity)?.controller;
  if (!controller) return undefined;
  claimedPermits.add(identity);
  return controller;
}

/** Only a live permit, its exact launcher and the protected journal can
 * refresh the supervisor's local execution permission. */
export function checkProtectedOfflinePermit(permit: unknown, launcher: unknown, taskId: string, signal: AbortSignal): boolean {
  try {
    if (typeof permit !== "object" || permit === null || !(signal instanceof AbortSignal) || signal.aborted) return false;
    const binding = permits.get(permit);
    if (!binding || binding.launcher !== launcher || binding.taskId !== taskId || !isProtectedAuthorityStore(binding.store)
      || !isOfflineProposalLauncher(launcher) || !hasBoundAuthorityStoreCheckpoint(launcher, binding.store, binding.authorityId, taskId)
      || !binding.store.hasCurrentOfflineDispatch(binding.authorityId, taskId)) return false;
    const authority = binding.store.records.getAuthorityRecord(binding.authorityId)?.authority;
    const task = binding.store.records.getTaskRecord(binding.authorityId, taskId)?.task;
    return !!authority && !!task && authority.id === binding.authorityId && task.id === taskId
      && authority.repositoryRemote === "https://github.com/rafaeldeak-lab/dzn-network.git" && authority.targetBranch === "main"
      && assessContinuingDispatch(authority, task).ok;
  } catch { return false; }
}
