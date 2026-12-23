import { dispatchNextProtectedJob } from "./protected-job-dispatcher";
import { openProtectedAuthorityStore } from "./protected-authority-store";
import { readInstalledOfflineManifest, readInstalledServiceBundle } from "./installed-offline-manifest";
import { createOfflineProposalLauncher } from "./offline-proposal-launcher";
import { serviceWorkspaceIsProtected } from "./protected-service-workspace";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "C:\\Program Files\\DZN-Autopilot";
const WORKSPACES = join(ROOT, "workspaces");

// A workspace is accepted only when the protected host already prepared its
// exact task input. This bridge does not create or rewrite task files.
function preparedInput(workspace: string, expected: string): boolean {
  let fd: number | undefined;
  try {
    if (!serviceWorkspaceIsProtected(workspace) || existsSync(join(workspace, "output.txt"))) return false;
    const path = join(workspace, "input.txt"), before = lstatSync(path), expectedBytes = Buffer.from(expected, "utf8");
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || expectedBytes.length < 1
      || expectedBytes.length > 65_536 || before.size !== expectedBytes.length) return false;
    fd = openSync(path, "r");
    const opened = fstatSync(fd), bytes = readFileSync(fd), after = fstatSync(fd), current = lstatSync(path);
    return opened.isFile() && opened.nlink === 1 && opened.dev === before.dev && opened.ino === before.ino
      && opened.size === before.size && opened.mtimeMs === before.mtimeMs && bytes.equals(expectedBytes)
      && after.size === opened.size && after.mtimeMs === opened.mtimeMs && current.isFile() && !current.isSymbolicLink()
      && current.nlink === 1 && current.dev === opened.dev && current.ino === opened.ino && current.size === opened.size
      && current.mtimeMs === opened.mtimeMs;
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}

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
      const task = store.records.getTaskRecord(authorityId, selected.taskId)?.task;
      if (!task || task.id !== selected.taskId || task.authorityId !== authorityId || task.state !== "authorised"
        || typeof task.title !== "string" || typeof task.system !== "string" || !Array.isArray(task.requestedActions)) return false;
      const name = `job-${createHash("sha256").update(authorityId).update("\0").update(task.id).digest("hex").slice(0, 48)}`;
      const workspace = join(WORKSPACES, name);
      const expected = JSON.stringify({ version: 1, taskId: task.id, title: task.title, system: task.system, requestedActions: task.requestedActions });
      if (!preparedInput(workspace, expected)) return false;
      const offline = readInstalledOfflineManifest(), bundle = readInstalledServiceBundle();
      const checkpoint = store.createWatchdogCheckpoint(authorityId, task.id);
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
