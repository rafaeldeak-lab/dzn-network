import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { createWindowsWatchdogLauncher } from "./autodev/windows-watchdog-launcher";
import { runBoundRunnerSession, runWindowsWatchdogSession } from "./autodev/host-runner-session";
import type { AuthorityController, AuthorityTask, VerifiedGitRange } from "./autodev/standing-authority";

if (process.platform !== "win32" || process.env.DZN_RUN_WATCHDOG_INTEGRATION !== "1") {
  console.log("Windows watchdog launcher: native integration is opt-in");
} else {
  const watchdog = process.env.DZN_TEST_WATCHDOG_EXECUTABLE, watchdogSha = process.env.DZN_TEST_WATCHDOG_SHA256;
  const sandbox = process.env.DZN_TEST_CODEX_EXECUTABLE, sandboxSha = process.env.DZN_TEST_CODEX_SHA256;
  const workerSha = process.env.DZN_TEST_NODE_SHA256;
  if (!process.env.USERPROFILE || !watchdog || !watchdogSha || !sandbox || !sandboxSha || !workerSha
    || !isAbsolute(watchdog) || !isAbsolute(sandbox)) throw new Error("Host-pinned test executables are required.");
  const parentPath = join(process.env.USERPROFILE, ".codex", "worktrees", "dzn-watchdog-integration-tests");
  mkdirSync(parentPath, { recursive: true });
  const parent = realpathSync(parentPath);
  const candidate: VerifiedGitRange = { baseSha: "a".repeat(40), headSha: "b".repeat(40),
    repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git", changedFiles: ["components/home/a.mjs"], diffSha256: "c".repeat(64) };

  function controller() {
    let task: AuthorityTask = { id: "fixture-task", authorityId: "fixture", title: "Fixture", system: "ui",
      requestedActions: ["implement-in-branch", "validate"], state: "authorised", attempts: 0,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), implementerId: "", candidate };
    let validations = 0;
    const host: Pick<AuthorityController, "acquireTaskLease" | "transitionTask" | "runCandidateValidation"> = {
      acquireTaskLease(_id, runnerId) {
        const at = new Date().toISOString(), expiresAt = new Date(Date.now() + 30_000).toISOString();
        task = { ...task, implementerId: runnerId, lease: { runnerId, acquiredAt: at, expiresAt, runtimeDeadline: expiresAt } };
        return { ok: true, code: "allowed", message: "fixture", task };
      },
      transitionTask(_id, state) { task = { ...task, state }; return { ok: true, code: "allowed", message: "fixture", task }; },
      runCandidateValidation() {
        validations++; task = { ...task, state: "validating" };
        return { ok: true, code: "allowed", message: "fixture", task, candidate, result: { ok: true, detail: "fixture" } };
      },
    };
    return { host, validations: () => validations };
  }

  let checkedFactoryIdentity = false;
  async function exercise(script: string, options: { expected: "success" | "worker" | "cancelled" | "usage" | "cleanup"; runtime?: number; cancel?: boolean; requireDescendant?: boolean; killSupervisor?: boolean; blockHost?: boolean; denyAfterLaunch?: boolean; expectedOutcome?: RegExp }) {
    const workspace = mkdtempSync(join(parent, "dzn-watchdog-fixture-"));
    const initial = realpathSync(workspace);
    const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
      watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
      worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", script] });
    const fixture = controller(), cancellation = new AbortController();
    let usageChecks = 0;
    let killPoll: ReturnType<typeof setInterval> | undefined;
    let didBlock = false;
    const launch = options.killSupervisor || options.blockHost ? { start(deadlineMs: number, usageCheckedAt: number) {
      const started = launcher.start(deadlineMs, usageCheckedAt);
      killPoll = setInterval(() => {
        if (existsSync(join(workspace, "descendant.pid"))) {
          if (killPoll) clearInterval(killPoll);
          if (options.killSupervisor) started.child.kill();
          if (options.blockHost) { didBlock = true; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4_000); }
        }
      }, 25);
      return started;
    } } : launcher;
    const timer = options.cancel ? setTimeout(() => cancellation.abort(), 1_000) : undefined;
    try {
      if (!checkedFactoryIdentity) {
        const copied = { ...launcher };
        const denied = await runWindowsWatchdogSession({ controller: fixture.host, taskId: "fixture-task", launcher: copied,
          authorizeUsage: async () => true, stopSignal: cancellation.signal, maxRuntimeMs: 3_000 });
        assert.equal(denied.code, "untrusted_launcher", "A copy of a host launcher cannot inherit its factory identity.");
        assert.equal(fixture.validations(), 0);
        let launcherReads = 0;
        const mutableOptions = { controller: fixture.host, taskId: "fixture-task",
          get launcher() { return ++launcherReads === 1 ? launcher : copied; },
          authorizeUsage: async () => false, stopSignal: cancellation.signal, maxRuntimeMs: 3_000 };
        const stale = await runWindowsWatchdogSession(mutableOptions);
        assert.equal(stale.code, "usage_not_authorized");
        assert.equal(launcherReads, 1, "The checked launcher must not be read again from mutable options.");
        checkedFactoryIdentity = true;
      }
      const session = options.killSupervisor || options.blockHost ? runBoundRunnerSession : runWindowsWatchdogSession;
      const result = await session({ controller: fixture.host, taskId: "fixture-task", launcher: launch,
        authorizeUsage: async () => options.denyAfterLaunch ? ++usageChecks === 1 : options.expected !== "usage",
        stopSignal: cancellation.signal, maxRuntimeMs: options.runtime ?? 10_000 });
      if (options.expected === "success") { assert.equal(result.ok, true); assert.equal(fixture.validations(), 1); }
      else {
        assert.equal(result.ok, false); assert.equal(fixture.validations(), 0);
        if (options.expected === "cancelled") assert.equal(result.code, "session_cancelled");
        else assert.equal(result.stage, options.expected);
      }
      await delay(3_500);
      if (options.expectedOutcome) {
        const observed = readFileSync(join(workspace, "probe-outcome.txt"), "utf8");
        assert.match(observed, options.expectedOutcome, "The worker must record the expected isolation outcome.");
      }
      if (options.blockHost) assert.equal(didBlock, true, "The synthetic host event loop must actually block.");
      assert.equal(existsSync(join(workspace, "descendant-survived.txt")), false, "No synthetic descendant may survive cleanup.");
      if (options.requireDescendant) assert.equal(existsSync(join(workspace, "descendant.pid")), true, "The synthetic descendant must actually start.");
      if (existsSync(join(workspace, "descendant.pid"))) {
        const pid = Number(readFileSync(join(workspace, "descendant.pid"), "utf8"));
        assert.ok(Number.isSafeInteger(pid) && pid > 0);
        assert.throws(() => process.kill(pid, 0), (error: NodeJS.ErrnoException) => error.code === "ESRCH");
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (killPoll) clearInterval(killPoll);
      const actual = realpathSync(workspace);
      if (actual !== initial || dirname(actual) !== parent) throw new Error("Unexpected fixture directory.");
      for (const name of ["descendant-survived.txt", "descendant.pid", "probe-outcome.txt"]) if (existsSync(join(actual, name))) unlinkSync(join(actual, name));
      rmdirSync(actual);
    }
  }

  const descendant = `const fs=require('node:fs');fs.writeFileSync('descendant.pid',String(process.pid));setTimeout(()=>fs.writeFileSync('descendant-survived.txt','synthetic'),3000);`;
  const parentScript = `const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});c.unref();setTimeout(()=>process.exit(0),500);`;
  const runningParentScript = `const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});c.unref();setTimeout(()=>process.exit(0),10000);`;
  async function rejectInitialPermit(mode: "missing" | "invalid" | "expired") {
    const workspace = mkdtempSync(join(parent, "dzn-watchdog-initial-permit-"));
    const initial = realpathSync(workspace), marker = join(workspace, "unsafe-start.txt");
    const expiry = Date.now() + (mode === "expired" ? -1 : 700);
    const child = spawn(watchdog!, [String(Date.now() + 8_000), String(expiry), workspace, process.execPath,
      "-e", "require('node:fs').writeFileSync('unsafe-start.txt','unsafe')"],
    { cwd: workspace, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    child.stdin?.on("error", () => {});
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject); child.once("close", resolve);
    });
    const timeout = setTimeout(() => child.kill(), 4_000);
    try {
      if (mode !== "missing") child.stdin?.write(mode === "invalid" ? "invalid\n" : `${expiry}\n`, "ascii");
      assert.equal(await closed, 10, `The ${mode} initial permit must be rejected.`);
      assert.equal(existsSync(marker), false, `The worker must not start with a ${mode} initial permit.`);
    } finally {
      clearTimeout(timeout); child.stdin?.destroy();
      const actual = realpathSync(workspace); if (actual !== initial || dirname(actual) !== parent) throw new Error("Unexpected fixture directory.");
      if (existsSync(marker)) unlinkSync(marker); rmdirSync(actual);
    }
  }
  async function rejectStaleRenewal() {
    const workspace = mkdtempSync(join(parent, "dzn-watchdog-stale-renewal-"));
    const initial = realpathSync(workspace), started = join(workspace, "started.txt"), marker = join(workspace, "unsafe-survival.txt");
    const expiry = Date.now() + 2_000;
    const child = spawn(watchdog!, [String(Date.now() + 8_000), String(expiry), workspace, process.execPath,
      "-e", "const f=require('node:fs');f.writeFileSync('started.txt','started');setTimeout(()=>f.writeFileSync('unsafe-survival.txt','unsafe'),2000)"],
    { cwd: workspace, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    child.stdin?.on("error", () => {});
    const closed = new Promise<number | null>((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
    const timeout = setTimeout(() => child.kill(), 4_000);
    try {
      child.stdin?.write(`${expiry}\n`, "ascii");
      const startDeadline = Date.now() + 1_500;
      while (!existsSync(started) && Date.now() < startDeadline) await delay(20);
      assert.equal(existsSync(started), true, "The worker must have started under the first permit.");
      child.stdin?.write(`${Date.now() - 1}\n`, "ascii");
      assert.equal(await closed, 2, "An expired renewal must disconnect the supervisor.");
      await delay(2_100);
      assert.equal(existsSync(marker), false, "A stale renewal must not keep the worker alive.");
    } finally {
      clearTimeout(timeout); child.stdin?.destroy();
      const actual = realpathSync(workspace); if (actual !== initial || dirname(actual) !== parent) throw new Error("Unexpected fixture directory.");
      for (const name of ["started.txt", "unsafe-survival.txt"]) if (existsSync(join(actual, name))) unlinkSync(join(actual, name));
      rmdirSync(actual);
    }
  }
  void (async () => {
    await rejectInitialPermit("missing"); await rejectInitialPermit("invalid"); await rejectInitialPermit("expired");
    await rejectStaleRenewal();
    await exercise("process.exit(0)", { expected: "success" });
    await exercise("setTimeout(()=>process.exit(0),4000)", { expected: "success" });
    await exercise("process.exit(7)", { expected: "worker" });
    await exercise("setTimeout(()=>process.exit(0),10000)", { expected: "cancelled", cancel: true });
    await exercise("setTimeout(()=>process.exit(0),10000)", { expected: "worker", runtime: 1_500 });
    await exercise("require('node:fs').writeFileSync('descendant-survived.txt','unsafe')", { expected: "usage" });
    await exercise(parentScript, { expected: "success", requireDescendant: true });
    await exercise(runningParentScript, { expected: "usage", requireDescendant: true, denyAfterLaunch: true });
    await exercise(runningParentScript, { expected: "cleanup", requireDescendant: true, killSupervisor: true });
    // The hard runtime is longer than the blocked host: expiry must come from
    // the watchdog's independent usage-permit deadline, not the task deadline.
    await exercise(runningParentScript, { expected: "worker", requireDescendant: true, blockHost: true, runtime: 10_000 });
    const previousSecret = process.env.DZN_TEST_FAKE_SECRET;
    process.env.DZN_TEST_FAKE_SECRET = "synthetic";
    try {
      await exercise("require('node:fs').writeFileSync('probe-outcome.txt',process.env.DZN_TEST_FAKE_SECRET?'present':'absent')", { expected: "success", expectedOutcome: /^absent$/ });
    } finally {
      if (previousSecret === undefined) delete process.env.DZN_TEST_FAKE_SECRET; else process.env.DZN_TEST_FAKE_SECRET = previousSecret;
    }
    const canaryRoot = mkdtempSync(join(parent, "dzn-watchdog-canary-"));
    try {
      const canary = join(canaryRoot, "canary.txt"); writeFileSync(canary, "synthetic");
      const readScript = `const fs=require('node:fs');try{fs.readFileSync(${JSON.stringify(canary)});fs.writeFileSync('probe-outcome.txt','allowed')}catch(e){fs.writeFileSync('probe-outcome.txt','denied:'+e.code)}`;
      await exercise(readScript, { expected: "success", expectedOutcome: /^denied:(?:EACCES|EPERM)$/ });
      assert.equal(readFileSync(canary, "utf8"), "synthetic", "The host canary must still exist and be readable.");
    } finally {
      const actual = realpathSync(canaryRoot); if (dirname(actual) !== parent || actual !== canaryRoot) throw new Error("Unexpected canary directory.");
      unlinkSync(join(actual, "canary.txt")); rmdirSync(actual);
    }
    let acceptedConnections = 0;
    const server = createServer((socket) => { acceptedConnections++; socket.end("synthetic"); });
    try {
      await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Synthetic listener unavailable.");
      const networkScript = `const net=require('node:net'),fs=require('node:fs');const s=net.connect({host:'127.0.0.1',port:${address.port}});s.setTimeout(1000);s.on('connect',()=>{fs.writeFileSync('probe-outcome.txt','allowed');s.destroy();});s.on('error',e=>fs.writeFileSync('probe-outcome.txt','denied:'+e.code));s.on('timeout',()=>{fs.writeFileSync('probe-outcome.txt','denied:timeout');s.destroy()});`;
      await exercise(networkScript, { expected: "success", expectedOutcome: /^denied:(?:EACCES|EPERM|ECONNREFUSED|ETIMEDOUT|timeout)$/ });
      assert.equal(acceptedConnections, 0, "The live host listener must receive no sandbox connection.");
    } finally { server.close(); }
    const outside = mkdtempSync(join(parent, "dzn-watchdog-pin-"));
    try {
      assert.throws(() => createWindowsWatchdogLauncher({ workspaceParent: process.env.USERPROFILE!, workspace: outside,
        watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", "process.exit(0)"] }), /worktrees directory/);
      const bad = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace: outside,
        watchdog: { path: watchdog!, sha256: "0".repeat(64) }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", "process.exit(0)"] });
      assert.throws(() => bad.start(Date.now() + 5_000, performance.now()), /not authorized/);
      const stalePermit = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace: outside,
        watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", "process.exit(0)"] });
      assert.throws(() => stalePermit.start(Date.now() + 5_000, performance.now() - 1_100), /not authorized/);
      mkdirSync(join(outside, ".codex")); writeFileSync(join(outside, ".codex", "config.toml"), "# synthetic\n");
      const blocked = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace: outside,
        watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", "process.exit(0)"] });
      assert.throws(() => blocked.start(Date.now() + 5_000, performance.now()), /not authorized/);
    } finally {
      const actual = realpathSync(outside); if (dirname(actual) !== parent || actual !== outside) throw new Error("Unexpected fixture directory.");
      const config = join(actual, ".codex", "config.toml"); if (existsSync(config)) unlinkSync(config);
      if (existsSync(join(actual, ".codex"))) rmdirSync(join(actual, ".codex")); rmdirSync(actual);
    }
    console.log("Windows watchdog launcher: native fixture integration passed");
  })().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
}
