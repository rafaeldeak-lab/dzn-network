import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isAuthorityStoreCheckpoint } from "./authority-record-store";
import { createWindowsWatchdogLauncher, type WatchdogLaunchRecord } from "./windows-watchdog-launcher";
import { serviceWorkspaceIsProtected } from "./protected-service-workspace";

type Pin = Readonly<{ path: string; sha256: string }>;
type RuntimePin = Readonly<{ relativePath: string; sha256: string }>;
const HASH = /^[a-f0-9]{64}$/;
const FILE = /^[a-z][a-z0-9-]{0,63}\.txt$/;
const GUARD_HASH = "8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f";
const WORKER_HASH = "74a253a01c8759add9b1dfcb0679e3324e4b6cb16f4fb0e408d10e5ee070cdea";
const ROOT = "C:\\Program Files\\DZN-Autopilot";
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const offlineLaunchers = new WeakSet<object>();

/** Factory identity only; the protected host must still authenticate its manifest. */
export function isOfflineProposalLauncher(value: unknown): boolean {
  return typeof value === "object" && value !== null && offlineLaunchers.has(value);
}

function contained(root: string, candidate: string): boolean {
  const part = relative(root, candidate);
  return !!part && part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

/** Hash a bounded regular file through one handle; never follow aliases. */
function matchesFile(pin: Pin, maximumBytes: number): boolean {
  if (!pin || !isAbsolute(pin.path) || !HASH.test(pin.sha256)) return false;
  let fd: number | undefined;
  try {
    const before = lstatSync(pin.path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size < 1 || before.size > maximumBytes) return false;
    fd = openSync(pin.path, "r");
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs) return false;
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024);
    let count: number, total = 0;
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      total += count;
      if (total > opened.size) return false;
      hash.update(buffer.subarray(0, count));
    }
    const after = fstatSync(fd), current = lstatSync(pin.path);
    return total === opened.size && after.size === opened.size && after.mtimeMs === opened.mtimeMs
      && current.isFile() && !current.isSymbolicLink() && current.nlink === 1 && current.dev === opened.dev
      && current.ino === opened.ino && current.size === opened.size && current.mtimeMs === opened.mtimeMs
      && hash.digest("hex") === pin.sha256;
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}

/** Verify exact runtime contents, not just the entry point and its DLL names. */
function runtimeFiles(directory: string, pins: readonly RuntimePin[]): Pin[] {
  if (!isAbsolute(directory) || !Array.isArray(pins) || pins.length < 1 || pins.length > 512) throw new Error("Invalid offline runtime.");
  const root = realpathSync(directory);
  if (!lstatSync(directory).isDirectory()) throw new Error("Invalid offline runtime.");
  const expected = new Map<string, string>();
  for (const pin of pins) {
    if (!pin || typeof pin.relativePath !== "string" || !pin.relativePath || isAbsolute(pin.relativePath)
      || /[\x00-\x1f:]/.test(pin.relativePath) || !HASH.test(pin.sha256)) throw new Error("Invalid offline runtime.");
    const full = join(root, pin.relativePath), name = relative(root, full).toLowerCase();
    if (!contained(root, full) || expected.has(name)) throw new Error("Invalid offline runtime.");
    expected.set(name, pin.sha256);
  }
  const pending = [{ path: root, depth: 0 }], actual: Pin[] = [];
  while (pending.length) {
    const current = pending.pop()!;
    if (current.depth > 8) throw new Error("Invalid offline runtime.");
    for (const name of readdirSync(current.path)) {
      const file = join(current.path, name), info = lstatSync(file);
      if (info.isSymbolicLink() || !contained(root, realpathSync(file))) throw new Error("Invalid offline runtime.");
      if (info.isDirectory()) { pending.push({ path: file, depth: current.depth + 1 }); continue; }
      if (!info.isFile() || info.nlink !== 1 || actual.length >= 512) throw new Error("Invalid offline runtime.");
      const digest = expected.get(relative(root, file).toLowerCase());
      if (!digest) throw new Error("Invalid offline runtime.");
      actual.push({ path: file, sha256: digest });
    }
  }
  if (actual.length !== expected.size || !actual.some((item) => item.path.toLowerCase() === join(root, "llama-cli.exe").toLowerCase())) {
    throw new Error("Invalid offline runtime.");
  }
  return actual;
}

