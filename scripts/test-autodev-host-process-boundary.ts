import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";

import { createWindowsWatchdogLauncher } from "./autodev/windows-watchdog-launcher";

if (process.platform !== "win32" || process.env.DZN_RUN_WATCHDOG_INTEGRATION !== "1") {
  console.log("Windows host-process isolation: native integration is opt-in");
} else {
  void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}

async function main() {
  const profile = process.env.USERPROFILE, systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  const watchdog = process.env.DZN_TEST_WATCHDOG_EXECUTABLE, watchdogSha = process.env.DZN_TEST_WATCHDOG_SHA256;
  const sandbox = process.env.DZN_TEST_CODEX_EXECUTABLE, sandboxSha = process.env.DZN_TEST_CODEX_SHA256;
  if (!profile || !systemRoot || !watchdog || !watchdogSha || !sandbox || !sandboxSha
    || ![profile, systemRoot, watchdog, sandbox].every(isAbsolute)) throw new Error("Pinned Windows test paths are required.");

  const parentPath = join(profile, ".codex", "worktrees", "dzn-process-isolation-tests");
  mkdirSync(parentPath, { recursive: true });
  const parent = realpathSync(parentPath);
  const runtime = mkdtempSync(join(parent, "runtime-")), workspace = mkdtempSync(join(parent, "workspace-"));
  const actualRuntime = realpathSync(runtime), actualWorkspace = realpathSync(workspace);
  const fixture = join(runtime, "process-boundary-fixture.exe");
  const baseline = join(workspace, "host-baseline.txt"), output = join(workspace, "sandbox-outcome.txt");
  const compiler = join(systemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  const source = join(process.cwd(), "scripts", "fixtures", "autodev-process-boundary.cs");
  const minimalEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", SystemRoot: systemRoot, WINDIR: systemRoot, PATH: `${join(systemRoot, "System32")};${systemRoot}` };
  let canary: ReturnType<typeof spawn> | undefined;
  let canaryClosed: Promise<void> | undefined;
  try {
    const compile = spawnSync(compiler, ["/nologo", "/target:exe", "/platform:x64", `/out:${fixture}`, source],
      { windowsHide: true, env: minimalEnv, timeout: 15000, stdio: "ignore" });
    if (compile.status !== 0 || !existsSync(fixture)) throw new Error("The synthetic process fixture could not be compiled.");

    // The separate process contains only a synthetic canary and no inherited credentials.
    canary = spawn(fixture, ["canary"], { windowsHide: true, env: minimalEnv, stdio: ["pipe", "pipe", "ignore"] });
    canaryClosed = new Promise((resolve) => { canary!.once("close", () => resolve()); canary!.once("error", () => resolve()); });
    const identity = await new Promise<string>((resolve, reject) => {
      let text = "";
      const timer = setTimeout(() => reject(new Error("The synthetic host canary did not start.")), 5000);
      canary!.once("error", (error) => { clearTimeout(timer); reject(error); });
      canary!.stdout?.on("data", (chunk) => {
        text += String(chunk);
        if (text.includes("\n")) { clearTimeout(timer); resolve(text.trim()); }
      });
    });
    const match = /^(\d+):(\d+)$/.exec(identity);
    if (!match || Number(match[1]) !== canary?.pid) throw new Error("Synthetic host canary identity mismatch.");
    const probeArgs = ["probe", match[1], match[2]];
    const direct = spawnSync(fixture, [...probeArgs, baseline], { windowsHide: true, env: minimalEnv, timeout: 5000, stdio: "ignore" });
    if (direct.status !== 0 || !existsSync(baseline) || readFileSync(baseline, "utf8") !== "readable,opened,opened,opened,opened") {
      throw new Error("The ordinary same-user control could not read the synthetic canary; the test is inconclusive.");
    }

    const fixtureSha = createHash("sha256").update(readFileSync(fixture)).digest("hex");
    const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
      watchdog: { path: watchdog, sha256: watchdogSha }, sandbox: { path: sandbox, sha256: sandboxSha },
      worker: { path: fixture, sha256: fixtureSha }, workerArgs: [...probeArgs, "sandbox-outcome.txt"], readOnlyFiles: [fixture] });
    const launched = launcher.start(Date.now() + 20000, performance.now());
    const refresh = setInterval(() => launched.refreshUsage(performance.now()), 500);
    let exit: { code: number | null; signal: string | null };
    try {
      exit = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { launched.child.kill(); reject(new Error("The isolated synthetic worker timed out.")); }, 25000);
        launched.child.once("error", (error) => { clearTimeout(timeout); reject(error); });
        launched.child.once("close", (code, signal) => { clearTimeout(timeout); resolve({ code, signal }); });
      });
    } finally { clearInterval(refresh); await launched.stopTree(); }
    if (exit.code !== 0 || exit.signal || !existsSync(output)) throw new Error("The isolated synthetic worker did not complete; the test is inconclusive.");
    assert.equal(readFileSync(output, "utf8"), "denied,denied,denied,denied,denied",
      "The isolated worker must not open a same-user host process for reading, writing, handle duplication, thread creation or termination.");

    // Abruptly stop a separate synthetic supervisor and confirm its own
    // canary exits when the supervisor's inherited input pipe closes.
    const supervisor = spawn(fixture, ["supervisor"], { windowsHide: true, env: minimalEnv, stdio: ["pipe", "pipe", "ignore"] });
    const supervisorClosed = new Promise<void>((resolve) => { supervisor.once("close", () => resolve()); supervisor.once("error", () => resolve()); });
    const waitForSupervisor = async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([supervisorClosed.then(() => true), new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 5000); })]);
      } finally { if (timer) clearTimeout(timer); }
    };
    try {
      const childIdentity = await new Promise<string>((resolve, reject) => {
        let text = "";
        const timer = setTimeout(() => reject(new Error("The synthetic supervisor did not start.")), 5000);
        supervisor.once("error", (error) => { clearTimeout(timer); reject(error); });
        supervisor.stdout?.on("data", (chunk) => {
          text += String(chunk);
          if (text.includes("\n")) { clearTimeout(timer); resolve(text.trim()); }
        });
      });
      const supervised = /^(\d+):(\d+)$/.exec(childIdentity);
      const childPid = Number(supervised?.[1]);
      if (!supervised || !Number.isSafeInteger(childPid) || childPid < 1 || childPid === supervisor.pid || childPid === process.pid) {
        throw new Error("The synthetic supervisor returned an invalid canary identity.");
      }
      supervisor.kill();
      if (!await waitForSupervisor()) throw new Error("The synthetic supervisor did not stop.");
      const deadline = performance.now() + 5000;
      let exited = false;
      while (performance.now() < deadline) {
        try { process.kill(childPid, 0); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
          exited = true; break;
        }
        await delay(50);
      }
      assert.equal(exited, true, "The synthetic canary must exit after its supervisor is stopped.");
    } finally {
      supervisor.stdin?.end(); supervisor.kill();
      if (!await waitForSupervisor()) throw new Error("Synthetic supervisor cleanup could not be confirmed.");
    }
    console.log("Windows host-process isolation: synthetic canary access denied");
  } finally {
    let canaryNeededKill = false;
    if (canary) {
      const waitForClose = async () => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([canaryClosed!.then(() => true), new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 3000); })]);
        } finally { if (timer) clearTimeout(timer); }
      };
      canary.stdin?.end();
      if (!await waitForClose()) {
        canaryNeededKill = true;
        canary.kill();
        if (!await waitForClose()) throw new Error("Synthetic canary cleanup could not be confirmed.");
      }
    }
    if (realpathSync(workspace) !== actualWorkspace || dirname(actualWorkspace) !== parent
      || realpathSync(runtime) !== actualRuntime || dirname(actualRuntime) !== parent) throw new Error("Unexpected fixture directory.");
    for (const path of [baseline, output, fixture]) if (existsSync(path)) unlinkSync(path);
    rmdirSync(actualWorkspace); rmdirSync(actualRuntime);
    if (canaryNeededKill) throw new Error("The synthetic canary did not exit when its parent pipe closed.");
  }
}
