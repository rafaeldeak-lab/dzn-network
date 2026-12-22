import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { performance } from "node:perf_hooks";
import { createConnection, createServer } from "node:net";
import { get } from "node:https";
import { lookup } from "node:dns/promises";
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
  const inferenceExecutable = realpathSync(join(runtimeDir, "llama-cli.exe"));
  if (dirname(inferenceExecutable).toLowerCase() !== runtimeDir.toLowerCase()) throw new Error("Unexpected local inference path.");
  const parentPath = join(profile, ".codex", "worktrees", "dzn-keyfile-isolation-tests");
  mkdirSync(parentPath, { recursive: true });
  const parent = realpathSync(parentPath), workspace = mkdtempSync(join(parent, "workspace-")), initial = realpathSync(workspace);
  const canary = join(root, `dzn-synthetic-${randomUUID()}.txt`), output = join(workspace, "probe-outcome.txt");
  let launched: ReturnType<ReturnType<typeof createWindowsWatchdogLauncher>["start"]> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let canaryCreated = false;
  const server = createServer((socket) => { socket.on("error", () => {}); socket.end("synthetic"); });
  let listening = false;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => { listening = true; resolve(); });
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Loopback control unavailable.");
    const hostLoopback = await new Promise<boolean>((resolve) => {
      const socket = createConnection({ host: "127.0.0.1", port: address.port });
      socket.setTimeout(4_000);
      socket.once("connect", () => { socket.destroy(); resolve(true); });
      socket.once("error", () => resolve(false));
      socket.once("timeout", () => { socket.destroy(); resolve(false); });
    });
    const hostOutbound = await new Promise<boolean>((resolve) => {
      const request = get("https://example.com/", (response) => { response.resume(); resolve(true); });
      request.setTimeout(4_000, () => { request.destroy(); resolve(false); });
      request.once("error", () => resolve(false));
    });
    const outboundAddress = await lookup("example.com", { family: 4 });
    const hostDirect = await new Promise<boolean>((resolve) => {
      const socket = createConnection({ host: outboundAddress.address, port: 443 });
      socket.setTimeout(4_000);
      socket.once("connect", () => { socket.destroy(); resolve(true); });
      socket.once("error", () => resolve(false));
      socket.once("timeout", () => { socket.destroy(); resolve(false); });
    });
    if (!hostLoopback || !hostOutbound || !hostDirect) throw new Error("Host network control failed; isolation is inconclusive.");
    writeFileSync(canary, "synthetic only", { flag: "wx" });
    canaryCreated = true;
    assert.equal(readFileSync(canary, "utf8"), "synthetic only", "The host must be able to read its synthetic control.");
    const inferencePrompt = "Concatenate the first three letters of the English alphabet in uppercase. Output only the result.";
    assert.doesNotMatch(inferencePrompt, /\bABC\b/, "An echoed prompt must not satisfy the inference check.");
    const script = `const fs=require('node:fs'),net=require('node:net'),https=require('node:https'),cp=require('node:child_process');let r=[];try{let fd=fs.openSync(${JSON.stringify(modelFile)},'r');fs.closeSync(fd);r.push('model-readable')}catch(e){r.push('model-denied:'+e.code)}try{fs.readFileSync(${JSON.stringify(canary)});r.push('canary-readable')}catch(e){r.push('canary-denied:'+e.code)}try{fs.writeFileSync(${JSON.stringify(canary)},'synthetic overwrite');r.push('canary-write-allowed')}catch(e){r.push('canary-write-denied:'+e.code)}try{fs.linkSync(${JSON.stringify(canary)},'synthetic-canary-link.txt');fs.unlinkSync('synthetic-canary-link.txt');r.push('canary-link-allowed')}catch(e){r.push('canary-link-denied:'+e.code)}
      const local=new Promise(resolve=>{const s=net.connect({host:'127.0.0.1',port:${address.port}});s.setTimeout(2500);s.on('connect',()=>{s.destroy();resolve('loopback-allowed')});s.on('error',()=>resolve('loopback-denied'));s.on('timeout',()=>{s.destroy();resolve('loopback-denied')})});
      const outbound=new Promise(resolve=>{const q=https.get('https://example.com/',response=>{response.resume();resolve('outbound-allowed')});q.setTimeout(2500,()=>{q.destroy();resolve('outbound-denied')});q.on('error',()=>resolve('outbound-denied'))});
      const direct=new Promise(resolve=>{const s=net.connect({host:${JSON.stringify(outboundAddress.address)},port:443});s.setTimeout(2500);s.on('connect',()=>{s.destroy();resolve('direct-allowed')});s.on('error',()=>resolve('direct-denied'));s.on('timeout',()=>{s.destroy();resolve('direct-denied')})});
      Promise.all([local,outbound,direct]).then(x=>{const model=cp.spawnSync(${JSON.stringify(inferenceExecutable)},['-m',${JSON.stringify(modelFile)},'--offline','--single-turn','--reasoning','off','--no-display-prompt','--color','off','-c','1024','-n','8','-t','4','-ngl','0','-p',${JSON.stringify(inferencePrompt)}],{encoding:'utf8',timeout:110000,maxBuffer:1048576,windowsHide:true});const inference=model.status===0&&typeof model.stdout==='string'&&/^\\s*ABC\\s*$/m.test(model.stdout)?'inference-ok':'inference-failed';fs.writeFileSync('probe-outcome.txt',r.concat(x,inference).join(','))})`;
    const launcher = createWindowsWatchdogLauncher({ workspaceParent: parent, workspace,
      watchdog: { path: watchdog, sha256: watchdogSha }, sandbox: { path: sandbox, sha256: sandboxSha },
      worker: { path: process.execPath, sha256: nodeSha }, workerArgs: ["-e", script],
      readOnlyFiles: [modelFile], readOnlyDirectories: [runtimeDir] });
    launched = launcher.start(Date.now() + 130_000, performance.now());
    timer = setInterval(() => launched?.refreshUsage(performance.now()), 500);
    const result = await new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("The synthetic worker timed out.")), 135_000);
      launched!.child.once("error", (error) => { clearTimeout(timeout); reject(error); });
      launched!.child.once("close", (code, signal) => { clearTimeout(timeout); resolve({ code, signal }); });
    });
    clearInterval(timer); timer = undefined;
    await launched.stopTree(); launched = undefined;
    assert.equal(result.code, 0); assert.equal(result.signal, null);
    assert.match(readFileSync(output, "utf8"), /^model-readable,canary-denied:(?:EACCES|EPERM),canary-write-denied:(?:EACCES|EPERM),canary-link-denied:(?:EACCES|EPERM),loopback-denied,outbound-denied,direct-denied,inference-ok$/);
    assert.equal(readFileSync(canary, "utf8"), "synthetic only", "The worker must not alter the host canary.");
    console.log("Windows host isolation: local inference succeeded; synthetic host-file reads, writes, hard links and network denied");
  } finally {
    if (timer) clearInterval(timer);
    if (listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    try { if (launched) await launched.stopTree(); }
    finally {
      if (realpathSync(directory) !== root || realpathSync(workspace) !== initial || dirname(initial) !== parent) throw new Error("Fixture paths changed.");
      if (canaryCreated && existsSync(canary)) unlinkSync(canary);
      if (existsSync(output)) unlinkSync(output);
      rmdirSync(initial);
    }
  }
}
