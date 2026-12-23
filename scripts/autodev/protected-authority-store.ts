import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openAuthorityRecordStore } from "./authority-record-store";

const ROOT = "C:\\Program Files\\DZN-Autopilot";
const STATE = join(ROOT, "state");
const DATABASE = join(STATE, "authority.sqlite");
const GUARD = join(ROOT, "bin", "check-windows-host-state.ps1");
const GUARD_HASH = "9cf85cde62b9b13afe6090aed2773c1c86ca8005a4d8dc641b4add787e899481";
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const RUNNER_SID = "S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350";
const protectedStores = new WeakSet<object>();

/** Process-local provenance; callers still need worker isolation and a spend boundary. */
export function isProtectedAuthorityStore(value: unknown): value is ReturnType<typeof openProtectedAuthorityStore> {
  return typeof value === "object" && value !== null && protectedStores.has(value);
}

/** Use only the pinned verifier and the fixed runner-state ACL policy. */
function privateRunnerPaths(paths: readonly string[]): boolean {
  try {
    const guard = readFileSync(GUARD, "utf8").replace(/\r\n/g, "\n");
    if (createHash("sha256").update(guard, "utf8").digest("hex") !== GUARD_HASH) return false;
    const guard64 = Buffer.from(guard, "utf8").toString("base64"), paths64 = Buffer.from(JSON.stringify(paths), "utf8").toString("base64");
    const command = `$ErrorActionPreference='Stop';$i=[Security.Principal.WindowsIdentity]::GetCurrent();`
      + `try{if($i.User.Value -ne '${RUNNER_SID}'){exit 1}}finally{$i.Dispose()};`
      + `$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${guard64}')));`
      + `$p=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${paths64}'))|ConvertFrom-Json);`
      + `foreach($t in $p){$r=(&$g -Path $t -Confidential -ServiceReader runner -RunnerState -NoExitOnFailure|ConvertFrom-Json);`
      + `if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1}};[Console]::Write('ok')`;
    const result = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", "-"],
      { input: command, encoding: "utf8", windowsHide: true, timeout: 20_000, maxBuffer: 16_384,
        env: { NODE_ENV: "production", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", PATH: "C:\\Windows\\System32;C:\\Windows" } });
    return !result.error && result.status === 0 && result.stdout === "ok";
  } catch { return false; }
}

function regularSingleLink(path: string): boolean {
  let fd: number | undefined;
  try {
    const before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) return false;
    fd = openSync(path, "r");
    const opened = fstatSync(fd), current = lstatSync(path);
    return opened.isFile() && opened.nlink === 1 && current.isFile() && !current.isSymbolicLink() && current.nlink === 1
      && opened.dev === before.dev && opened.ino === before.ino && current.dev === opened.dev && current.ino === opened.ino;
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}

/**
 * Open the real host journal only as the dedicated runner virtual account and
 * only beneath the fixed protected state directory. This is not a sandbox:
 * the service must keep the state path inaccessible to the isolated worker.
 * SQLite sidecars inherit the state ACL and are checked whenever present.
 */
export function openProtectedAuthorityStore(options?: Parameters<typeof openAuthorityRecordStore>[1]) {
  if (process.platform !== "win32" || !privateRunnerPaths([STATE])) throw new Error("Protected runner state is unavailable.");
  try {
    // CreateNew avoids following or replacing an existing path. SQLite can
    // initialise an empty file, and subsequent openings verify its ACL.
    const fd = openSync(DATABASE, "wx", 0o600);
    closeSync(fd);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new Error("Protected runner state is unavailable.");
  }
  const related = [DATABASE, `${DATABASE}-journal`, `${DATABASE}-wal`, `${DATABASE}-shm`];
  const checkPresent = () => {
    try {
      // lstat sees dangling links that existsSync would treat as absent.
      const present = related.filter((path) => {
        try { lstatSync(path); return true; }
        catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
      });
      return present.includes(DATABASE) && present.every(regularSingleLink) && privateRunnerPaths([STATE, ...present]);
    } catch { return false; }
  };
  if (!checkPresent()) throw new Error("Protected runner state is unavailable.");
  const store = openAuthorityRecordStore(DATABASE, options);
  if (!checkPresent()) {
    store.close();
    throw new Error("Protected runner state is unavailable.");
  }
  protectedStores.add(store);
  return store;
}
