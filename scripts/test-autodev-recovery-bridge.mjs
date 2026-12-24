import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { build } from "esbuild";

// Exercises the actual bundled bridge with synthetic installed-host identity;
// no Windows service is started and no live recovery is claimed.
const sources = {
  "./protected-install-paths": "exports.pathsAreProtected = p => globalThis.__dznRecovery.protected(p)",
  "node:child_process": "exports.spawnSync = (...a) => globalThis.__dznRecovery.spawn(...a)",
  "node:fs": `exports.lstatSync = (...a) => globalThis.__dznRecovery.stat(...a);
    exports.fstatSync = (...a) => globalThis.__dznRecovery.fstat(...a);
    exports.openSync = (...a) => globalThis.__dznRecovery.open(...a);
    exports.readFileSync = (...a) => globalThis.__dznRecovery.read(...a);
    exports.closeSync = (...a) => globalThis.__dznRecovery.close(...a);`,
};
const built = await build({ entryPoints: ["scripts/autodev/windows-recovery-bridge.ts"], bundle: true, write: false,
  platform: "node", format: "cjs", target: "node24", logLevel: "silent", plugins: [{ name: "recovery-host-fixture", setup(builder) {
    builder.onResolve({ filter: /^(\.\/protected-install-paths|node:child_process|node:fs)$/ },
      (args) => ({ path: args.path, namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({ contents: sources[args.path], loader: "js" }));
  } }] });
const code = built.outputFiles[0].text, require = createRequire(import.meta.url), previousExit = process.exitCode;
const runner = Buffer.from("trusted runner bytes"), digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function scenario(mode) {
  const entry = { name: "dzn-autopilot-runner.exe", size: runner.length, sha256: mode === "wrong-runner" ? "0".repeat(64) : digest(runner) };
  const manifest = Buffer.from(JSON.stringify({ version: 1, kind: "release-service-bundle", readyToInstall: mode !== "disabled", files: mode === "duplicate" ? [entry, entry] : [entry] }));
  const pin = Buffer.from(mode === "wrong-pin" ? "0".repeat(64) : digest(manifest));
  const handles = new Map(); let next = 10, calls = 0;
  function contents(path) {
    if (/service-bundle-manifest\.sha256$/i.test(path)) return pin;
    if (/service-bundle-manifest\.json$/i.test(path)) return manifest;
    if (/dzn-autopilot-runner\.exe$/i.test(path)) return runner;
    throw new Error("unexpected path");
  }
  function stat(path) {
    const bytes = contents(path);
    return { isFile: () => true, isSymbolicLink: () => false, nlink: mode === "hardlink" && /runner\.exe$/i.test(path) ? 2 : 1,
      dev: 1, ino: /sha256$/i.test(path) ? 1 : /json$/i.test(path) ? 2 : 3, size: bytes.length, mtimeMs: 1 };
  }
  globalThis.__dznRecovery = {
    protected: () => mode !== "unprotected", stat, fstat(fd) { return stat(handles.get(fd)); },
    open(path) { const fd = next++; handles.set(fd, path); return fd; }, read(fd) { return contents(handles.get(fd)); }, close(fd) { handles.delete(fd); },
    spawn(_exe, _args, options) { calls++; assert.match(options.input, /WindowsIdentity/);
      return { status: mode === "wrong-identity" ? 1 : 0, stdout: mode === "wrong-identity" ? "" : "ok", stderr: "" }; },
  };
  process.exitCode = undefined;
  const loaded = { exports: {} };
  new Function("module", "exports", "require", code)(loaded, loaded.exports, require);
  return { exit: process.exitCode, calls };
}
try {
  if (process.platform === "win32") {
    assert.equal(scenario("valid").exit, 0);
    for (const mode of ["unprotected", "wrong-pin", "wrong-runner", "disabled", "duplicate", "hardlink", "wrong-identity"]) {
      const outcome = scenario(mode);
      assert.equal(outcome.exit, 1, `${mode} must fail closed`);
      if (mode !== "wrong-identity") assert.equal(outcome.calls, 0, "Invalid files cannot reach service-identity inspection.");
    }
  } else assert.equal(scenario("valid").exit, 1);
  console.log("Recovery bridge: pinned runner, manifest and service identity checks passed with synthetic host identity.");
} finally { process.exitCode = previousExit; delete globalThis.__dznRecovery; }
