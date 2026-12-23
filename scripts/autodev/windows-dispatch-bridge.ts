import { dispatchNextProtectedJob } from "./protected-job-dispatcher";
import { openProtectedAuthorityStore } from "./protected-authority-store";

// The service launches this fixed program inside its kill-on-close job. It
// accepts no task input or command-line options and cannot contact a provider.
// Until a host-provisioned launcher and spending boundary are connected, the
// dispatcher must reject queued work without acquiring a lease or starting it.
async function main(): Promise<boolean> {
  if (process.platform !== "win32" || process.argv.length !== 2) return false;
  try {
    const store = openProtectedAuthorityStore();
    try {
      const authorityId = store.singleDispatchAuthority();
      if (!authorityId) return false;
      const outcome = await dispatchNextProtectedJob({ store, authorityId, launcher: undefined,
        stopSignal: new AbortController().signal, maxRuntimeMs: 180_000 });
      // A blocked/empty queue is not proof that a job ran or that the host is ready.
      return outcome.ok;
    } finally { store.close(); }
  } catch { return false; }
}

// Do not expose authority records or host paths to the service logs.
void main().then((ok) => { process.exitCode = ok ? 0 : 1; }, () => { process.exitCode = 1; });
