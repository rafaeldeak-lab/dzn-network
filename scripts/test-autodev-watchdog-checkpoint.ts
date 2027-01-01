import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { openAuthorityRecordStore } from "./autodev/authority-record-store";
import { runBoundRunnerSession, runWindowsWatchdogSession } from "./autodev/host-runner-session";
import { createAuthorityController, type StandingAuthority } from "./autodev/standing-authority";
import { createWindowsWatchdogLauncher, hasBoundAuthorityStoreCheckpoint, type WatchdogLaunchRecord } from "./autodev/windows-watchdog-launcher";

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

  async function exercise(mode: "record" | "reject" | "throw" | "stale" | "async" | "retry" | "host-retry" | "volatile" | "host" | "host-failure" | "host-stop" | "legacy" | "previous-protocol" | "missing-cleanup" | "wrong-cleanup" | "wrong-exit" | "duplicate-cleanup" | "partial-cleanup" | "fragment-valid") {
    const workspace = mkdtempSync(join(parent, "checkpoint-")), initial = realpathSync(workspace);
    const hostDirectory = mkdtempSync(join(parent, "checkpoint-host-")), initialHost = realpathSync(hostDirectory);
    const storePath = join(hostDirectory, "authority.sqlite"), store = openAuthorityRecordStore(mode === "volatile" ? ":memory:" : storePath), now = new Date().toISOString();
    let storeClosed = false;
    const originalFetch = globalThis.fetch;
    const reports: string[] = [];
    if (mode === "host") globalThis.fetch = async (input, init) => {
      assert.equal(input, "https://dayz-network.com/api/owner/autopilot-status");
      const component = new Headers(init?.headers).get("x-dzn-autopilot-component");
      assert.ok(component === "runner" || component === "watchdog");
      assert.deepEqual(JSON.parse(String(init?.body)), { state: "active" });
      reports.push(component);
      return new Response(null, { status: 200 });
    };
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
      const script = mode === "retry" || mode === "host-retry"
        ? "const f=require('node:fs');const n=f.existsSync('attempts.txt')?Number(f.readFileSync('attempts.txt','utf8'))+1:1;f.writeFileSync('attempts.txt',String(n));process.exit(1);"
        : mode === "host-failure" ? "process.exit(7);"
        : mode === "host-stop" ? "require('node:fs').writeFileSync('worker-observed.txt','started');setTimeout(()=>{},12000);"
        : `const f=require('node:fs');let access;try{f.readFileSync(${JSON.stringify(storePath)});access='allowed'}catch(e){access='denied:'+e.code}f.writeFileSync('worker-observed.txt',(f.existsSync('checkpoint.txt')?'recorded':'missing')+','+access);`;
      const fakeMode = ["missing-cleanup", "wrong-cleanup", "wrong-exit", "duplicate-cleanup", "partial-cleanup", "fragment-valid"].includes(mode);
      const hostBound = ["host", "host-retry", "host-failure", "host-stop", "legacy", "previous-protocol"].includes(mode) || fakeMode;
      const beforePermit = hostBound ? store.createWatchdogCheckpoint(authority.id) : (record: WatchdogLaunchRecord) => {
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
      const legacyWatchdog = process.env.DZN_TEST_LEGACY_WATCHDOG_EXECUTABLE, legacySha = process.env.DZN_TEST_LEGACY_WATCHDOG_SHA256;
      if (mode === "legacy" && (!legacyWatchdog || !legacySha || !isAbsolute(legacyWatchdog))) throw new Error("Pinned legacy test watchdog is required.");
      const previousWatchdog = process.env.DZN_TEST_PREVIOUS_PROTOCOL_WATCHDOG_EXECUTABLE, previousSha = process.env.DZN_TEST_PREVIOUS_PROTOCOL_WATCHDOG_SHA256;
      if (mode === "previous-protocol" && (!previousWatchdog || !previousSha || !isAbsolute(previousWatchdog))) throw new Error("Pinned previous-protocol watchdog is required.");
      const fakeWatchdog = join(hostDirectory, "fake-cleanup-watchdog.exe");
      if (fakeMode) {
        const root = process.env.SystemRoot ?? process.env.SYSTEMROOT;
        if (!root || !isAbsolute(root)) throw new Error("Windows system root is required.");
        const compiled = spawnSync(join(root, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
          ["/nologo", "/target:exe", "/platform:x64", `/out:${fakeWatchdog}`,
            join(process.cwd(), "scripts", "fixtures", "autodev-fake-cleanup-watchdog.cs")],
          { windowsHide: true, timeout: 15_000, stdio: "ignore" });
        if (compiled.status !== 0 || !existsSync(fakeWatchdog)) throw new Error("The synthetic watchdog could not be compiled.");
      }
      const selectedWatchdog = mode === "legacy" ? legacyWatchdog! : mode === "previous-protocol" ? previousWatchdog! : fakeMode ? fakeWatchdog : watchdog!;
      const selectedSha = mode === "legacy" ? legacySha! : mode === "previous-protocol" ? previousSha! : fakeMode
        ? createHash("sha256").update(readFileSync(fakeWatchdog)).digest("hex") : watchdogSha!;
      if (mode === "host") {
        const common = { workspaceParent: parent, workspace, watchdog: { path: selectedWatchdog, sha256: selectedSha },
          sandbox: { path: sandbox!, sha256: sandboxSha! }, worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", script] };
        const legacy = { ...common, beforePermit, statusCredentials: { runner: "r".repeat(48), watchdog: "w".repeat(48) } };
        assert.throws(() => createWindowsWatchdogLauncher(legacy), /cannot report service status/,
          "A per-job supervisor must reject credentials for the persistent services.");
      }
      const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
        watchdog: { path: selectedWatchdog, sha256: selectedSha }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: fakeMode ? [mode] : ["-e", script], beforePermit });
      if (hostBound) {
        assert.equal(hasBoundAuthorityStoreCheckpoint(launcher, store, authority.id), true);
        assert.equal(hasBoundAuthorityStoreCheckpoint(launcher, store, "different-authority"), false);
        assert.equal(hasBoundAuthorityStoreCheckpoint(launcher, {}, authority.id), false);
        assert.equal(hasBoundAuthorityStoreCheckpoint({ ...launcher }, store, authority.id), false);
      }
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
          authorizeUsage: async () => { throw new Error("Caller-supplied usage callbacks must not be consulted."); }, stopSignal: new AbortController().signal, maxRuntimeMs: 8_000 };
        assert.equal((await runWindowsWatchdogSession(guarded)).code, "spending_boundary_unavailable");
        assert.deepEqual(reports, [], "A denied job must not report a connected watchdog.");
        assert.equal(reads, 1, "The checked launcher cannot be replaced through an accessor.");
        assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task").length, 0);
      }
      // Exercise the per-job cleanup primitive directly. The production entry
      // point above remains blocked until its real spending boundary exists.
      const run = runBoundRunnerSession;
      const stop = new AbortController();
      const stopTimer = mode === "host-stop" ? setInterval(() => {
        if (existsSync(join(workspace, "worker-observed.txt"))) stop.abort();
      }, 50) : undefined;
      let result: Awaited<ReturnType<typeof runBoundRunnerSession>>;
      try {
        result = await run({ controller, taskId: "fixture-task",
          launcher, authorizeUsage: async () => true, stopSignal: stop.signal, maxRuntimeMs: 8_000, maxRetries: mode === "retry" || mode === "host-retry" ? 1 : 0 });
      } finally { if (stopTimer) clearInterval(stopTimer); }
      assert.equal(callbackCalls, hostBound ? 0 : mode === "retry" ? 2 : 1);
      if (mode === "record" || mode === "host") {
        if (mode === "host") assert.deepEqual(reports, [],
          "A checkpointed job must not impersonate persistent runner or watchdog services.");
        assert.equal(result.code, "validation_denied", "A checkpoint does not provide validation authority.");
        const expected = mode === "host" ? /^missing,denied:(?:EACCES|EPERM)$/ : /^recorded,denied:(?:EACCES|EPERM)$/;
        assert.match(readFileSync(join(workspace, "worker-observed.txt"), "utf8"), expected,
          "The worker cannot read the host authority store.");
        const launches = store.listWatchdogLaunches(authority.id, "fixture-task");
        assert.equal(launches.length, 1);
        assert.equal(launches[0].job_protocol, mode === "host" ? "named-job-v1" : "legacy",
          "Only a verified named-job handshake can record the new protocol.");
        assert.equal(launches[0].cleanup_protocol, mode === "host" ? "cleanup-v2" : "unknown",
          "Only the versioned host handshake can record cleanup protocol support.");
        if (mode === "host") {
          assert.ok(launches[0].cleanup_confirmed_at, "Only a matching cleanup frame and exit create a receipt.");
          assert.equal(launches[0].cleanup_outcome, 0);
        } else assert.equal(launches[0].cleanup_confirmed_at, null);
        assert.match(String(launches[0].runner_id), /^host-[0-9a-f-]{36}$/);
        assert.ok(Number(launches[0].watchdog_pid) > 0);
        store.close(); storeClosed = true;
        const reopened = openAuthorityRecordStore(storePath);
        try {
          const persisted = reopened.listWatchdogLaunches(authority.id, "fixture-task");
          assert.equal(persisted.length, 1, "The launch checkpoint must survive reopening the host store.");
          assert.equal(persisted[0].job_protocol, mode === "host" ? "named-job-v1" : "legacy");
          assert.equal(persisted[0].cleanup_protocol, mode === "host" ? "cleanup-v2" : "unknown");
          assert.equal(Boolean(persisted[0].cleanup_confirmed_at), mode === "host");
        }
        finally { reopened.close(); }
      } else if (mode === "fragment-valid") {
        // Framing is not executable provenance: this intentionally fake,
        // host-selected watchdog can impersonate both private frames.
        assert.equal(result.code, "validation_denied", "A correctly fragmented frame should be parsed.");
        assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task").length, 1);
      } else if (mode === "previous-protocol") {
        assert.equal(result.code, "cleanup_unconfirmed", "A previous-protocol watchdog must not be treated as a clean run.");
        await delay(2_000);
        assert.equal(existsSync(join(workspace, "worker-observed.txt")), false, "An older watchdog must not start a worker.");
        assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task").length, 0, "An old protocol must not create a checkpoint.");
      } else if (mode === "host-failure" || mode === "host-stop") {
        assert.equal(result.code, mode === "host-failure" ? "worker_failed" : "session_cancelled",
          "A matching cleanup frame must allow the host to classify a stopped worker.");
        assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task").length, 1);
        assert.ok(store.listWatchdogLaunches(authority.id, "fixture-task")[0].cleanup_confirmed_at);
      } else if (mode === "retry" || mode === "host-retry") {
        assert.equal(result.ok, false);
        if (mode === "host-retry") {
          assert.equal(result.code, "worker_failed");
          assert.equal(readFileSync(join(workspace, "attempts.txt"), "utf8"), "2", "A confirmed cleanup permits one bounded retry.");
          const launches = store.listWatchdogLaunches(authority.id, "fixture-task");
          assert.equal(launches.length, 2, "Retry retains both launch records.");
          assert.ok(launches.every((launch) => launch.cleanup_confirmed_at && launch.cleanup_outcome === 1));
          store.close(); storeClosed = true;
          const reopened = openAuthorityRecordStore(storePath);
          try {
            const persisted = reopened.listWatchdogLaunches(authority.id, "fixture-task");
            assert.equal(persisted.length, 2);
            assert.ok(persisted.every((launch) => launch.cleanup_confirmed_at && launch.cleanup_outcome === 1));
          } finally { reopened.close(); }
        } else {
          assert.equal(readFileSync(join(workspace, "attempts.txt"), "utf8"), "1", "A second worker must not run without durable cleanup proof.");
          assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task").length, 1);
        }
      } else {
        assert.equal(result.ok, false);
        await delay(2_000);
        assert.equal(existsSync(join(workspace, "worker-observed.txt")), false, "A rejected or stale checkpoint must not start the worker.");
        if (fakeMode) {
          assert.equal(result.code, "cleanup_unconfirmed", `A successful exit with ${mode} must not be trusted.`);
          assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task").length, 1, "Unconfirmed cleanup must retain its launch record.");
          assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task")[0].cleanup_confirmed_at, null,
            "Malformed, missing, duplicated, or mismatched cleanup cannot create a receipt.");
        }
        if (mode === "legacy") assert.equal(store.listWatchdogLaunches(authority.id, "fixture-task").length, 0,
          "A legacy watchdog cannot be journaled as a named-job launch without its readiness handshake.");
      }
    } finally {
      globalThis.fetch = originalFetch;
      if (!storeClosed) store.close();
      if (realpathSync(workspace) !== initial || dirname(initial) !== parent) throw new Error("Unexpected checkpoint workspace.");
      if (realpathSync(hostDirectory) !== initialHost || dirname(initialHost) !== parent) throw new Error("Unexpected checkpoint host directory.");
      for (const file of ["checkpoint.txt", "worker-observed.txt", "attempts.txt"]) if (existsSync(join(initial, file))) unlinkSync(join(initial, file));
      rmdirSync(initial);
      for (const file of ["fake-cleanup-watchdog.exe", "authority.sqlite", "authority.sqlite-journal", "authority.sqlite-wal", "authority.sqlite-shm"]) {
        if (existsSync(join(initialHost, file))) unlinkSync(join(initialHost, file));
      }
      rmdirSync(initialHost);
    }
  }

  async function verifyCrashKeepsCheckpoint() {
    const workspace = mkdtempSync(join(parent, "crash-worker-")), actualWorkspace = realpathSync(workspace);
    const hostDirectory = mkdtempSync(join(parent, "crash-host-")), actualHost = realpathSync(hostDirectory);
    const storePath = join(hostDirectory, "authority.sqlite");
    const probe = join(hostDirectory, "named-job-probe.exe");
    const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
    if (!systemRoot || !isAbsolute(systemRoot)) throw new Error("Windows system root is required.");
    const compiler = join(systemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
    const fixture = join(process.cwd(), "scripts", "fixtures", "autodev-named-job-probe.cs");
    const compiled = spawnSync(compiler, ["/nologo", "/target:exe", "/platform:x64", `/out:${probe}`, fixture],
      { windowsHide: true, timeout: 15_000, stdio: "ignore" });
    if (compiled.status !== 0 || !existsSync(probe)) throw new Error("Named-job test helper could not be compiled.");
    const repoPath = process.cwd();
    const imports = ["authority-record-store", "standing-authority", "windows-watchdog-launcher", "host-runner-session"]
      .map((name) => pathToFileURL(join(repoPath, "scripts", "autodev", `${name}.ts`)).href);
    const descendant = "const f=require('node:fs');f.writeFileSync('descendant.pid',String(process.pid));setTimeout(()=>f.writeFileSync('unsafe-survival.txt','unsafe'),5000);";
    const worker = `const f=require('node:fs');f.writeFileSync('worker.pid',String(process.pid));f.writeFileSync('worker-env.txt',Object.hasOwn(process.env,'DZN_WATCHDOG_LAUNCH_ID')?'leaked':'absent');const c=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});c.unref();setTimeout(()=>process.exit(0),12000);`;
    const helper = `import {openAuthorityRecordStore} from ${JSON.stringify(imports[0])};
      import {createAuthorityController} from ${JSON.stringify(imports[1])};
      import {createWindowsWatchdogLauncher} from ${JSON.stringify(imports[2])};
      import {runBoundRunnerSession} from ${JSON.stringify(imports[3])};
      const at=new Date().toISOString(),actions=['implement-in-branch','validate'];
      const authority={id:'crash-authority',approvedGoal:'Fixture',state:'active',repositoryRemote:'https://github.com/rafaeldeak-lab/dzn-network.git',targetBranch:'main',allowedSystems:['ui'],excludedSystems:[],allowedActions:actions,policyVersion:'fixture',maxConcurrentTasks:1,maxAttemptsPerTask:2,maxRuntimeMinutes:1,maxChangedFiles:1,subscriptionOnly:true,maxExtraMonthlySpendUsd:0,approvedTasks:[{taskId:'crash-task',title:'Fixture',system:'ui',allowedActions:actions},{taskId:'next-task',title:'Next fixture',system:'ui',allowedActions:actions}],acceptanceCriteria:[{id:'test',description:'Checks pass'}],approvedAt:at};
      const store=openAuthorityRecordStore(${JSON.stringify(storePath)});store.initialiseAuthority(authority);
      store.initialiseTask({id:'crash-task',authorityId:authority.id,title:'Fixture',system:'ui',requestedActions:actions,state:'authorised',attempts:0,createdAt:at,updatedAt:at,implementerId:''});
      store.initialiseTask({id:'next-task',authorityId:authority.id,title:'Next fixture',system:'ui',requestedActions:actions,state:'authorised',attempts:0,createdAt:at,updatedAt:at,implementerId:''});
      const launcher=createWindowsWatchdogLauncher({workspaceParent:${JSON.stringify(parent)},workspace:${JSON.stringify(workspace)},watchdog:{path:${JSON.stringify(watchdog)},sha256:${JSON.stringify(watchdogSha)}},sandbox:{path:${JSON.stringify(sandbox)},sha256:${JSON.stringify(sandboxSha)}},worker:{path:${JSON.stringify(process.execPath)},sha256:${JSON.stringify(workerSha)}},workerArgs:['-e',${JSON.stringify(worker)}],beforePermit:store.createWatchdogCheckpoint(authority.id)});
      await runBoundRunnerSession({controller:createAuthorityController(authority.id,store.records),taskId:'crash-task',launcher,authorizeUsage:async()=>true,stopSignal:new AbortController().signal,maxRuntimeMs:15000});`;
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
      assert.equal(readFileSync(join(workspace, "worker-env.txt"), "utf8"), "absent", "The worker must not inherit the host launch identifier.");
      const beforeCrash = openAuthorityRecordStore(storePath);
      let launchId: string;
      try {
        const launches = beforeCrash.listWatchdogLaunches("crash-authority", "crash-task");
        assert.equal(launches.length, 1);
        launchId = String(launches[0].launch_id);
      } finally { beforeCrash.close(); }
      assert.equal(spawnSync(probe, ["observe", launchId!], { windowsHide: true, timeout: 5_000, stdio: "ignore" }).status, 0,
        "The running watchdog must hold the globally named job bound to its checkpoint.");
      host.kill();
      if (!await waitForHost()) throw new Error("The synthetic crash host did not stop.");
      const reopened = openAuthorityRecordStore(storePath);
      let watchdogPid: number;
      try {
        const launches = reopened.listWatchdogLaunches("crash-authority", "crash-task");
        assert.equal(launches.length, 1, "The pre-permit checkpoint must survive an abrupt host crash.");
        assert.equal(launches[0].cleanup_confirmed_at, null, "A host crash cannot invent a cleanup receipt.");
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
      assert.equal(spawnSync(probe, ["observe", launchId!], { windowsHide: true, timeout: 5_000, stdio: "ignore" }).status, 2,
        "The named job should no longer be visible after the synthetic watchdog and worker tree stop.");
      await delay(5_200);
      assert.equal(existsSync(join(workspace, "unsafe-survival.txt")), false);
    } finally {
      host.kill();
      if (!await waitForHost()) throw new Error("The synthetic crash host could not be stopped.");
      if (realpathSync(workspace) !== actualWorkspace || dirname(actualWorkspace) !== parent
        || realpathSync(hostDirectory) !== actualHost || dirname(actualHost) !== parent) throw new Error("Unexpected crash fixture directory.");
      if (!stopped && existsSync(storePath)) throw new Error("The crash fixture was preserved because cleanup was not confirmed.");
      for (const name of ["worker.pid", "worker-env.txt", "descendant.pid", "unsafe-survival.txt"]) if (existsSync(join(actualWorkspace, name))) unlinkSync(join(actualWorkspace, name));
      rmdirSync(actualWorkspace);
      for (const name of ["named-job-probe.exe", "authority.sqlite", "authority.sqlite-journal", "authority.sqlite-wal", "authority.sqlite-shm"]) if (existsSync(join(actualHost, name))) unlinkSync(join(actualHost, name));
      rmdirSync(actualHost);
    }
  }
  async function verifyNamedJobCollisions() {
    const workspace = mkdtempSync(join(parent, "collision-worker-")), actualWorkspace = realpathSync(workspace);
    const hostDirectory = mkdtempSync(join(parent, "collision-host-")), actualHost = realpathSync(hostDirectory);
    const probe = join(hostDirectory, "named-job-probe.exe"), marker = join(workspace, "collision-worker.txt");
    const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
    if (!systemRoot || !isAbsolute(systemRoot)) throw new Error("Windows system root is required.");
    const compiler = join(systemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
    const fixture = join(process.cwd(), "scripts", "fixtures", "autodev-named-job-probe.cs");
    const compiled = spawnSync(compiler, ["/nologo", "/target:exe", "/platform:x64", `/out:${probe}`, fixture],
      { windowsHide: true, timeout: 15_000, stdio: "ignore" });
    if (compiled.status !== 0 || !existsSync(probe)) throw new Error("Named-job collision helper could not be compiled.");
    let holder: ReturnType<typeof spawn> | undefined;
    let holderClosed: Promise<number | null> | undefined;
    try {
      for (const mode of ["hold-job", "hold-collision"] as const) {
        const id = randomUUID();
        holder = spawn(probe, [mode, id], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
        holderClosed = new Promise<number | null>((resolve) => { holder!.once("close", (code) => resolve(code)); holder!.once("error", () => resolve(null)); });
        await new Promise<void>((resolve, reject) => {
          let output = "";
          const timer = setTimeout(() => reject(new Error("The synthetic collision holder did not start.")), 5_000);
          holder!.once("error", (error) => { clearTimeout(timer); reject(error); });
          holder!.stdout?.on("data", (chunk) => { output += String(chunk); if (/ready\r?\n/.test(output)) { clearTimeout(timer); resolve(); } });
        });
        async function runWatchdog(testId: string = id) {
          const deadline = Date.now() + 10_000, expiry = Date.now() + 2_000;
          const child = spawn(watchdog!, [String(deadline), String(expiry), workspace, process.execPath,
            "-e", "require('node:fs').writeFileSync('collision-worker.txt','ran')"], {
            windowsHide: true, cwd: workspace, stdio: ["pipe", "ignore", "ignore"],
            env: { NODE_ENV: "test", SystemRoot: systemRoot!, WINDIR: systemRoot!, PATH: join(systemRoot!, "System32"), DZN_WATCHDOG_LAUNCH_ID: testId },
          });
          child.stdin?.on("error", () => {});
          const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
            const timer = setTimeout(() => { child.kill(); reject(new Error("The collision watchdog did not exit.")); }, 12_000);
            child.once("error", (error) => { clearTimeout(timer); reject(error); });
            child.once("close", (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
          });
          child.stdin?.write(`${expiry}\n`, "ascii");
          return exit;
        }
        assert.equal((await runWatchdog()).code, 10, `An existing ${mode} object must fail closed.`);
        assert.equal(existsSync(marker), false, "A collision must not start the worker.");
        holder.stdin?.end();
        assert.equal(await holderClosed, 0);
        holder = undefined;
        holderClosed = undefined;
        const allowed = await runWatchdog();
        assert.equal(allowed.code, 0, "The same synthetic worker must run when the name is free.");
        assert.equal(readFileSync(marker, "utf8"), "ran");
        unlinkSync(marker);
        if (mode === "hold-job") {
          for (const invalid of ["not-a-uuid", "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"]) {
            assert.equal((await runWatchdog(invalid)).code, 10, "Invalid launch identifiers must fail closed.");
            assert.equal(existsSync(marker), false);
          }
        }
      }
    } finally {
      if (holder && holderClosed) {
        holder.kill();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const stopped = await Promise.race([holderClosed.then(() => true), new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 5_000); })]);
        if (timer) clearTimeout(timer);
        if (!stopped) throw new Error("The synthetic collision holder did not stop; its fixture was preserved.");
      }
      if (realpathSync(workspace) !== actualWorkspace || dirname(actualWorkspace) !== parent
        || realpathSync(hostDirectory) !== actualHost || dirname(actualHost) !== parent) throw new Error("Unexpected collision fixture directory.");
      if (existsSync(marker)) unlinkSync(marker);
      rmdirSync(actualWorkspace);
      if (existsSync(probe)) unlinkSync(probe);
      rmdirSync(actualHost);
    }
  }
  async function verifySandboxJobAccess() {
    const workspace = mkdtempSync(join(parent, "job-access-worker-")), actualWorkspace = realpathSync(workspace);
    const hostDirectory = mkdtempSync(join(parent, "job-access-host-")), actualHost = realpathSync(hostDirectory);
    const probe = join(hostDirectory, "named-job-probe.exe"), idPath = join(workspace, "job-id.txt"), output = join(workspace, "job-control.txt");
    const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
    if (!systemRoot || !isAbsolute(systemRoot)) throw new Error("Windows system root is required.");
    const compiler = join(systemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
    const fixture = join(process.cwd(), "scripts", "fixtures", "autodev-named-job-probe.cs");
    const compiled = spawnSync(compiler, ["/nologo", "/target:exe", "/platform:x64", `/out:${probe}`, fixture],
      { windowsHide: true, timeout: 15_000, stdio: "ignore" });
    if (compiled.status !== 0 || !existsSync(probe)) throw new Error("Named-job access helper could not be compiled.");
    const probeSha = createHash("sha256").update(readFileSync(probe)).digest("hex");
    let observedId = "", cleaned = false;
    const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
      watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
      worker: { path: probe, sha256: probeSha }, workerArgs: ["attempt-control", "job-id.txt"], readOnlyFiles: [probe],
      beforePermit(record) { observedId = record.launchId; writeFileSync(idPath, observedId); return true; } });
    const launched = launcher.start(Date.now() + 15_000, performance.now(), { taskId: "synthetic-job-access", runnerId: `host-${randomUUID()}` });
    const refresh = setInterval(() => launched.refreshUsage(performance.now()), 500);
    try {
      const until = performance.now() + 8_000;
      while (!existsSync(output) && performance.now() < until && launched.child.exitCode === null) await delay(25);
      if (!existsSync(output)) throw new Error("The isolated job-access probe did not produce a result.");
      const control = spawnSync(probe, ["observe-control", observedId], { windowsHide: true, timeout: 5_000, encoding: "utf8" });
      const hostAccess = control.stdout.trim().split(",");
      assert.equal(hostAccess.length, 10);
      assert.ok(["allowed", "denied:5"].includes(hostAccess[0]), "The zero-access host observation must be understood.");
      assert.ok(hostAccess.slice(1).every((result) => result === "allowed"),
        `The ordinary host must obtain every nonzero tested right: ${control.stdout.trim()}`);
      assert.match(readFileSync(output, "utf8"), /^(?:denied:(?:2|5),){9}denied:(?:2|5)$/,
        "The isolated worker must not obtain any job handle, even when given its identifier.");
    } finally {
      clearInterval(refresh);
      try { await launched.stopTree(); cleaned = true; } catch { /* preserve the fixture if cleanup is uncertain */ }
      if (!cleaned) throw new Error("Job-access process cleanup was not confirmed; the fixture was preserved.");
      if (realpathSync(workspace) !== actualWorkspace || dirname(actualWorkspace) !== parent
        || realpathSync(hostDirectory) !== actualHost || dirname(actualHost) !== parent) throw new Error("Unexpected job-access fixture directory.");
      for (const name of ["job-id.txt", "job-control.txt"]) if (existsSync(join(actualWorkspace, name))) unlinkSync(join(actualWorkspace, name));
      rmdirSync(actualWorkspace);
      if (existsSync(probe)) unlinkSync(probe);
      rmdirSync(actualHost);
    }
  }
  async function verifyWrongHandshakeDenied() {
    const workspace = mkdtempSync(join(parent, "bad-ready-worker-")), actualWorkspace = realpathSync(workspace);
    const hostDirectory = mkdtempSync(join(parent, "bad-ready-host-")), actualHost = realpathSync(hostDirectory);
    const probe = join(hostDirectory, "named-job-probe.exe"), storePath = join(hostDirectory, "authority.sqlite");
    const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
    if (!systemRoot || !isAbsolute(systemRoot)) throw new Error("Windows system root is required.");
    const compiler = join(systemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
    const fixture = join(process.cwd(), "scripts", "fixtures", "autodev-named-job-probe.cs");
    const compiled = spawnSync(compiler, ["/nologo", "/target:exe", "/platform:x64", `/out:${probe}`, fixture],
      { windowsHide: true, timeout: 15_000, stdio: "ignore" });
    if (compiled.status !== 0 || !existsSync(probe)) throw new Error("Bad-handshake test helper could not be compiled.");
    const now = new Date().toISOString(), actions = ["implement-in-branch", "validate"] as const;
    const authority: StandingAuthority = { id: "bad-ready-authority", approvedGoal: "Fixture", state: "active",
      repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git", targetBranch: "main", allowedSystems: ["ui"],
      excludedSystems: [], allowedActions: [...actions], policyVersion: "fixture", maxConcurrentTasks: 1,
      maxAttemptsPerTask: 2, maxRuntimeMinutes: 1, maxChangedFiles: 1, subscriptionOnly: true, maxExtraMonthlySpendUsd: 0,
      approvedTasks: [{ taskId: "bad-ready-task", title: "Fixture", system: "ui", allowedActions: [...actions] }],
      acceptanceCriteria: [{ id: "test", description: "Checks pass" }], approvedAt: now };
    const store = openAuthorityRecordStore(storePath);
    try {
      store.initialiseAuthority(authority);
      store.initialiseTask({ id: "bad-ready-task", authorityId: authority.id, title: "Fixture", system: "ui", requestedActions: [...actions],
        state: "authorised", attempts: 0, createdAt: now, updatedAt: now, implementerId: "" });
      const probeSha = createHash("sha256").update(readFileSync(probe)).digest("hex");
      const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
        watchdog: { path: probe, sha256: probeSha }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", "process.exit(0)"],
        beforePermit: store.createWatchdogCheckpoint(authority.id) });
      const result = await runBoundRunnerSession({ controller: createAuthorityController(authority.id, store.records), taskId: "bad-ready-task",
        launcher, authorizeUsage: async () => true, stopSignal: new AbortController().signal, maxRuntimeMs: 8_000 });
      assert.equal(result.code, "cleanup_unconfirmed", "An invalid readiness frame cannot count as an authorized clean run.");
      assert.equal(store.listWatchdogLaunches(authority.id, "bad-ready-task").length, 0, "An invalid frame must not create a checkpoint.");
      assert.equal(existsSync(join(workspace, "fake-permit.txt")), false, "An invalid frame must not receive a permit.");
    } finally {
      store.close();
      if (realpathSync(workspace) !== actualWorkspace || dirname(actualWorkspace) !== parent
        || realpathSync(hostDirectory) !== actualHost || dirname(actualHost) !== parent) throw new Error("Unexpected handshake fixture directory.");
      if (existsSync(join(actualWorkspace, "fake-permit.txt"))) unlinkSync(join(actualWorkspace, "fake-permit.txt"));
      rmdirSync(actualWorkspace);
      for (const name of ["named-job-probe.exe", "authority.sqlite", "authority.sqlite-journal", "authority.sqlite-wal", "authority.sqlite-shm"]) {
        if (existsSync(join(actualHost, name))) unlinkSync(join(actualHost, name));
      }
      rmdirSync(actualHost);
    }
  }
  async function verifyStaleReadinessDoesNotJournal() {
    const workspace = mkdtempSync(join(parent, "stale-ready-worker-")), actualWorkspace = realpathSync(workspace);
    const hostDirectory = mkdtempSync(join(parent, "stale-ready-host-")), actualHost = realpathSync(hostDirectory);
    const storePath = join(hostDirectory, "authority.sqlite"), now = new Date().toISOString();
    const actions = ["implement-in-branch", "validate"] as const;
    const authority: StandingAuthority = { id: "stale-ready-authority", approvedGoal: "Fixture", state: "active",
      repositoryRemote: "https://github.com/rafaeldeak-lab/dzn-network.git", targetBranch: "main", allowedSystems: ["ui"],
      excludedSystems: [], allowedActions: [...actions], policyVersion: "fixture", maxConcurrentTasks: 1,
      maxAttemptsPerTask: 2, maxRuntimeMinutes: 1, maxChangedFiles: 1, subscriptionOnly: true, maxExtraMonthlySpendUsd: 0,
      approvedTasks: [{ taskId: "stale-ready-task", title: "Fixture", system: "ui", allowedActions: [...actions] }],
      acceptanceCriteria: [{ id: "test", description: "Checks pass" }], approvedAt: now };
    const store = openAuthorityRecordStore(storePath);
    const descriptor = Object.getOwnPropertyDescriptor(performance, "now"), realNow = performance.now.bind(performance);
    try {
      store.initialiseAuthority(authority);
      store.initialiseTask({ id: "stale-ready-task", authorityId: authority.id, title: "Fixture", system: "ui", requestedActions: [...actions],
        state: "authorised", attempts: 0, createdAt: now, updatedAt: now, implementerId: "" });
      const controller = createAuthorityController(authority.id, store.records), runnerId = `host-${randomUUID()}`;
      assert.equal(controller.acquireTaskLease("stale-ready-task", runnerId).ok, true);
      assert.equal(controller.transitionTask("stale-ready-task", "implementing", runnerId).ok, true);
      const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
        watchdog: { path: watchdog!, sha256: watchdogSha! }, sandbox: { path: sandbox!, sha256: sandboxSha! },
        worker: { path: process.execPath, sha256: workerSha! }, workerArgs: ["-e", "require('node:fs').writeFileSync('stale-worker.txt','ran')"],
        beforePermit: store.createWatchdogCheckpoint(authority.id) });
      const launched = launcher.start(Date.now() + 5_000, realNow(), { taskId: "stale-ready-task", runnerId });
      Object.defineProperty(performance, "now", { value: () => realNow() + 2_000, configurable: true });
      try { await delay(1_500); await launched.stopTree().catch(() => undefined); }
      finally {
        if (descriptor) Object.defineProperty(performance, "now", descriptor);
        else Reflect.deleteProperty(performance, "now");
      }
      assert.equal(store.listWatchdogLaunches(authority.id, "stale-ready-task").length, 0,
        "Stale readiness must not create a permanent launch checkpoint.");
      assert.equal(existsSync(join(workspace, "stale-worker.txt")), false, "Stale readiness must not start a worker.");
    } finally {
      if (descriptor) Object.defineProperty(performance, "now", descriptor);
      else Reflect.deleteProperty(performance, "now");
      store.close();
      if (realpathSync(workspace) !== actualWorkspace || dirname(actualWorkspace) !== parent
        || realpathSync(hostDirectory) !== actualHost || dirname(actualHost) !== parent) throw new Error("Unexpected stale-readiness fixture directory.");
      if (existsSync(join(actualWorkspace, "stale-worker.txt"))) unlinkSync(join(actualWorkspace, "stale-worker.txt"));
      rmdirSync(actualWorkspace);
      for (const name of ["authority.sqlite", "authority.sqlite-journal", "authority.sqlite-wal", "authority.sqlite-shm"]) {
        if (existsSync(join(actualHost, name))) unlinkSync(join(actualHost, name));
      }
      rmdirSync(actualHost);
    }
  }
  if (process.env.DZN_TEST_NAMED_JOB_ACCESS_ONLY === "1") {
    await verifySandboxJobAccess();
    console.log("Windows named-job access fixture passed");
    return;
  }
  if (process.env.DZN_TEST_STATUS_ONLY === "1") {
    await exercise("host");
    console.log("Windows checkpointed job cannot impersonate service heartbeats: passed");
    return;
  }
  if (process.env.DZN_TEST_STALE_READY_ONLY === "1") {
    await verifyStaleReadinessDoesNotJournal();
    console.log("Windows stale readiness fixture passed");
    return;
  }
  if (process.env.DZN_TEST_PREVIOUS_PROTOCOL_COMPAT_ONLY === "1") {
    await exercise("previous-protocol");
    console.log("Windows previous-protocol compatibility fixture passed");
    return;
  }
  if (process.env.DZN_TEST_HOST_RETRY_ONLY === "1") {
    await exercise("host-retry");
    console.log("Windows host retry after confirmed cleanup passed");
    return;
  }
  await exercise("record");
  await exercise("reject");
  await exercise("throw");
  await exercise("stale");
  await exercise("async");
  await exercise("retry");
  await exercise("volatile");
  await exercise("host");
  await exercise("host-failure");
  await exercise("host-stop");
  await exercise("host-retry");
  if (process.env.DZN_TEST_PREVIOUS_PROTOCOL_WATCHDOG_EXECUTABLE) await exercise("previous-protocol");
  await exercise("missing-cleanup");
  await exercise("wrong-cleanup");
  await exercise("wrong-exit");
  await exercise("duplicate-cleanup");
  await exercise("partial-cleanup");
  await exercise("fragment-valid");
  if (process.env.DZN_TEST_LEGACY_WATCHDOG_EXECUTABLE) await exercise("legacy");
  await verifyNamedJobCollisions();
  await verifySandboxJobAccess();
  await verifyWrongHandshakeDenied();
  await verifyStaleReadinessDoesNotJournal();
  await verifyCrashKeepsCheckpoint();
  console.log("Windows watchdog checkpoint: native integration passed");
}
