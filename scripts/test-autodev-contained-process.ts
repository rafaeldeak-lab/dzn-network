import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { buildSync } from "esbuild";

if (process.platform !== "win32") {
  console.log("Windows process containment: native test requires Windows");
} else {
  const root = realpathSync(tmpdir()), directory = mkdtempSync(join(root, "dzn-contained-process-test-"));
  const executable = join(directory, "containment-test.exe");
  const bridge = join(directory, "runner-snapshot.cjs");
  const dispatch = join(directory, "runner-dispatch.cjs");
  let passed = false;
  try {
    const windows = process.env.SystemRoot;
    assert.ok(windows, "The Windows installation path is required");
    const compiler = join(windows, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
    buildSync({ entryPoints: ["scripts/autodev/windows-snapshot-bridge.ts"], bundle: true, outfile: bridge,
      platform: "node", format: "cjs", target: "node24", logLevel: "silent" });
    buildSync({ entryPoints: ["scripts/autodev/windows-dispatch-bridge.ts"], bundle: true, outfile: dispatch,
      platform: "node", format: "cjs", target: "node24", logLevel: "silent" });
    const compiled = spawnSync(compiler, ["/nologo", "/target:exe", "/platform:x64", `/out:${executable}`,
      resolve("scripts/autodev/windows-contained-process.cs"), resolve("scripts/test-windows-contained-process.cs")],
    { encoding: "utf8", windowsHide: true, timeout: 30_000 });
    assert.ifError(compiled.error);
    assert.equal(compiled.status, 0, `Containment test compilation failed: ${compiled.stderr || compiled.stdout}`);
    const test = spawnSync(executable, ["suite", directory, bridge, dispatch], { encoding: "utf8", windowsHide: true, timeout: 60_000, maxBuffer: 8_192 });
    assert.ifError(test.error);
    assert.equal(test.status, 0, `Native containment test failed: ${test.stderr || test.stdout}`);
    assert.match(test.stdout, /normal execution, stop, timeout, completed parent and crash cleanup; environment and handles isolated; breakaway denied/);
    console.log(test.stdout.trim());
    passed = true;
  } finally {
    // Preserve evidence on failure. Never recursively delete a computed path.
    if (passed) {
      const actual = realpathSync(directory);
      if (lstatSync(directory).isSymbolicLink() || dirname(actual).toLowerCase() !== root.toLowerCase()
        || !basename(actual).startsWith("dzn-contained-process-test-")) throw new Error("Unexpected containment test directory");
      for (const scenario of ["stop", "crash", "timeout", "completed"]) {
        const subdir = join(actual, scenario);
        if (lstatSync(subdir).isSymbolicLink() || dirname(realpathSync(subdir)).toLowerCase() !== actual.toLowerCase()) throw new Error("Unexpected containment test scenario");
        for (const name of ["child.pid", "descendant.pid", "release.flag"]) {
          const file = join(subdir, name);
          if (existsSync(file)) {
            if (dirname(realpathSync(file)).toLowerCase() !== realpathSync(subdir).toLowerCase()) throw new Error("Unexpected containment test file");
            unlinkSync(file);
          }
        }
        rmdirSync(subdir);
      }
      const synthetic = join(actual, "synthetic-handle.txt");
      if (dirname(realpathSync(synthetic)).toLowerCase() !== actual.toLowerCase()) throw new Error("Unexpected synthetic handle file");
      unlinkSync(synthetic);
      if (dirname(realpathSync(executable)).toLowerCase() !== actual.toLowerCase()) throw new Error("Unexpected containment test executable");
      unlinkSync(executable);
      if (dirname(realpathSync(bridge)).toLowerCase() !== actual.toLowerCase()) throw new Error("Unexpected containment test bridge");
      unlinkSync(bridge);
      if (dirname(realpathSync(dispatch)).toLowerCase() !== actual.toLowerCase()) throw new Error("Unexpected dispatch bridge test file");
      unlinkSync(dispatch);
      rmdirSync(actual);
    }
  }
}
