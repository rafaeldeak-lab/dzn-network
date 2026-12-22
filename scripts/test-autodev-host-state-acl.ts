import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

// This exercises the actual Windows security descriptors on the current host.
// It deliberately creates no privileged directory and provisions no secrets.
if (process.platform !== "win32") {
  console.log("Windows host ACL checks skipped: Windows is required.");
} else {
  const root = process.env.SystemRoot;
  const programFiles = process.env.ProgramFiles;
  if (!root || !programFiles) throw new Error("Windows system paths are unavailable.");
  const powershell = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = resolve("scripts/autodev/check-windows-host-state.ps1");
  function check(path: string, confidential = false) {
    const command = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-File", script, "-Path", path,
      ...(confidential ? ["-Confidential"] : [])], { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
    assert.ifError(command.error);
    assert.equal(command.signal, null);
    const result = JSON.parse(command.stdout.trim()) as { ok: boolean; reason: string; confidential: boolean };
    assert.equal(command.status, result.ok ? 0 : 1);
    assert.equal(result.confidential, confidential);
    return result;
  }
  const publicCheck = check(programFiles);
  assert.deepEqual({ ok: publicCheck.ok, reason: publicCheck.reason },
    { ok: true, reason: "protected_acl_observed" }, "Program Files and every parent must pass the integrity check on this host.");
  const privateCheck = check(programFiles, true);
  assert.equal(privateCheck.ok, false, "The public Program Files root must not be accepted for credential storage.");
  assert.equal(privateCheck.reason, "untrusted_read_access");
  const relative = check(".\\credentials", true);
  assert.equal(relative.ok, false);
  assert.equal(relative.reason, "invalid_path");
  const missing = check(join(programFiles, "DZN-DOES-NOT-EXIST-ACL-TEST"), true);
  assert.equal(missing.ok, false, "An unavailable path must fail closed.");
  console.log("Windows host ACL check: real integrity, confidentiality and unavailable-path checks passed.");
}
