import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "C:\\Program Files\\DZN-Autopilot";
const DIRECTORY = join(ROOT, "private", "runner");
const PERMIT = join(DIRECTORY, "status.permit");
const GUARD = join(ROOT, "bin", "check-windows-host-state.ps1");
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const GUARD_HASH = "8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f";
const CONTENT = "DZN_AUTOPILOT_LOCAL_STATUS_V1";
const RUNNER_SID = "S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350";

/** An administrator-owned local permission to send bounded status snapshots.
 * It is not job authorization or evidence of Cloudflare billing headroom. */
export function protectedStatusReportingPermitted(): boolean {
  if (process.platform !== "win32") return false;
  let fd: number | undefined;
  try {
    const guard = readFileSync(GUARD, "utf8").replace(/\r\n/g, "\n");
    if (createHash("sha256").update(guard, "utf8").digest("hex") !== GUARD_HASH) return false;
    const before = lstatSync(PERMIT);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size !== Buffer.byteLength(CONTENT)) return false;
    fd = openSync(PERMIT, "r");
    const opened = fstatSync(fd), content = readFileSync(fd), after = fstatSync(fd), current = lstatSync(PERMIT);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || opened.mtimeMs !== before.mtimeMs || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs
      || !current.isFile() || current.isSymbolicLink() || current.nlink !== 1 || current.dev !== opened.dev || current.ino !== opened.ino
      || current.size !== opened.size || current.mtimeMs !== opened.mtimeMs || !content.equals(Buffer.from(CONTENT, "ascii"))) return false;
    const guard64 = Buffer.from(guard, "utf8").toString("base64");
    const paths64 = Buffer.from(JSON.stringify([DIRECTORY, PERMIT]), "utf8").toString("base64");
    const command = `$ErrorActionPreference='Stop';$i=[Security.Principal.WindowsIdentity]::GetCurrent();`
      + `try{if($i.User.Value -ne '${RUNNER_SID}'){exit 1}}finally{$i.Dispose()};`
      + `$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${guard64}')));`
      + `$p=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${paths64}'))|ConvertFrom-Json);`
      + `foreach($t in $p){$r=(&$g -Path $t -Confidential -ServiceReader runner -NoExitOnFailure|ConvertFrom-Json);`
      + `if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1}};[Console]::Write('ok')`;
    const result = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", "-"],
      { input: command, encoding: "utf8", windowsHide: true, timeout: 15_000, maxBuffer: 16_384,
        env: { NODE_ENV: "production", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", PATH: "C:\\Windows\\System32;C:\\Windows" } });
    return !result.error && result.status === 0 && result.stdout === "ok" && !result.stderr;
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}
