// Local workerd sampling only. This is neither Cloudflare billing data nor an
// upper bound on production CPU or D1 usage, and it performs no external network calls.
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { readFileSync } from "node:fs";

const sampleCount = 500;
const fakeSecret = "b".repeat(48);
const entry = `import {onRequestPost} from './functions/api/owner/autopilot-snapshot';
export default {fetch(request,env){return onRequestPost({request,env,params:{},data:{},
  waitUntil(){},next(){return Promise.resolve(new Response())}})}}`;
const output = await build({ stdin: { contents: entry, resolveDir: process.cwd(), sourcefile: "profile-entry.ts", loader: "ts" },
  bundle: true, write: false, platform: "browser", format: "esm", target: "es2022" });
const mf = new Miniflare({ modules: true, script: output.outputFiles[0].text, compatibilityDate: "2026-05-08",
  d1Databases: ["DB"], d1Persist: false, bindings: { DZN_AUTOPILOT_BROKER_STATUS_SECRET: fakeSecret },
  inspectorHost: "127.0.0.1", inspectorPort: 0 });
let socket;
try {
  const db = await mf.getD1Database("DB");
  await db.prepare(readFileSync("migrations/0118_autopilot_status.sql", "utf8").replace(/^--.*$/gm, "")).run();
  const inspector = await mf.getInspectorURL();
  inspector.protocol = "http:";
  const targets = await (await fetch(new URL("/json/list", inspector))).json();
  const target = targets.find((item) => item.id === "core:user:");
  if (!target?.webSocketDebuggerUrl?.startsWith("ws://127.0.0.1:")) throw new Error("Local worker inspector unavailable");
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let nextId = 0;
  const waiting = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const pending = waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(new Error("Local inspector command failed"));
    else pending.resolve(message.result);
  };
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (waiting.delete(id)) reject(new Error("Local inspector timed out")); }, 10_000).unref();
    });
  }
  await command("Profiler.enable");
  await command("Profiler.setSamplingInterval", { interval: 100 });
  await command("Profiler.start");
  const base = Date.now() - 5_000;
  for (let i = 0; i < sampleCount; i++) {
    const observedAt = new Date(base + i).toISOString();
    const response = await mf.dispatchFetch("http://local/api/owner/autopilot-snapshot", {
      method: "POST", headers: { authorization: `Bearer ${fakeSecret}` },
      body: JSON.stringify({ runner: { state: "blocked", observedAt }, watchdog: { state: "blocked", observedAt } }),
    });
    if (response.status !== 200) throw new Error(`Local snapshot returned ${response.status}`);
  }
  const { profile } = await command("Profiler.stop");
  const frames = new Map(profile.nodes.map((node) => [node.id, node.callFrame.functionName]));
  let activeMicroseconds = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    if (frames.get(profile.samples[i]) !== "(idle)") activeMicroseconds += profile.timeDeltas[i] ?? 0;
  }
  console.log(JSON.stringify({ localSnapshots: sampleCount, samples: profile.samples.length,
    estimatedNonIdleMs: activeMicroseconds / 1_000, estimatedMeanMs: activeMicroseconds / 1_000 / sampleCount,
    scope: "local sampled workerd profile; not provider CPU or billing" }));
} finally {
  socket?.close();
  await mf.dispose();
}
