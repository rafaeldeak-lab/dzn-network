import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { createWindowsWatchdogLauncher } from "./autodev/windows-watchdog-launcher";
import { runBoundRunnerSession } from "./autodev/host-runner-session";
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

  async function exercise(script: string, options: { expected: "success" | "worker" | "cancelled" | "usage" | "cleanup"; runtime?: number; cancel?: boolean; requireDescendant?: boolean; killSupervisor?: boolean; blockHost?: boolean }) {
    const workspace = mkdtempSync(join(parent, "dzn-watchdog-fixture-"));
    const initial = realpathSync(workspace);
    const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
      watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
      worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", script] });
    const fixture = controller(), cancellation = new AbortController();
    let killPoll: ReturnType<typeof setInterval> | undefined;
    let didBlock = false;
    const launch = options.killSupervisor || options.blockHost ? { start(deadlineMs: number) {
      const started = launcher.start(deadlineMs);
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
      const result = await runBoundRunnerSession({ controller: fixture.host, taskId: "fixture-task", launcher: launch,
        authorizeUsage: async () => options.expected !== "usage", stopSignal: cancellation.signal, maxRuntimeMs: options.runtime ?? 10_000 });
      if (options.expected === "success") { assert.equal(result.ok, true); assert.equal(fixture.validations(), 1); }
      else {
        assert.equal(result.ok, false); assert.equal(fixture.validations(), 0);
        if (options.expected === "cancelled") assert.equal(result.code, "session_cancelled");
        else assert.equal(result.stage, options.expected);
      }
      await delay(3_500);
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
      for (const name of ["descendant-survived.txt", "descendant.pid"]) if (existsSync(join(actual, name))) unlinkSync(join(actual, name));
      rmdirSync(actual);
    }
  }

  const descendant = `const fs=require('node:fs');fs.writeFileSync('descendant.pid',String(process.pid));setTimeout(()=>fs.writeFileSync('descendant-survived.txt','synthetic'),3000);`;
  const parentScript = `const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});c.unref();setTimeout(()=>process.exit(0),500);`;
  const runningParentScript = `const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});c.unref();setTimeout(()=>process.exit(0),10000);`;
  void (async () => {
    await exercise("process.exit(0)", { expected: "success" });
    await exercise("process.exit(7)", { expected: "worker" });
    await exercise("setTimeout(()=>process.exit(0),10000)", { expected: "cancelled", cancel: true });
    await exercise("setTimeout(()=>process.exit(0),10000)", { expected: "worker", runtime: 1_500 });
    await exercise("require('node:fs').writeFileSync('descendant-survived.txt','unsafe')", { expected: "usage" });
    await exercise(parentScript, { expected: "success", requireDescendant: true });
    await exercise(runningParentScript, { expected: "cleanup", requireDescendant: true, killSupervisor: true });
    await exercise(runningParentScript, { expected: "worker", requireDescendant: true, blockHost: true, runtime: 2_000 });
    const previousSecret = process.env.DZN_TEST_FAKE_SECRET;
    process.env.DZN_TEST_FAKE_SECRET = "synthetic";
    try {
      await exercise("if(process.env.DZN_TEST_FAKE_SECRET)require('node:fs').writeFileSync('descendant-survived.txt','unsafe')", { expected: "success" });
    } finally {
      if (previousSecret === undefined) delete process.env.DZN_TEST_FAKE_SECRET; else process.env.DZN_TEST_FAKE_SECRET = previousSecret;
    }
    const canaryRoot = mkdtempSync(join(parent, "dzn-watchdog-canary-"));
    try {
      const canary = join(canaryRoot, "canary.txt"); writeFileSync(canary, "synthetic");
      const readScript = `try{require('node:fs').readFileSync(${JSON.stringify(canary)});require('node:fs').writeFileSync('descendant-survived.txt','unsafe')}catch{}`;
      await exercise(readScript, { expected: "success" });
    } finally {
      const actual = realpathSync(canaryRoot); if (dirname(actual) !== parent || actual !== canaryRoot) throw new Error("Unexpected canary directory.");
      unlinkSync(join(actual, "canary.txt")); rmdirSync(actual);
    }
    const server = createServer((socket) => socket.end("synthetic"));
    try {
      await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Synthetic listener unavailable.");
      const networkScript = `const net=require('node:net'),fs=require('node:fs');const s=net.connect({host:'127.0.0.1',port:${address.port}});s.setTimeout(1000);s.on('connect',()=>{fs.writeFileSync('descendant-survived.txt','unsafe');s.destroy();});s.on('error',()=>{});s.on('timeout',()=>s.destroy());`;
      await exercise(networkScript, { expected: "success" });
    } finally { server.close(); }
    const outside = mkdtempSync(join(parent, "dzn-watchdog-pin-"));
    try {
      assert.throws(() => createWindowsWatchdogLauncher({ workspaceParent: process.env.USERPROFILE!, workspace: outside,
        watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", "process.exit(0)"] }), /worktrees directory/);
      const bad = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace: outside,
        watchdog: { path: watchdog!, sha256: "0".repeat(64) }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", "process.exit(0)"] });
      assert.throws(() => bad.start(Date.now() + 5_000), /not authorized/);
      mkdirSync(join(outside, ".codex")); writeFileSync(join(outside, ".codex", "config.toml"), "# synthetic\n");
      const blocked = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace: outside,
        watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", "process.exit(0)"] });
      assert.throws(() => blocked.start(Date.now() + 5_000), /not authorized/);
    } finally {
      const actual = realpathSync(outside); if (dirname(actual) !== parent || actual !== outside) throw new Error("Unexpected fixture directory.");
      const config = join(actual, ".codex", "config.toml"); if (existsSync(config)) unlinkSync(config);
      if (existsSync(join(actual, ".codex"))) rmdirSync(join(actual, ".codex")); rmdirSync(actual);
    }
    console.log("Windows watchdog launcher: native fixture integration passed");
  })().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
}
