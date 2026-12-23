import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { buildSync } from "esbuild";

// Run the actual bundled host entry as this ordinary user. This verifies
// rejection, not installed service identity, job execution, or live status.
const compiled = buildSync({ entryPoints: ["scripts/autodev/windows-dispatch-bridge.ts"], bundle: true,
  write: false, platform: "node", format: "cjs", target: "node24", logLevel: "silent" }).outputFiles[0].text;
const root = realpathSync(tmpdir()), directory = mkdtempSync(join(root, "dzn-dispatch-bridge-check-"));
const bridge = join(directory, "runner-dispatch.cjs");
try {
  writeFileSync(bridge, compiled, { flag: "wx" });
  for (const args of [[], ["untrusted-task"]]) {
    const child = spawnSync(process.execPath, [bridge, ...args], { input: "untrusted task input", encoding: "utf8",
      windowsHide: true, timeout: 30_000, maxBuffer: 8_192,
      env: { NODE_ENV: "test", SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, PATH: process.env.PATH } });
    assert.ifError(child.error);
    assert.equal(child.status, 1, "An unverified host or caller-selected task must be denied.");
    assert.equal(child.stdout, "");
    assert.equal(child.stderr, "");
  }
} finally {
  const actual = realpathSync(directory);
  if (lstatSync(directory).isSymbolicLink() || dirname(actual).toLowerCase() !== root.toLowerCase()
    || !basename(actual).startsWith("dzn-dispatch-bridge-check-")) throw new Error("Unexpected bridge test directory");
  if (existsSync(bridge)) {
    if (dirname(realpathSync(bridge)).toLowerCase() !== actual.toLowerCase()) throw new Error("Unexpected bridge test file");
    unlinkSync(bridge);
  }
  rmdirSync(actual);
}
console.log("Bundled dispatch bridge: unverified host and caller-supplied task denied; no job was run.");
