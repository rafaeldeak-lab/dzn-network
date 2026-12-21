import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { openAuthorityRecordStore } from "./autodev/authority-record-store";
import { runBoundRunnerSession, runWindowsWatchdogSession } from "./autodev/host-runner-session";
import { createAuthorityController, type StandingAuthority } from "./autodev/standing-authority";
import { createWindowsWatchdogLauncher, type WatchdogLaunchRecord } from "./autodev/windows-watchdog-launcher";

if (process.platform !== "win32" || process.env.DZN_RUN_WATCHDOG_INTEGRATION !== "1") {
  console.log("Windows watchdog checkpoint: native integration is opt-in");
} else {
  void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}

async function main() {
  const profile = process.env.USERPROFILE;
  const watchdog = process.env.DZN_TEST_WATCHDOG_EXECUTABLE, watchdogSha = process.env.DZN_TEST_WATCHDOG_SHA256;
  const sandbox = process.env.DZN_TEST_CODEX_EXECUTABLE, sandboxSha = process.env.DZN_TEST_CODEX_SHA256;
  const workerSha = process.env.DZN_TEST_NODE_SHA256;
  if (!profile || !watchdog || !watchdogSha || !sandbox || !sandboxSha || !workerSha
    || ![profile, watchdog, sandbox].every(isAbsolute)) throw new Error("Pinned Windows test paths are required.");
  const parentPath = join(profile, ".codex", "worktrees", "dzn-checkpoint-integration-tests");
  mkdirSync(parentPath, { recursive: true });
  const parent = realpathSync(parentPath);

  async function exercise(mode: "record" | "reject" | "throw" | "stale" | "async" | "retry" | "volatile" | "host") {
    const workspace = mkdtempSync(join(parent, "checkpoint-")), initial = realpathSync(workspace);
    const hostDirectory = mkdtempSync(join(parent, "checkpoint-host-")), initialHost = realpathSync(hostDirectory);
    const storePath = join(hostDirectory, "authority.sqlite"), store = openAuthorityRecordStore(mode === "volatile" ? ":memory:" : storePath), now = new Date().toISOString();
    let storeClosed = false;
    const actions = ["implement-in-branch", "validate", "retry-branch-failure"] as const;
    const authority: StandingAuthority = { id: "fixture-authority", approvedGoal: "Test launch checkpoint", state: "active",
      repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git", targetBranch: "main", allowedSystems: ["ui"],
      excludedSystems: [], allowedActions: [...actions], policyVersion: "fixture", maxConcurrentTasks: 1,
      maxAttemptsPerTask: 2, maxRuntimeMinutes: 1, maxChangedFiles: 1, subscriptionOnly: true, maxExtraMonthlySpendUsd: 0,
      approvedTasks: [{ taskId: "fixture-task", title: "Fixture", system: "ui", allowedActions: [...actions] }],
      acceptanceCriteria: [{ id: "test", description: "Checks pass" }], approvedAt: now };
    let callbackCalls = 0;
    try {
      store.initialiseAuthority(authority);
      store.initialiseTask({ id: "fixture-task", authorityId: authority.id, title: "Fixture", system: "ui", requestedActions: [...actions],
        state: "authorised", attempts: 0, createdAt: now, updatedAt: now, implementerId: "" });
      const script = mode === "retry"
        ? "const f=require('node:fs');const n=f.existsSync('attempts.txt')?Number(f.readFileSync('attempts.txt','utf8'))+1:1;f.writeFileSync('attempts.txt',String(n));process.exit(1);"
        : `const f=require('node:fs');let access;try{f.readFileSync(${JSON.stringify(storePath)});access='allowed'}catch(e){access='denied:'+e.code}f.writeFileSync('worker-observed.txt',(f.existsSync('checkpoint.txt')?'recorded':'missing')+','+access);`;
      const beforePermit = mode === "host" ? store.createWatchdogCheckpoint(authority.id) : (record: WatchdogLaunchRecord) => {
          callbackCalls++;
          assert.equal(Object.isFrozen(record), true);
          assert.equal(record.taskId, "fixture-task");
          assert.match(record.runnerId, /^host-[0-9a-f-]{36}$/);
          if (mode === "throw") throw new Error("synthetic checkpoint failure");
          if (mode === "reject") return false;
          if (mode === "async") return Promise.resolve(true) as unknown as boolean;
          if (mode === "stale") { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_100); return true; }
          const saved = store.recordWatchdogLaunch(authority.id, record);
          if (saved) writeFileSync(join(workspace, "checkpoint.txt"), "recorded");
          return saved;
        };
      const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
        watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", script], beforePermit });
      assert.throws(() => launcher.start(Date.now() + 5_000, performance.now()), /host-bound launch identity/);
      assert.equal(callbackCalls, 0, "An unbound launch must be denied before the host callback or process starts.");
      const controller = createAuthorityController(authority.id, store.records);
      if (mode === "record") {
        const denied = await runWindowsWatchdogSession({ controller, taskId: "fixture-task", launcher,
          authorizeUsage: async () => true, stopSignal: new AbortController().signal, maxRuntimeMs: 8_000 });
        assert.equal(denied.code, "checkpoint_required", "An arbitrary callback is not a store checkpoint.");
        assert.equal(store.records.getTaskRecord(authority.id, "fixture-task")?.task.lease, undefined);
        assert.equal(callbackCalls, 0);
      }
      if (mode === "host") {
        let reads = 0;
        const guarded = { controller, taskId: "fixture-task", get launcher() { reads++; return reads === 1 ? launcher : { ...launcher }; },
          authorizeUsage: async () => false, stopSignal: new AbortController().signal, maxRuntimeMs: 8_000 };
        assert.equal((await runWindowsWatchdogSession(guarded)).code, "usage_not_authorized");
        assert.equal(reads, 1, "The checked launcher cannot be replaced through an accessor.");
        assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task").length, 0);
      }
      const run = mode === "host" ? runWindowsWatchdogSession : runBoundRunnerSession;
      const result = await run({ controller, taskId: "fixture-task",
        launcher, authorizeUsage: async () => true, stopSignal: new AbortController().signal, maxRuntimeMs: 8_000, maxRetries: mode === "retry" ? 1 : 0 });
      assert.equal(callbackCalls, mode === "host" ? 0 : mode === "retry" ? 2 : 1);
      if (mode === "record" || mode === "host") {
        assert.equal(result.code, "validation_denied", "A checkpoint does not provide validation authority.");
        const expected = mode === "host" ? /^missing,denied:(?:EACCES|EPERM)$/ : /^recorded,denied:(?:EACCES|EPERM)$/;
        assert.match(readFileSync(join(workspace, "worker-observed.txt"), "utf8"), expected,
          "The worker cannot read the host authority store.");
        const launches = store.listWatchdogLaunches(authority.id, "fixture-task");
        assert.equal(launches.length, 1);
        assert.match(String(launches[0].runner_id), /^host-[0-9a-f-]{36}$/);
        assert.ok(Number(launches[0].watchdog_pid) > 0);
        store.close(); storeClosed = true;
        const reopened = openAuthorityRecordStore(storePath);
        try { assert.equal(reopened.listWatchdogLaunches(authority.id, "fixture-task").length, 1, "The launch checkpoint must survive reopening the host store."); }
        finally { reopened.close(); }
      } else if (mode === "retry") {
        assert.equal(result.ok, false);
        assert.equal(readFileSync(join(workspace, "attempts.txt"), "utf8"), "1", "A second worker must not run without durable cleanup proof.");
        assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task").length, 1);
      } else {
        assert.equal(result.ok, false);
        await delay(2_000);
        assert.equal(existsSync(join(workspace, "worker-observed.txt")), false, "A rejected or stale checkpoint must not start the worker.");
      }
    } finally {
      if (!storeClosed) store.close();
      if (realpathSync(workspace) !== initial || dirname(initial) !== parent) throw new Error("Unexpected checkpoint workspace.");
      if (realpathSync(hostDirectory) !== initialHost || dirname(initialHost) !== parent) throw new Error("Unexpected checkpoint host directory.");
      for (const file of ["checkpoint.txt", "worker-observed.txt", "attempts.txt"]) if (existsSync(join(initial, file))) unlinkSync(join(initial, file));
      rmdirSync(initial);
      for (const file of ["authority.sqlite", "authority.sqlite-journal", "authority.sqlite-wal", "authority.sqlite-shm"]) {
        if (existsSync(join(initialHost, file))) unlinkSync(join(initialHost, file));
      }
      rmdirSync(initialHost);
    }
  }

  async function verifyCrashKeepsCheckpoint() {
    const workspace = mkdtempSync(join(parent, "crash-worker-")), actualWorkspace = realpathSync(workspace);
    const hostDirectory = mkdtempSync(join(parent, "crash-host-")), actualHost = realpathSync(hostDirectory);
    const storePath = join(hostDirectory, "authority.sqlite");
    const repoPath = process.cwd();
    const imports = ["authority-record-store", "standing-authority", "windows-watchdog-launcher", "host-runner-session"]
      .map((name) => pathToFileURL(join(repoPath, "scripts", "autodev", `${name}.ts`)).href);
    const descendant = "const f=require('node:fs');f.writeFileSync('descendant.pid',String(process.pid));setTimeout(()=>f.writeFileSync('unsafe-survival.txt','unsafe'),5000);";
    const worker = `require('node:fs').writeFileSync('worker.pid',String(process.pid));const c=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});c.unref();setTimeout(()=>process.exit(0),12000);`;
    const helper = `import {openAuthorityRecordStore} from ${JSON.stringify(imports[0])};
      import {createAuthorityController} from ${JSON.stringify(imports[1])};
      import {createWindowsWatchdogLauncher} from ${JSON.stringify(imports[2])};
      import {runWindowsWatchdogSession} from ${JSON.stringify(imports[3])};
      const at=new Date().toISOString(),actions=['implement-in-branch','validate'];
      const authority={id:'crash-authority',approvedGoal:'Fixture',state:'active',repositoryRemote:'https://github.com/rafaeldeak-lab/dzn-network.git',targetBranch:'main',allowedSystems:['ui'],excludedSystems:[],allowedActions:actions,policyVersion:'fixture',maxConcurrentTasks:1,maxAttemptsPerTask:2,maxRuntimeMinutes:1,maxChangedFiles:1,subscriptionOnly:true,maxExtraMonthlySpendUsd:0,approvedTasks:[{taskId:'crash-task',title:'Fixture',system:'ui',allowedActions:actions},{taskId:'next-task',title:'Next fixture',system:'ui',allowedActions:actions}],acceptanceCriteria:[{id:'test',description:'Checks pass'}],approvedAt:at};
      const store=openAuthorityRecordStore(${JSON.stringify(storePath)});store.initialiseAuthority(authority);
      store.initialiseTask({id:'crash-task',authorityId:authority.id,title:'Fixture',system:'ui',requestedActions:actions,state:'authorised',attempts:0,createdAt:at,updatedAt:at,implementerId:''});
      store.initialiseTask({id:'next-task',authorityId:authority.id,title:'Next fixture',system:'ui',requestedActions:actions,state:'authorised',attempts:0,createdAt:at,updatedAt:at,implementerId:''});
      const launcher=createWindowsWatchdogLauncher({workspaceParent:${JSON.stringify(parent)},workspace:${JSON.stringify(workspace)},watchdog:{path:${JSON.stringify(watchdog)},sha256:${JSON.stringify(watchdogSha)}},sandbox:{path:${JSON.stringify(sandbox)},sha256:${JSON.stringify(sandboxSha)}},worker:{path:${JSON.stringify(process.execPath)},sha256:${JSON.stringify(workerSha)}},workerArgs:['-e',${JSON.stringify(worker)}],beforePermit:store.createWatchdogCheckpoint(authority.id)});
      await runWindowsWatchdogSession({controller:createAuthorityController(authority.id,store.records),taskId:'crash-task',launcher,authorizeUsage:async()=>true,stopSignal:new AbortController().signal,maxRuntimeMs:15000});`;
    const host = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", helper],
      { cwd: repoPath, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    const closed = new Promise<void>((resolve) => { host.once("close", () => resolve()); host.once("error", () => resolve()); });
    let stderr = "", stopped = false;
    host.stderr.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(0, 300); });
    async function waitForHost() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { return await Promise.race([closed.then(() => true), new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 5_000); })]); }
      finally { if (timer) clearTimeout(timer); }
    }
    try {
      const descendantPath = join(workspace, "descendant.pid"), waitUntil = performance.now() + 12_000;
      while (!existsSync(descendantPath) && performance.now() < waitUntil && host.exitCode === null) await delay(25);
      if (!existsSync(descendantPath)) throw new Error(`The crash fixture did not start: ${stderr}`);
      const workerPid = Number(readFileSync(join(workspace, "worker.pid"), "utf8"));
      const descendantPid = Number(readFileSync(descendantPath, "utf8"));
      host.kill();
      if (!await waitForHost()) throw new Error("The synthetic crash host did not stop.");
      const reopened = openAuthorityRecordStore(storePath);
      let watchdogPid: number;
      try {
        const launches = reopened.listWatchdogLaunches("crash-authority", "crash-task");
        assert.equal(launches.length, 1, "The pre-permit checkpoint must survive an abrupt host crash.");
        watchdogPid = Number(launches[0].watchdog_pid);
        const blocked = createAuthorityController("crash-authority", reopened.records).acquireTaskLease("crash-task", `host-${randomUUID()}`);
        assert.equal(blocked.ok, false, "A launch checkpoint alone must not reassign a crashed task.");
        const prior = reopened.records.getTaskRecord("crash-authority", "crash-task")!.task;
        const expiredAt = new Date(Date.now() - 1_000).toISOString();
        const expired = { ...prior, lease: { ...prior.lease!, expiresAt: expiredAt, runtimeDeadline: expiredAt } };
        const { DatabaseSync } = createRequire(`${process.cwd()}/package.json`)("node:sqlite") as {
          DatabaseSync: new (path: string) => { prepare(sql: string): { run(...params: string[]): unknown }; close(): void };
        };
        const expiryFixture = new DatabaseSync(storePath);
        try { expiryFixture.prepare("UPDATE tasks SET value = ? WHERE authority_id = ? AND id = ?")
          .run(JSON.stringify(expired), "crash-authority", "crash-task"); }
        finally { expiryFixture.close(); }
        const next = createAuthorityController("crash-authority", reopened.records).acquireTaskLease("next-task", `host-${randomUUID()}`);
        assert.equal(next.code, "resource_limit_exceeded", "An expired lease cannot hide an unconfirmed watchdog after a host crash.");
      } finally { reopened.close(); }
      const pids = [watchdogPid!, workerPid, descendantPid];
      if (new Set(pids).size !== 3 || pids.some((pid) => !Number.isSafeInteger(pid) || pid < 1 || pid === process.pid)) {
        throw new Error("The crash fixture returned invalid process identities.");
      }
      const exists = (pid: number) => {
        try { process.kill(pid, 0); return true; }
        catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return false; throw error; }
      };
      const deadline = performance.now() + 8_000;
      while (performance.now() < deadline && pids.some(exists)) await delay(25);
      stopped = pids.every((pid) => !exists(pid));
      assert.equal(stopped, true, "The old watchdog and worker tree must stop after the host crash.");
      await delay(5_200);
      assert.equal(existsSync(join(workspace, "unsafe-survival.txt")), false);
    } finally {
      host.kill();
      if (!await waitForHost()) throw new Error("The synthetic crash host could not be stopped.");
      if (realpathSync(workspace) !== actualWorkspace || dirname(actualWorkspace) !== parent
        || realpathSync(hostDirectory) !== actualHost || dirname(actualHost) !== parent) throw new Error("Unexpected crash fixture directory.");
      if (!stopped && existsSync(storePath)) throw new Error("The crash fixture was preserved because cleanup was not confirmed.");
      for (const name of ["worker.pid", "descendant.pid", "unsafe-survival.txt"]) if (existsSync(join(actualWorkspace, name))) unlinkSync(join(actualWorkspace, name));
      rmdirSync(actualWorkspace);
      for (const name of ["authority.sqlite", "authority.sqlite-journal", "authority.sqlite-wal", "authority.sqlite-shm"]) if (existsSync(join(actualHost, name))) unlinkSync(join(actualHost, name));
      rmdirSync(actualHost);
    }
  }
  await exercise("record");
  await exercise("reject");
  await exercise("throw");
  await exercise("stale");
  await exercise("async");
  await exercise("retry");
  await exercise("volatile");
  await exercise("host");
  await verifyCrashKeepsCheckpoint();
  console.log("Windows watchdog checkpoint: native integration passed");
}
