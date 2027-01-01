import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

if (process.platform !== "win32") {
  console.log("Windows watchdog SCM checks: Windows is required.");
} else {
  const windows = process.env.SystemRoot;
  assert.ok(windows);
  const compiler = join(windows, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  const root = realpathSync(tmpdir()), directory = mkdtempSync(join(root, "dzn-watchdog-scm-check-"));
  const pins = join(directory, "pins.cs"), harness = join(directory, "harness.cs"), executable = join(directory, "check.exe");
  try {
    writeFileSync(pins, 'internal static class DznSnapshotPins { public const string NodeSha256="0", RecoveryBridgeSha256="0", PowerShellSha256="0"; }', { flag: "wx" });
    writeFileSync(harness, `using System; using System.Reflection; using System.ServiceProcess;
internal static class DznScmCheck {
  static bool Match(MethodInfo m, uint type, uint start, uint error, string binary, string account, string expected) {
    return (bool)m.Invoke(null, new object[] { type, start, error, binary, account, expected });
  }
  static int Main() {
    Type t = typeof(DznWatchdogService);
    MethodInfo m = t.GetMethod("RunnerConfigurationMatches", BindingFlags.NonPublic | BindingFlags.Static);
    string path = @"C:\\Program Files\\DZN-Autopilot\\bin\\dzn-autopilot-runner.exe", quoted = "\\\"" + path + "\\\"", account = @"NT SERVICE\\DznAutopilotRunner";
    if (m == null || !Match(m, 0x10, 3, 1, quoted, account, path)
      || Match(m, 0x20, 3, 1, quoted, account, path) || Match(m, 0x10, 2, 1, quoted, account, path)
      || Match(m, 0x10, 3, 0, quoted, account, path) || Match(m, 0x10, 3, 1, quoted + " --extra", account, path)
      || Match(m, 0x10, 3, 1, quoted, "LocalSystem", path) || Match(m, 0x10, 3, 1, quoted, account, "relative.exe")) return 1;
    bool exists = false; foreach (ServiceController s in ServiceController.GetServices()) { using (s) { if (s.ServiceName == "DznAutopilotRunner") exists = true; } }
    if (!exists) {
      object instance = Activator.CreateInstance(t, true);
      MethodInfo query = t.GetMethod("RunnerConfigurationValid", BindingFlags.NonPublic | BindingFlags.Instance);
      if (query == null || (bool)query.Invoke(instance, null)) return 1;
    }
    return 0;
  }
}`, { flag: "wx" });
    const args = ["/nologo", "/target:exe", "/main:DznScmCheck", "/reference:System.ServiceProcess.dll", `/out:${executable}`,
      resolve("scripts/autodev/windows-watchdog-service.cs"), resolve("scripts/autodev/windows-local-status-broker.cs"),
      resolve("scripts/autodev/windows-contained-process.cs"), pins, harness];
    const compiled = spawnSync(compiler, args, { encoding: "utf8", windowsHide: true, timeout: 30_000, maxBuffer: 8_192 });
    assert.ifError(compiled.error); assert.equal(compiled.status, 0, `Watchdog SCM compilation failed: ${compiled.stderr || compiled.stdout}`);
    const run = spawnSync(executable, [], { encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192 });
    assert.ifError(run.error); assert.equal(run.status, 0, "SCM configuration validation failed.");
    console.log("Windows watchdog SCM configuration and missing-service denial passed; no service was installed.");
  } finally {
    const actual = realpathSync(directory);
    if (lstatSync(directory).isSymbolicLink() || dirname(actual).toLowerCase() !== root.toLowerCase()
      || !basename(actual).startsWith("dzn-watchdog-scm-check-")) throw new Error("Unexpected SCM test directory");
    for (const file of [pins, harness, executable]) if (existsSync(file)) unlinkSync(file);
    rmdirSync(actual);
  }
}
