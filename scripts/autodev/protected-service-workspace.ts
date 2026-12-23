import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "C:\\Program Files\\DZN-Autopilot";
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const GUARD_HASH = "8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f";

/** Check both workspace paths and their full ACL chains as the runner service. */
export function serviceWorkspaceIsProtected(workspace: string, extraFiles: readonly string[] = []): boolean {
  try {
    if (!Array.isArray(extraFiles) || extraFiles.length > 1 || extraFiles.some((file) => file !== join(workspace, "input.txt"))) return false;
    const guard = readFileSync(join(ROOT, "bin", "check-windows-host-state.ps1"), "utf8").replace(/\r\n/g, "\n");
    if (createHash("sha256").update(guard, "utf8").digest("hex") !== GUARD_HASH) return false;
    const targets = [join(ROOT, "workspaces"), workspace, ...extraFiles];
    const guard64 = Buffer.from(guard, "utf8").toString("base64"), paths64 = Buffer.from(JSON.stringify(targets), "utf8").toString("base64");
    const command = `$ErrorActionPreference='Stop';$i=[Security.Principal.WindowsIdentity]::GetCurrent();`
      + `try{if($i.User.Value -ne 'S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350'){exit 1}}finally{$i.Dispose()};`
      + `$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${guard64}')));`
      + `$p=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${paths64}'))|ConvertFrom-Json);`
      + `foreach($t in $p){$r=(&$g -Path $t -Confidential -ServiceReader runner -RunnerWorkspace -NoExitOnFailure|ConvertFrom-Json);`
      + `if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1}};[Console]::Write('ok')`;
    const result = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command", "-"],
      { input: command, encoding: "utf8", windowsHide: true, timeout: 60_000, maxBuffer: 32_768,
        env: { NODE_ENV: "production", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", PATH: "C:\\Windows\\System32;C:\\Windows" } });
    return !result.error && result.status === 0 && result.stdout === "ok";
  } catch { return false; }
}