/** Run a pinned in-memory copy of the existing Windows ACL-chain verifier. */
function pathsAreProtected(targets: readonly string[]): boolean {
  try {
    const guard = readFileSync(join(ROOT, "bin", "check-windows-host-state.ps1"), "utf8").replace(/\r\n/g, "\n");
    if (createHash("sha256").update(guard, "utf8").digest("hex") !== GUARD_HASH) return false;
    const guard64 = Buffer.from(guard, "utf8").toString("base64"), paths64 = Buffer.from(JSON.stringify(targets), "utf8").toString("base64");
    const command = `$ErrorActionPreference='Stop';$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${guard64}')));`
      + `$p=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${paths64}'))|ConvertFrom-Json);`
      + `foreach($t in $p){$r=(&$g -Path $t -NoExitOnFailure|ConvertFrom-Json);if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1}};[Console]::Write('ok')`;
    const result = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", "-"],
      { input: command, encoding: "utf8", windowsHide: true, timeout: 60_000, maxBuffer: 32_768,
        env: { NODE_ENV: "production", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", PATH: "C:\\Windows\\System32;C:\\Windows" } });
    return !result.error && result.status === 0 && result.stdout === "ok";
  } catch { return false; }
}

/**
 * Connect a pinned local inference worker to the existing job watchdog and
 * no-network sandbox. This is a host-only adapter, not a persistent service,
 * installer, merge provider, or proof that the OS sandbox is correctly enforced.
 * The manifest and checkpoint must come from protected host configuration.
 */
export function createOfflineProposalLauncher(options: {
  watchdog: Pin; sandbox: Pin; node: Pin; worker: Pin; model: Pin;
  runtimeDirectory: string; runtimeManifest: readonly RuntimePin[];
  workspaceParent: string; workspace: string; inputName: string; outputName: string;
  beforePermit: (launch: WatchdogLaunchRecord) => boolean;
}) {
  if (process.platform !== "win32" || !options || !isAuthorityStoreCheckpoint(options.beforePermit)
    || !FILE.test(options.inputName) || !FILE.test(options.outputName) || options.inputName === options.outputName
    || [options.inputName, options.outputName].some((name) => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\.txt$/.test(name))) {
    throw new Error("Offline host configuration is unavailable.");
  }
  const samePath = (value: unknown, expected: string) => typeof value === "string" && isAbsolute(value)
    && resolve(value).toLowerCase() === resolve(expected).toLowerCase();
  const workspaceRoot = join(ROOT, "workspaces");
  if (!samePath(options.runtimeDirectory, join(ROOT, "runtime"))
    || !samePath(options.workspaceParent, workspaceRoot) || !isAbsolute(options.workspace)
    || !samePath(dirname(resolve(options.workspace)), workspaceRoot)
    || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(basename(options.workspace))
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(basename(options.workspace))
    || !samePath(options.worker?.path, join(ROOT, "bin", "offline-proposal-worker.mjs"))
    || !samePath(options.model?.path, join(ROOT, "model", "model.gguf"))
    || typeof options.watchdog?.path !== "string" || basename(options.watchdog.path).toLowerCase() !== "job-watchdog.exe"
    || typeof options.sandbox?.path !== "string" || basename(options.sandbox.path).toLowerCase() !== "codex.exe"
    || typeof options.node?.path !== "string" || basename(options.node.path).toLowerCase() !== "node.exe") {
    throw new Error("Offline host configuration is unavailable.");
  }
  const runtimeDirectory = realpathSync(options.runtimeDirectory), worker = { ...options.worker }, model = { ...options.model };
  const runtime = runtimeFiles(runtimeDirectory, options.runtimeManifest);
  if (![runtimeDirectory, worker.path, model.path].every((item) => contained(ROOT, item))
    || !pathsAreProtected([ROOT, POWERSHELL, options.watchdog.path, options.sandbox.path, options.node.path,
      join(ROOT, "bin", "check-windows-host-state.ps1"), runtimeDirectory, worker.path, model.path, ...runtime.map((item) => item.path)])
    || !serviceWorkspaceIsProtected(options.workspace)
    || !matchesFile(worker, 2 * 1024 * 1024)
    || createHash("sha256").update(readFileSync(worker.path, "utf8").replace(/\r\n/g, "\n"), "utf8").digest("hex") !== WORKER_HASH
    || !matchesFile(model, 64 * 1024 * 1024 * 1024)
    || !runtime.every((pin) => matchesFile(pin, 512 * 1024 * 1024))) throw new Error("Offline host verification failed.");
  const launcher = createWindowsWatchdogLauncher({ watchdog: { ...options.watchdog }, sandbox: { ...options.sandbox }, worker: { ...options.node },
    workspaceParent: options.workspaceParent, workspace: options.workspace, serviceWorkspaceRoot: workspaceRoot,
    workerArgs: [worker.path, join(runtimeDirectory, "llama-cli.exe"), model.path, options.inputName, options.outputName],
    readOnlyFiles: [worker.path, model.path], readOnlyDirectories: [runtimeDirectory], beforePermit: options.beforePermit });
  offlineLaunchers.add(launcher);
  return launcher;
}
