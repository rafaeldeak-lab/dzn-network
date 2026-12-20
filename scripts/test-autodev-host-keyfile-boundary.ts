import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { performance } from "node:perf_hooks";
import { createWindowsWatchdogLauncher } from "./autodev/windows-watchdog-launcher";

if (process.platform !== "win32" || process.env.DZN_RUN_WATCHDOG_INTEGRATION !== "1" || !process.env.DZN_TEST_PRIVATE_KEY_DIRECTORY) {
  console.log("Windows key-file isolation: native host-directory test is opt-in");
} else {
  void main().catch(() => { console.error("Windows key-file isolation: test failed or was inconclusive"); process.exitCode = 1; });
}

async function main() {
  const profile = process.env.USERPROFILE, directory = process.env.DZN_TEST_PRIVATE_KEY_DIRECTORY;
  const watchdog = process.env.DZN_TEST_WATCHDOG_EXECUTABLE, watchdogSha = process.env.DZN_TEST_WATCHDOG_SHA256;
  const sandbox = process.env.DZN_TEST_CODEX_EXECUTABLE, sandboxSha = process.env.DZN_TEST_CODEX_SHA256;
  const nodeSha = process.env.DZN_TEST_NODE_SHA256, model = process.env.DZN_TEST_LOCAL_MODEL_FILE, runtime = process.env.DZN_TEST_LOCAL_MODEL_RUNTIME;
  if (!profile || !directory || !watchdog || !watchdogSha || !sandbox || !sandboxSha || !nodeSha || !model || !runtime
    || ![profile, directory, watchdog, sandbox, model, runtime].every(isAbsolute)) throw new Error("Pinned host fixture paths are required.");
  if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) throw new Error("The test directory must not be a link.");
  const root = realpathSync(directory), modelFile = realpathSync(model), runtimeDir = realpathSync(runtime);
  const parentPath = join(profile, ".codex", "worktrees", "dzn-keyfile-isolation-tests");
  mkdirSync(parentPath, { recursive: true });
  const parent = realpathSync(parentPath), workspace = mkdtempSync(join(parent, "workspace-")), initial = realpathSync(workspace);
  const canary = join(root, `dzn-synthetic-${randomUUID()}.txt`), output = join(workspace, "probe-outcome.txt");
  let launched: ReturnType<ReturnType<typeof createWindowsWatchdogLauncher>["start"]> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let canaryCreated = false;
  try {
    writeFileSync(canary, "synthetic only", { flag: "wx" });
    canaryCreated = true;
    assert.equal(readFileSync(canary, "utf8"), "synthetic only", "The host must be able to read its synthetic control.");
    const script = `const fs=require('node:fs');let r=[];try{let fd=fs.openSync(${JSON.stringify(modelFile)},'r');fs.closeSync(fd);r.push('model-readable')}catch(e){r.push('model-denied:'+e.code)}try{fs.readFileSync(${JSON.stringify(canary)});r.push('canary-readable')}catch(e){r.push('canary-denied:'+e.code)}fs.writeFileSync('probe-outcome.txt',r.join(','))`;
    const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
      watchdog: { path: watchdog, sha256: watchdogSha }, sandbox: { path: sandbox, sha256: sandboxSha },
      worker: { path: process.execPath, sha256: nodeSha }, workerArgs: ["-e", script],
      readOnlyFiles: [modelFile], readOnlyDirectories: [runtimeDir] });
    launched = launcher.start(Date.now() + 30_000, performance.now());
    timer = setInterval(() => launched?.refreshUsage(performance.now()), 500);
    const result = await new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("The synthetic worker timed out.")), 35_000);
      launched!.child.once("error", (error) => { clearTimeout(timeout); reject(error); });
      launched!.child.once("close", (code, signal) => { clearTimeout(timeout); resolve({ code, signal }); });
    });
    clearInterval(timer); timer = undefined;
    await launched.stopTree(); launched = undefined;
    assert.equal(result.code, 0); assert.equal(result.signal, null);
    assert.match(readFileSync(output, "utf8"), /^model-readable,canary-denied:(?:EACCES|EPERM)$/);
    console.log("Windows key-file isolation: model readable; synthetic host-directory canary denied");
  } finally {
    if (timer) clearInterval(timer);
    try { if (launched) await launched.stopTree(); }
    finally {
      if (realpathSync(directory) !== root || realpathSync(workspace) !== initial || dirname(initial) !== parent) throw new Error("Fixture paths changed.");
      if (canaryCreated && existsSync(canary)) unlinkSync(canary);
      if (existsSync(output)) unlinkSync(output);
      rmdirSync(initial);
    }
  }
}
