import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, parse, relative, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { confirmAuthorityWatchdogCleanup, isAuthorityStoreCheckpoint } from "./authority-record-store";
import { markCleanupProtocolReady, markNamedJobReady } from "./named-job-readiness";
import { reportHostStatus } from "./host-status-reporter";

type PinnedExecutable = Readonly<{ path: string; sha256: string }>;
export type WatchdogLaunchBinding = Readonly<{ taskId: string; runnerId: string }>;
export type WatchdogLaunchRecord = WatchdogLaunchBinding & Readonly<{
  launchId: string; watchdogPid: number; deadlineMs: number;
}>;
const SHA256 = /^[a-f0-9]{64}$/;
const HOST_RUNNER = /^host-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Module-private identity prevents a copied or task-supplied launcher object
// from being mistaken for this factory's host-provisioned launcher.
const factoryLaunchers = new WeakSet<object>();
const checkpointedLaunchers = new WeakSet<object>();

export function isWindowsWatchdogLauncher(value: unknown): boolean {
  return typeof value === "object" && value !== null && factoryLaunchers.has(value);
}

/** The launcher has a store-created callback, not proof that the host is safe. */
export function hasAuthorityStoreCheckpoint(value: unknown): boolean {
  return typeof value === "object" && value !== null && checkpointedLaunchers.has(value);
}

/**
 * Host-only execution adapter. Host-provisioned paths and arguments must not
 * come from a worker. This does not establish ACLs, immutable executable
 * provenance, a zero-spend gate, candidate capture, review or release safety.
 * It must not be enabled for production until those boundaries are proven.
 */
