import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "C:\\Program Files\\DZN-Autopilot";
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const GUARD = join(ROOT, "bin", "check-windows-host-state.ps1");
const READER = join(ROOT, "bin", "get-windows-owner-credential.ps1");
const GUARD_HASH = "8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f";
const READER_HASH = "5e42a388b8a59b08b41fd4c182ab01f83649f0c1084f97813829da30e7b71404";
const ENV = Object.freeze({ NODE_ENV: "production" as const, SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", PATH: "C:\\Windows\\System32;C:\\Windows" });

/**
 * Service-only owner authorization credential adapter; never call from a worker. The returned buffer is
 * sensitive and the caller must clear it promptly. This is not proof that
 * worker isolation, app permissions, spending controls or merge safety exist.
 */
export function readProtectedOwnerCredential(): Buffer {
  if (process.platform !== "win32") throw new Error("Protected owner credential unavailable.");
  try {
    const guard = readFileSync(GUARD, "utf8").replace(/\r\n/g, "\n");
    const reader = readFileSync(READER, "utf8").replace(/\r\n/g, "\n");
    if (createHash("sha256").update(guard, "utf8").digest("hex") !== GUARD_HASH
      || createHash("sha256").update(reader, "utf8").digest("hex") !== READER_HASH) throw new Error("unavailable");
    const guard64 = Buffer.from(guard, "utf8").toString("base64");
    const paths64 = Buffer.from(JSON.stringify([POWERSHELL, GUARD, READER]), "utf8").toString("base64");
    const command = `$ErrorActionPreference='Stop';$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${guard64}')));`
      + `$p=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${paths64}'))|ConvertFrom-Json);`
      + `foreach($t in $p){$r=(&$g -Path $t -NoExitOnFailure|ConvertFrom-Json);if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1}};[Console]::Write('ok')`;
    const observed = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", "-"],
      { input: command, encoding: "utf8", windowsHide: true, timeout: 20_000, maxBuffer: 16_384, env: ENV });
    if (observed.error || observed.status !== 0 || observed.stdout !== "ok" || observed.stderr) throw new Error("unavailable");
    const result = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-File", READER],
      { windowsHide: true, timeout: 20_000, maxBuffer: 65_536, env: ENV });
    const stderrLength = result.stderr?.length ?? 0;
    if (result.stderr) result.stderr.fill(0);
    if (result.error || result.status !== 0 || stderrLength !== 0 || !Buffer.isBuffer(result.stdout)
      || result.stdout.length < 32 || result.stdout.length > 256) {
      if (Buffer.isBuffer(result.stdout)) result.stdout.fill(0);
      throw new Error("unavailable");
    }
    return result.stdout;
  } catch { throw new Error("Protected owner credential unavailable."); }
}
