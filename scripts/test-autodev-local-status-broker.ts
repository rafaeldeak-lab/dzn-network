import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

if (process.platform !== "win32") {
  console.log("Local status broker identity check requires Windows");
} else {
  const tempRoot = realpathSync(tmpdir());
  const directory = mkdtempSync(join(tempRoot, "dzn-status-broker-check-"));
  const executable = join(directory, "identity-check.exe");
  try {
    const windows = process.env.SystemRoot;
    assert.ok(windows, "The Windows installation path is required");
    const compiler = join(windows, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
    const compiled = spawnSync(compiler, ["/nologo", "/target:exe", "/platform:x64", `/out:${executable}`,
      resolve("scripts/autodev/windows-local-status-broker.cs"), resolve("scripts/test-windows-local-status-broker.cs")],
    { encoding: "utf8", windowsHide: true, timeout: 30_000 });
    assert.equal(compiled.status, 0, `Broker compilation failed: ${compiled.stderr || compiled.stdout}`);
    const checked = spawnSync(executable, [], { encoding: "utf8", windowsHide: true, timeout: 10_000 });
    assert.equal(checked.status, 0, `Broker did not fail closed for this user: ${checked.error?.message ?? checked.status}`);
    console.log("Windows status broker: ordinary-user identity rejected; no service heartbeat claimed");
  } finally {
    const actual = realpathSync(directory);
    if (lstatSync(directory).isSymbolicLink() || dirname(actual).toLowerCase() !== tempRoot.toLowerCase()
      || !basename(actual).startsWith("dzn-status-broker-check-")) throw new Error("Unexpected broker test directory");
    if (existsSync(executable)) {
      if (dirname(realpathSync(executable)).toLowerCase() !== actual.toLowerCase()) throw new Error("Unexpected broker test executable");
      unlinkSync(executable);
    }
    rmdirSync(directory);
  }
}