export function createWindowsWatchdogLauncher(options: {
  watchdog: PinnedExecutable;
  sandbox: PinnedExecutable;
  worker: PinnedExecutable;
  workspaceParent: string;
  workspace: string;
  workerArgs: readonly string[];
  // The host must provision secret-free runtime directories and model files.
  // A directory grant includes its descendants, not just executable libraries.
  readOnlyFiles?: readonly string[];
  readOnlyDirectories?: readonly string[];
  /** Trusted host callback. A true result is required before the initial permit. */
  beforePermit?: (launch: WatchdogLaunchRecord) => boolean;
  /** Host-only reporting credentials; never inherited by the sandboxed worker. */
  statusCredentials?: Readonly<{ runner: string; watchdog: string }>;
}) {
  if (process.platform !== "win32") throw new Error("Native Windows is required.");
  const readOnlyFiles = options.readOnlyFiles ?? [];
  const readOnlyDirectories = options.readOnlyDirectories ?? [];
  const beforePermit = options.beforePermit;
  const requiresHandshake = isAuthorityStoreCheckpoint(beforePermit);
  const suppliedStatus = options.statusCredentials;
  const statusCredentials = suppliedStatus === undefined ? undefined
    : Object.freeze({ runner: suppliedStatus.runner, watchdog: suppliedStatus.watchdog });
  if (statusCredentials && (!requiresHandshake || typeof statusCredentials.runner !== "string" || typeof statusCredentials.watchdog !== "string"
    || !/^[A-Za-z0-9_-]{32,256}$/.test(statusCredentials.runner) || !/^[A-Za-z0-9_-]{32,256}$/.test(statusCredentials.watchdog)
    || statusCredentials.runner === statusCredentials.watchdog)) {
    throw new Error("Status reporting requires a host checkpoint and distinct credentials.");
  }
  const safePath = (path: unknown): path is string => typeof path === "string" && /^[A-Za-z]:\\/.test(path)
    && !path.slice(2).includes(":") && !/[\x00-\x1f]/.test(path);
  const paths = [options.workspaceParent, options.workspace, options.watchdog.path, options.sandbox.path, options.worker.path];
  if (!paths.every((path) => typeof path === "string" && isAbsolute(path))
    || !Array.isArray(readOnlyFiles) || readOnlyFiles.length > 128 || !readOnlyFiles.every(safePath)
    || !Array.isArray(readOnlyDirectories) || readOnlyDirectories.length > 4 || !readOnlyDirectories.every(safePath)
    || !Array.isArray(options.workerArgs) || options.workerArgs.length > 32
    || options.workerArgs.some((arg) => typeof arg !== "string" || arg.length > 4096 || arg.includes("\0"))
    || (beforePermit !== undefined && typeof beforePermit !== "function")
    || ![options.watchdog, options.sandbox, options.worker].every((item) => SHA256.test(item.sha256))) throw new Error("Invalid host configuration.");
  const profile = process.env.USERPROFILE;
  if (!profile || !isAbsolute(profile)) throw new Error("Windows user profile is unavailable.");
  const worktreesPath = join(profile, ".codex", "worktrees");
  const worktrees = realpathSync(worktreesPath), parent = realpathSync(options.workspaceParent), workspace = realpathSync(options.workspace);
  const parentPart = relative(worktrees, parent);
  if (parentPart === ".." || parentPart.startsWith(`..${sep}`) || isAbsolute(parentPart)) {
    throw new Error("The workspace parent must be within the host worktrees directory.");
  }
  const part = relative(parent, workspace);
  if (!part || part === ".." || part.startsWith(`..${sep}`) || isAbsolute(part) || !statSync(workspace).isDirectory()) {
    throw new Error("The workspace must be inside the host-provisioned parent.");
  }
  const executables = [options.watchdog, options.sandbox, options.worker].map((item) => ({ ...item, resolved: realpathSync(item.path) }));
  for (const item of executables) {
    const inside = relative(workspace, item.resolved);
    if (inside === "" || (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))) {
      throw new Error("Host executables must remain outside the workspace.");
    }
  }
  const resources: Array<Readonly<{ path: string; resolved: string; kind: "file" | "directory" }>> = readOnlyFiles.map((path) => {
    const file = lstatSync(path);
    if (!file.isFile() || file.nlink !== 1) throw new Error("Read-only resources must be regular files without additional hard links.");
    const resolved = realpathSync(path);
    const inside = relative(workspace, resolved);
    if (inside === "" || (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))) {
      throw new Error("Read-only resources must remain outside the workspace.");
    }
    return Object.freeze({ path, resolved, kind: "file" as const });
  });
  const contains = (root: string, target: string) => {
    const part = relative(root, target);
    return part === "" || (part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part));
  };
  for (const path of readOnlyDirectories) {
    if (!lstatSync(path).isDirectory()) throw new Error("Read-only runtime paths must be directories.");
    const resolved = realpathSync(path);
    if (resolved.toLowerCase() === parse(resolved).root.toLowerCase() || contains(resolved, workspace)
      || contains(workspace, resolved) || contains(resolved, profile)) throw new Error("The runtime directory is too broad or overlaps the workspace.");
    resources.push(Object.freeze({ path, resolved, kind: "directory" as const }));
  }
  if (new Set(resources.map((item) => item.resolved.toLowerCase())).size !== resources.length) {
    throw new Error("Duplicate read-only resources are not allowed.");
  }
  // The host must protect the files and all parent directories against
  // replacement. Path checks do not prove provenance or prevent launch races.
  const filesystem = '{":root"="deny",":minimal"="read",":tmpdir"="deny",":slash_tmp"="deny"'
    + resources.map((item) => `,${JSON.stringify(item.resolved)}="read"`).join("") + "}";
  const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT;
  if (!systemRoot || !isAbsolute(systemRoot)) throw new Error("Windows system root is unavailable.");
  const allowed = ["SystemRoot", "SYSTEMROOT", "WINDIR", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA"];
  const environment: NodeJS.ProcessEnv = { NODE_ENV: "production", PATH: `${join(systemRoot, "System32")};${systemRoot}` };
  for (const key of allowed) if (process.env[key]) environment[key] = process.env[key];
  const args = [...options.workerArgs];

  function safeRuntimeDirectory(root: string) {
    let visited = 0;
    const pending = [{ path: root, depth: 0 }];
    while (pending.length) {
      const current = pending.pop()!;
      if (current.depth > 8) return false;
      for (const name of readdirSync(current.path)) {
        if (++visited > 1024) return false;
        const path = join(current.path, name), item = lstatSync(path);
        if (item.isSymbolicLink() || !contains(root, realpathSync(path))) return false;
        if (item.isDirectory()) pending.push({ path, depth: current.depth + 1 });
        // A hard link inside an otherwise allowed runtime directory can expose
        // a host file outside that directory. This check is defense in depth;
        // host ownership and protection against replacement remain necessary.
        else if (!item.isFile() || item.nlink !== 1) return false;
      }
    }
    return true;
  }

  function verify() {
    try {
      if (realpathSync(worktreesPath) !== worktrees || realpathSync(options.workspace) !== workspace || realpathSync(options.workspaceParent) !== parent
        || existsSync(join(workspace, ".codex", "config.toml"))
        || !resources.every((item) => {
          if (realpathSync(item.path) !== item.resolved) return false;
          const current = lstatSync(item.path);
          return item.kind === "file" ? current.isFile() && current.nlink === 1
            : current.isDirectory() && safeRuntimeDirectory(item.resolved);
        })) return false;
      return executables.every((item) => {
        const executable = lstatSync(item.resolved);
        if (realpathSync(item.path) !== item.resolved || !executable.isFile() || executable.nlink !== 1) return false;
        const before = statSync(item.resolved);
        if (before.size < 1 || before.size > 512 * 1024 * 1024) return false;
        const bytes = readFileSync(item.resolved), after = statSync(item.resolved);
        return before.size === after.size && before.mtimeMs === after.mtimeMs && bytes.length === before.size
          && createHash("sha256").update(bytes).digest("hex") === item.sha256;
      });
    } catch { return false; }
  }

  const launcher = Object.freeze({
    start(deadlineMs: number, usageCheckedAt: number, binding?: WatchdogLaunchBinding) {
      if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= Date.now() || deadlineMs - Date.now() > 300_000
        || !Number.isFinite(usageCheckedAt) || usageCheckedAt > performance.now() || performance.now() - usageCheckedAt >= 1_000
        || !verify() || performance.now() - usageCheckedAt >= 1_000) {
        throw new Error("Worker launch was not authorized by the host configuration.");
      }
      const taskId = binding?.taskId, runnerId = binding?.runnerId;
      if (beforePermit && (typeof taskId !== "string" || taskId.length < 1 || taskId.length > 256
        || /[\x00-\x1f]/.test(taskId) || typeof runnerId !== "string" || !HOST_RUNNER.test(runnerId))) {
        throw new Error("A host-bound launch identity is required.");
      }
      const [watchdog, sandbox, worker] = executables;
      const sandboxArgs = ["-c", 'windows.sandbox="mxc"', "-c", 'permissions.dznworker.extends=":workspace"',
        "-c", `permissions.dznworker.filesystem=${filesystem}`,
        "-c", "permissions.dznworker.network.enabled=false", "sandbox", "--include-managed-config", "--permission-profile", "dznworker",
        "--", worker.resolved, ...args];
      // Preserve the original check's remaining lifetime across process startup.
      const initialExpiry = Math.floor(Date.now() + 2_500 - (performance.now() - usageCheckedAt));
      if (initialExpiry <= Date.now()) throw new Error("Worker launch authorization expired.");
      // The identifier and readiness frame provide correlation only. Legacy
      // records lack a protocol marker, and a job name is not cleanup proof.
      const launchId = beforePermit ? randomUUID() : undefined;
      const watchdogEnvironment = launchId ? { ...environment, DZN_WATCHDOG_LAUNCH_ID: launchId } : environment;
      const child = spawn(watchdog.resolved, [String(deadlineMs), String(initialExpiry), workspace, sandbox.resolved, ...sandboxArgs],
        { cwd: workspace, env: watchdogEnvironment, stdio: ["pipe", requiresHandshake ? "pipe" : "ignore", "ignore"], windowsHide: true, shell: false });
      child.on("error", () => { /* The close result below denies unconfirmed cleanup. */ });
      child.stdin?.on("error", () => { /* Pipe failure is reflected in the close result. */ });
      const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
        child.once("close", (code, signal) => resolve({ code, signal }));
      });
      const privateControl = child.stdin ?? undefined;
      const privateReady = child.stdout ?? undefined;
      let activated = false, cleanupCode: number | undefined, invalidProtocol = false;
      let checkpointRecord: WatchdogLaunchRecord | undefined;
      let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
      child.once("close", () => { if (heartbeatTimer) clearInterval(heartbeatTimer); });
      function startStatusReports() {
        if (!statusCredentials || !requiresHandshake || heartbeatTimer) return;
        const send = () => {
          // Reports describe a live, checkpointed per-job supervisor, not an
          // idle service, a successful job, or authorization to release.
          if (!activated || invalidProtocol || child.exitCode !== null || child.signalCode !== null) return;
          void reportHostStatus("runner", "active", statusCredentials.runner);
          void reportHostStatus("watchdog", "active", statusCredentials.watchdog);
        };
        send();
        heartbeatTimer = setInterval(send, 30_000);
        heartbeatTimer.unref();
      }
      function sendPermit(expiry: number) {
        return !!child.stdin && !child.stdin.destroyed && child.stdin.writable && child.stdin.write(`${expiry}\n`, "ascii");
      }
      function refreshUsage(checkedAt: number) {
        if (!activated || !Number.isFinite(checkedAt) || checkedAt > performance.now() || performance.now() - checkedAt >= 1_000) return false;
        const expiry = Math.floor(Date.now() + 2_500 - (performance.now() - checkedAt));
        return expiry > Date.now() && sendPermit(expiry);
      }
      // The watchdog creates its sandboxed worker suspended. When configured,
      // a trusted host must durably record the bound launch before the first
      // permit can resume it. This record alone is not cleanup proof and does
      // not authorize recovery, review, merge, or release.
      function checkpointAndPermit(namedJobReady = false) {
        // Do not create a durable launch record when readiness was already
        // stale before the database operation even began.
        if (performance.now() - usageCheckedAt >= 1_000 || initialExpiry <= Date.now() || deadlineMs <= Date.now()) {
          child.stdin?.destroy(); return;
        }
        let checkpointed = beforePermit === undefined;
        // A slow checkpoint can still commit after the deadline. Keep that
        // record and refuse the permit; recovery must reconcile it later.
        if (beforePermit) {
          try {
            const record = Object.freeze({ taskId: taskId!, runnerId: runnerId!,
              launchId: launchId!, watchdogPid: child.pid!, deadlineMs });
            checkpointed = typeof taskId === "string" && typeof runnerId === "string"
              && Number.isSafeInteger(child.pid) && (child.pid ?? 0) > 0
              && beforePermit(namedJobReady ? markCleanupProtocolReady(markNamedJobReady(record)) : record) === true;
            if (checkpointed && namedJobReady) checkpointRecord = record;
          } catch { checkpointed = false; }
        }
        if (!checkpointed || performance.now() - usageCheckedAt >= 1_000 || initialExpiry <= Date.now()
          || deadlineMs <= Date.now() || !sendPermit(initialExpiry)) { child.stdin?.destroy(); return; }
        activated = true;
        startStatusReports();
      }
      if (requiresHandshake) {
        const ready = child.stdout;
        // Readiness-only watchdogs must fail before the checkpoint and permit:
        // they cannot supply the cleanup acknowledgement required by this host.
        const expectedLf = Buffer.from(`DZN_JOB_READY_V2:${launchId}\n`, "ascii");
        const expectedCrlf = Buffer.from(`DZN_JOB_READY_V2:${launchId}\r\n`, "ascii");
        const cleanupFrames = [0, 1, 2, 3, 4].map((code) => ({
          code, lf: Buffer.from(`DZN_JOB_CLEAN:${launchId}:${code}\n`, "ascii"),
          crlf: Buffer.from(`DZN_JOB_CLEAN:${launchId}:${code}\r\n`, "ascii"),
        }));
        let received = Buffer.alloc(0), phase: "ready" | "cleanup" | "done" | "failed" = "ready";
        const fail = () => { phase = "failed"; invalidProtocol = true; child.stdin?.destroy(); };
        const timer = setTimeout(fail, Math.max(1, Math.floor(1_000 - (performance.now() - usageCheckedAt))));
        child.once("close", () => clearTimeout(timer));
        if (!ready) { clearTimeout(timer); fail(); }
        else {
          ready.on("error", fail);
          ready.on("end", () => { if (phase !== "done") fail(); });
          ready.on("data", (chunk: Buffer) => {
            const maximum = phase === "ready" ? expectedCrlf.length : cleanupFrames[0].crlf.length;
            if (phase === "done" || phase === "failed" || !Buffer.isBuffer(chunk) || received.length + chunk.length > maximum) { clearTimeout(timer); fail(); return; }
            received = Buffer.concat([received, chunk]);
            if (!received.includes(10)) return;
            if (phase === "ready") {
              clearTimeout(timer);
              if (!received.equals(expectedLf) && !received.equals(expectedCrlf)) { fail(); return; }
              received = Buffer.alloc(0); phase = "cleanup";
              checkpointAndPermit(true);
              if (!activated) fail();
            } else {
              const matched = cleanupFrames.find((frame) => received.equals(frame.lf) || received.equals(frame.crlf));
              if (!activated || !matched) { fail(); return; }
              cleanupCode = matched.code; phase = "done";
            }
          });
        }
      } else checkpointAndPermit();
      let stopping: Promise<void> | undefined;
      return { child, privateControl, privateReady, refreshUsage, stopTree() {
        stopping ??= (async () => {
          if (child.stdin && !child.stdin.destroyed) child.stdin.end();
          const result = await closed;
          if (!activated || result.signal || result.code === null || ![0, 1, 2, 3, 4].includes(result.code)
            || (requiresHandshake && (invalidProtocol || cleanupCode !== result.code))) throw new Error("Worker cleanup was not confirmed.");
          // A frame is meaningful only from the trusted pinned watchdog. A
          // host crash before this commit remains unconfirmed and blocked.
          if (requiresHandshake && (!checkpointRecord || !confirmAuthorityWatchdogCleanup(beforePermit, checkpointRecord, result.code))) {
            throw new Error("Worker cleanup could not be recorded.");
          }
        })();
        return stopping;
      } };
    },
  });
  factoryLaunchers.add(launcher);
  if (isAuthorityStoreCheckpoint(beforePermit)) checkpointedLaunchers.add(launcher);
  return launcher;
}
