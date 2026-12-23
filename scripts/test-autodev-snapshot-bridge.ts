import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { buildSync } from "esbuild";

// Execute the same bundled bridge as the service. The current process is not
// the installed runner; the real network/spending gate must remain closed.
const compiled = buildSync({ entryPoints: ["scripts/autodev/windows-snapshot-bridge.ts"], bundle: true,
  write: false, platform: "node", format: "cjs", target: "node24", logLevel: "silent" }).outputFiles[0].text;
const tempRoot = realpathSync(tmpdir()), directory = mkdtempSync(join(tempRoot, "dzn-snapshot-bridge-check-"));
const executable = join(directory, "runner-snapshot.cjs");
try {
  writeFileSync(executable, compiled, { flag: "wx" });
  for (const input of [JSON.stringify({ runner: new Date().toISOString(), watchdog: null }), "x".repeat(514)]) {
    const child = spawnSync(process.execPath, [executable], {
      input, encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 8_192,
      env: { NODE_ENV: "test", SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, PATH: process.env.PATH },
    });
    assert.ifError(child.error);
    assert.equal(child.status, 1, "A non-service or unverified host must not report a snapshot.");
    assert.equal(child.stdout, "");
    assert.equal(child.stderr, "");
  }
} finally {
  const actual = realpathSync(directory);
  if (lstatSync(directory).isSymbolicLink() || dirname(actual).toLowerCase() !== tempRoot.toLowerCase()
    || !basename(actual).startsWith("dzn-snapshot-bridge-check-")) throw new Error("Unexpected bridge test directory");
  if (existsSync(executable)) {
    if (dirname(realpathSync(executable)).toLowerCase() !== actual.toLowerCase()) throw new Error("Unexpected bridge test file");
    unlinkSync(executable);
  }
  rmdirSync(directory);
}
console.log("Bundled snapshot bridge: unverified host and oversized input denied; no live heartbeat claimed.");
