import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathsAreProtected } from "./protected-install-paths";

const ROOT = "C:\\Program Files\\DZN-Autopilot";
const BIN = join(ROOT, "bin"), MANIFEST = join(BIN, "service-bundle-manifest.json");
const PIN = join(BIN, "service-bundle-manifest.sha256"), RUNNER = join(BIN, "dzn-autopilot-runner.exe");
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const WATCHDOG_SID = "S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292";

function readRegular(path: string, maximum: number): Buffer {
  let fd: number | undefined;
  try {
    const before = lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size < 1 || before.size > maximum) throw new Error("unavailable");
    fd = openSync(path, "r");
    const opened = fstatSync(fd), bytes = readFileSync(fd), after = fstatSync(fd), current = lstatSync(path);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs || bytes.length !== opened.size
      || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || !current.isFile() || current.isSymbolicLink()
      || current.nlink !== 1 || current.dev !== opened.dev || current.ino !== opened.ino
      || current.size !== opened.size || current.mtimeMs !== opened.mtimeMs) throw new Error("unavailable");
    return bytes;
  } finally { if (fd !== undefined) closeSync(fd); }
}

/** Recovery only starts the pinned runner; it never authorizes jobs, spend or publishing. */
function main(): boolean {
  if (process.platform !== "win32" || process.argv.length !== 2) return false;
  try {
    if (!pathsAreProtected([ROOT, BIN, MANIFEST, PIN, RUNNER, POWERSHELL])) return false;
    const pin = new TextDecoder("utf-8", { fatal: true }).decode(readRegular(PIN, 64));
    const bytes = readRegular(MANIFEST, 131_072);
    if (!/^[a-f0-9]{64}$/.test(pin) || createHash("sha256").update(bytes).digest("hex") !== pin) return false;
    const manifest: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return false;
    const data = manifest as Record<string, unknown>;
    if (data.version !== 1 || data.kind !== "release-service-bundle" || data.readyToInstall !== true
      || !Array.isArray(data.files) || data.files.length < 1 || data.files.length > 256) return false;
    const matching = data.files.filter((value: unknown) => value && typeof value === "object" && !Array.isArray(value)
      && typeof (value as Record<string, unknown>).name === "string"
      && ((value as Record<string, unknown>).name as string).toLowerCase() === "dzn-autopilot-runner.exe");
    if (matching.length !== 1) return false;
    const entry = matching[0] as Record<string, unknown>;
    if (entry.name !== "dzn-autopilot-runner.exe" || typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(entry.sha256)
      || !Number.isSafeInteger(entry.size) || (entry.size as number) < 1 || (entry.size as number) > 33_554_432) return false;
    const runner = readRegular(RUNNER, 33_554_432);
    if (runner.length !== entry.size || createHash("sha256").update(runner).digest("hex") !== entry.sha256) return false;
    const command = `$ErrorActionPreference='Stop';$i=[Security.Principal.WindowsIdentity]::GetCurrent();`
      + `try{if($i.User.Value -ne '${WATCHDOG_SID}'){exit 1}}finally{$i.Dispose()};[Console]::Write('ok')`;
    const observed = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", "-"],
      { input: command, encoding: "utf8", windowsHide: true, timeout: 15_000, maxBuffer: 16_384,
        env: { NODE_ENV: "production", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", PATH: "C:\\Windows\\System32;C:\\Windows" } });
    return !observed.error && observed.status === 0 && observed.stdout === "ok" && !observed.stderr;
  } catch { return false; }
}

// No paths, policy or provider details are emitted to service logs.
process.exitCode = main() ? 0 : 1;
