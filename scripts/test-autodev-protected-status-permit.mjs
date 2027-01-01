import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";

// Exercise the real fixed-path gate with mocked host identity and filesystem.
// This does not claim that a Windows service or production heartbeat exists.
const sources = {
  "node:fs": `exports.readFileSync = (...a) => globalThis.__dznStatus.read(...a);
    exports.lstatSync = (...a) => globalThis.__dznStatus.stat(...a);
    exports.fstatSync = (...a) => globalThis.__dznStatus.fstat(...a);
    exports.openSync = (...a) => globalThis.__dznStatus.open(...a);
    exports.closeSync = (...a) => globalThis.__dznStatus.close(...a);`,
  "node:child_process": "exports.spawnSync = (...a) => globalThis.__dznStatus.spawn(...a)",
};
const built = await build({ entryPoints: ["scripts/autodev/protected-status-permit.ts"], bundle: true, write: false,
  platform: "node", format: "cjs", target: "node24", logLevel: "silent", plugins: [{ name: "status-host-fixture", setup(builder) {
    builder.onResolve({ filter: /^node:(fs|child_process)$/ }, (args) => ({ path: args.path, namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({ contents: sources[args.path], loader: "js" }));
  } }] });
const loaded = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(loaded, loaded.exports, createRequire(import.meta.url));
const { protectedStatusReportingPermitted } = loaded.exports;
const guard = readFileSync("scripts/autodev/check-windows-host-state.ps1", "utf8");
const permit = Buffer.from("DZN_AUTOPILOT_LOCAL_STATUS_V1", "ascii");
function stat(change = {}) { return { isFile: () => true, isSymbolicLink: () => false, nlink: 1,
  dev: 1, ino: 2, size: permit.length, mtimeMs: 1, ...change }; }
let mode = "valid", closed = 0, called = 0, stats = 0;
globalThis.__dznStatus = {
  read(value) { if (typeof value === "string") return mode === "bad-guard" ? "bad" : guard; return mode === "bad-content" ? Buffer.alloc(permit.length) : permit; },
  stat() { stats++; return stat(mode === "hardlink" ? { nlink: 2 } : mode === "replaced" && stats > 1 ? { ino: 3 } : {}); },
  fstat() { return stat(); }, open() { return 7; }, close() { closed++; },
  spawn(_exe, _args, options) {
    called++; assert.match(options.input, /ServiceReader runner/); assert.match(options.input, /WindowsIdentity/);
    return { status: mode === "denied" ? 1 : 0, stdout: mode === "denied" ? "" : "ok", stderr: "" };
  },
};
try {
  if (process.platform === "win32") {
    assert.equal(protectedStatusReportingPermitted(), true);
    for (const value of ["bad-guard", "bad-content", "hardlink", "replaced", "denied"]) {
      mode = value; stats = 0;
      assert.equal(protectedStatusReportingPermitted(), false, `${value} must fail closed`);
    }
    assert.ok(closed > 0 && called > 0);
  } else assert.equal(protectedStatusReportingPermitted(), false);
  console.log("Protected status permit: fixed content, identity/ACL invocation and replacement checks passed with synthetic host identity.");
} finally { delete globalThis.__dznStatus; }
