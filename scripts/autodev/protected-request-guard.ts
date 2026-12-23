import { isProtectedAuthorityStore } from "./protected-authority-store";
import type { FixedRequestKind } from "./fixed-request-budget";

/**
 * Host-only accounting gate. A successful reservation does not prove that the
 * account has included capacity or that a remote runtime respects the quoted
 * CPU/row bounds. Services must remain disabled until both are verified.
 */
export function reserveProtectedRequest(store: unknown, kind: FixedRequestKind, jobId: string): boolean {
  try {
    return isProtectedAuthorityStore(store) && store.reserveFixedRequest(kind, jobId) === true;
  } catch { return false; }
}
