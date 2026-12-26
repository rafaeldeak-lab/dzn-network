import { createHash } from "node:crypto";
import { closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isProtectedAuthorityStore, type openProtectedAuthorityStore } from "./protected-authority-store";
import { serviceWorkspaceIsProtected } from "./protected-service-workspace";

const WORKSPACES = "C:\\Program Files\\DZN-Autopilot\\workspaces";

/** Create one fixed job workspace, without replacing any existing file.
 * The OS sandbox and spending gate must still be verified before dispatch. */
export function prepareProtectedJobWorkspace(store: ReturnType<typeof openProtectedAuthorityStore>, authorityId: string, taskId: string): string | undefined {
  let fd: number | undefined;
  try {
    if (process.platform !== "win32" || !isProtectedAuthorityStore(store) || typeof authorityId !== "string" || !authorityId
      || authorityId.length > 200 || /[\x00-\x1f]/.test(authorityId) || typeof taskId !== "string" || !taskId
      || taskId.length > 200 || /[\x00-\x1f]/.test(taskId) || !serviceWorkspaceIsProtected(WORKSPACES)) return undefined;
    const selected = store.nextDispatchableTask(authorityId);
    const task = store.records.getTaskRecord(authorityId, taskId)?.task;
    if (selected.status !== "ready" || selected.taskId !== taskId || !task || task.id !== taskId || task.authorityId !== authorityId
      || task.state !== "authorised" || typeof task.title !== "string" || Buffer.byteLength(task.title, "utf8") > 16_384
      || typeof task.system !== "string" || task.system.length > 128 || !Array.isArray(task.requestedActions)
      || task.requestedActions.length < 1 || task.requestedActions.length > 16
      || task.requestedActions.some((action) => typeof action !== "string" || action.length > 128)) return undefined;
    const name = `job-${createHash("sha256").update(authorityId).update("\0").update(taskId).digest("hex").slice(0, 48)}`;
    const workspace = join(WORKSPACES, name), input = join(workspace, "input.txt"), output = join(workspace, "output.txt");
    const bytes = Buffer.from(JSON.stringify({ version: 1, taskId, title: task.title, system: task.system, requestedActions: task.requestedActions }), "utf8");
    if (bytes.length < 1 || bytes.length > 65_536) return undefined;
    try { mkdirSync(workspace); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") return undefined; }
    const directory = lstatSync(workspace);
    if (!directory.isDirectory() || directory.isSymbolicLink() || !serviceWorkspaceIsProtected(workspace)) return undefined;
    try { lstatSync(output); return undefined; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") return undefined; }
    try {
      fd = openSync(input, "wx", 0o600);
      writeFileSync(fd, bytes);
      fsyncSync(fd);
      closeSync(fd); fd = undefined;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") return undefined; }
    if (!serviceWorkspaceIsProtected(workspace, [input])) return undefined;
    const before = lstatSync(input);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size !== bytes.length) return undefined;
    fd = openSync(input, "r");
    const opened = fstatSync(fd), actual = readFileSync(fd), after = fstatSync(fd), current = lstatSync(input);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size
      || opened.mtimeMs !== before.mtimeMs || !actual.equals(bytes) || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs
      || !current.isFile() || current.isSymbolicLink() || current.nlink !== 1 || current.dev !== opened.dev || current.ino !== opened.ino
      || current.size !== opened.size || current.mtimeMs !== opened.mtimeMs) return undefined;
    const again = store.nextDispatchableTask(authorityId);
    const currentTask = store.records.getTaskRecord(authorityId, taskId)?.task;
    if (again.status !== "ready" || again.taskId !== taskId || !currentTask || currentTask.state !== "authorised"
      || JSON.stringify({ version: 1, taskId, title: currentTask.title, system: currentTask.system, requestedActions: currentTask.requestedActions }) !== bytes.toString("utf8")) return undefined;
    return workspace;
  } catch { return undefined; } finally { if (fd !== undefined) closeSync(fd); }
}
