import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "C:\\Program Files\\DZN-Autopilot";
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const GUARD_HASH = "8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f";

/** Run the pinned Windows ACL-chain verifier on host-owned paths. */
export function pathsAreProtected(targets: readonly string[]): boolean {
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
