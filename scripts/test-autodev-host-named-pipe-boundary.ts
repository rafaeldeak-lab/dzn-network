import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { createWindowsWatchdogLauncher } from "./autodev/windows-watchdog-launcher";

if (process.platform !== "win32" || process.env.DZN_RUN_WATCHDOG_INTEGRATION !== "1") {
  console.log("Windows host named-pipe isolation: native integration is opt-in");
} else {
  void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}

async function main() {
  const profile = process.env.USERPROFILE, watchdog = process.env.DZN_TEST_WATCHDOG_EXECUTABLE;
  const watchdogSha = process.env.DZN_TEST_WATCHDOG_SHA256, sandbox = process.env.DZN_TEST_CODEX_EXECUTABLE;
  const sandboxSha = process.env.DZN_TEST_CODEX_SHA256;
  if (!profile || !watchdog || !watchdogSha || !sandbox || !sandboxSha) throw new Error("Pinned host test paths are required.");
  const root = realpathSync(join(profile, ".codex", "worktrees"));
  const parent = mkdtempSync(join(root, "dzn-pipe-test-")), workspace = join(parent, "workspace");
  const output = join(workspace, "pipe-outcome.txt"), pipe = `\\\\.\\pipe\\dzn-autopilot-fixture-${randomUUID()}`;
  let connections = 0, listening = false;
  const server = createServer((socket) => { connections++; socket.on("error", () => {}); socket.end("synthetic"); });
  try {
    mkdirSync(workspace);
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(pipe, () => { listening = true; resolve(); }); });
    const hostAccepted = once(server, "connection", { signal: AbortSignal.timeout(5_000) });
    await new Promise<void>((resolve, reject) => {
      const client = createConnection(pipe); client.setTimeout(5_000);
      client.once("connect", () => { client.destroy(); resolve(); });
      client.once("error", reject); client.once("timeout", () => { client.destroy(); reject(new Error("Named-pipe host control timed out.")); });
    });
    await hostAccepted;
    assert.equal(connections, 1, "The same-user host control must reach the synthetic pipe.");
    connections = 0;
    const workerScript = `const net=require('node:net'),fs=require('node:fs');let done=false;const finish=x=>{if(done)return;done=true;fs.writeFileSync('pipe-outcome.txt',x);s.destroy()};const s=net.connect(${JSON.stringify(pipe)});s.setTimeout(2000);s.once('connect',()=>finish('allowed'));s.once('error',()=>finish('denied'));s.once('timeout',()=>finish('denied'));`;
    const sha = createHash("sha256").update(readFileSync(process.execPath)).digest("hex");
    const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
      watchdog: { path: watchdog, sha256: watchdogSha }, sandbox: { path: sandbox, sha256: sandboxSha },
      worker: { path: process.execPath, sha256: sha }, workerArgs: ["-e", workerScript] });
    const worker = launcher.start(Date.now() + 15_000, performance.now());
    const exited = once(worker.child, "close"), renew = setInterval(() => worker.refreshUsage(performance.now()), 500);
    let result: unknown[];
    try { result = await exited; } finally { clearInterval(renew); await worker.stopTree(); }
    assert.equal(result[0], 0, "The isolated synthetic probe must finish normally.");
    assert.equal(readFileSync(output, "utf8"), "denied", "The worker must not reach a same-user host named pipe.");
    assert.equal(connections, 0, "The synthetic host pipe must receive no worker connection.");
    console.log("Windows host named-pipe isolation: synthetic fixture passed");
  } finally {
    if (listening) server.close();
    const resolved = realpathSync(parent);
    if (lstatSync(parent).isSymbolicLink() || dirname(resolved).toLowerCase() !== root.toLowerCase()
      || !basename(resolved).startsWith("dzn-pipe-test-")) throw new Error("Unexpected fixture directory.");
    if (existsSync(output)) unlinkSync(output);
    if (existsSync(workspace)) rmdirSync(workspace);
    rmdirSync(parent);
  }
}
