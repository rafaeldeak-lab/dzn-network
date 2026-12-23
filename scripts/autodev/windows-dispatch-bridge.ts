import { dispatchNextProtectedJob } from "./protected-job-dispatcher";
import { openProtectedAuthorityStore } from "./protected-authority-store";
import { readInstalledOfflineManifest, readInstalledServiceBundle } from "./installed-offline-manifest";
import { createOfflineProposalLauncher } from "./offline-proposal-launcher";
import { prepareProtectedJobWorkspace } from "./prepare-protected-job-workspace";
import { windowsOfflineDispatchEnabled } from "./host-runner-session";
import { join } from "node:path";

const ROOT = "C:\\Program Files\\DZN-Autopilot";
const WORKSPACES = join(ROOT, "workspaces");

// The service launches this fixed program inside its kill-on-close job. It
// accepts no task input or command-line options and cannot contact a provider.
// A missing signed installation, prepared workspace or spending boundary
// denies work without acquiring a lease or starting a worker.
async function main(): Promise<boolean> {
  if (process.platform !== "win32" || process.argv.length !== 2) return false;
  try {
    const store = openProtectedAuthorityStore();
    try {
      const authorityId = store.singleDispatchAuthority();
      if (!authorityId) return false;
      const selected = store.nextDispatchableTask(authorityId);
      if (selected.status !== "ready") return false;
      const offline = readInstalledOfflineManifest(), bundle = readInstalledServiceBundle();
      // Even local workspace creation stays disabled until the installed host
      // has proved its isolation and spending boundary.
      if (!windowsOfflineDispatchEnabled()) return false;
      const workspace = prepareProtectedJobWorkspace(store, authorityId, selected.taskId);
      if (!workspace) return false;
      const checkpoint = store.createWatchdogCheckpoint(authorityId, selected.taskId);
      const launcher = createOfflineProposalLauncher({ ...bundle, model: { path: join(ROOT, "model", "model.gguf"), sha256: offline.modelSha256 },
        runtimeDirectory: join(ROOT, "runtime"), runtimeManifest: offline.runtime, workspaceParent: WORKSPACES, workspace,
        inputName: "input.txt", outputName: "output.txt", beforePermit: checkpoint });
      const outcome = await dispatchNextProtectedJob({ store, authorityId, launcher,
        stopSignal: new AbortController().signal, maxRuntimeMs: 180_000 });
      // A blocked/empty queue is not proof that a job ran or that the host is ready.
      return outcome.ok;
    } finally { store.close(); }
  } catch { return false; }
}

// Do not expose authority records or host paths to the service logs.
void main().then((ok) => { process.exitCode = ok ? 0 : 1; }, () => { process.exitCode = 1; });
