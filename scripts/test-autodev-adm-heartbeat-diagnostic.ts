import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describeMissingHeartbeat } from "./autodev/adm-heartbeat-diagnostic";
import { readCompleteAdmHealth } from "./autodev/adm-health-read-retry";

assert.equal(describeMissingHeartbeat(["ADM Worker heartbeat: D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window."]).title, "ADM database overloaded");
assert.equal(describeMissingHeartbeat(["ADM Worker heartbeat: query failed"]).title, "ADM heartbeat query failed");
assert.equal(describeMissingHeartbeat(["linked ADM services: D1_ERROR: D1 DB is overloaded"]).title, "worker heartbeat missing");
assert.equal(describeMissingHeartbeat([]).title, "worker heartbeat missing");
assert.equal(describeMissingHeartbeat(undefined).title, "worker heartbeat missing");
async function verifyWatchKeepsFailingOnDatabaseOverload() {
  const temp = mkdtempSync(join(tmpdir(), "dzn-adm-diagnostic-"));
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/autodev/adm-health") {
      response.end(JSON.stringify({ ok: true, worker: { heartbeatState: "missing" }, services: [],
        warnings: ["ADM Worker heartbeat: D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window."] }));
    } else if (request.url === "/api/public/home-stats") {
      response.end(JSON.stringify({ totals: { killsTracked: 1 } }));
    } else { response.statusCode = 404; response.end("{}"); }
  });
  try {
    mkdirSync(join(temp, ".autodev"));
    copyFileSync(resolve(".autodev/config.json"), join(temp, ".autodev/config.json"));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Local test server did not start");
    const child = spawn(process.execPath, ["--import", pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href, resolve("scripts/autodev/adm-cycle-watch.ts")], {
      cwd: temp, env: { ...process.env, DZN_APP_URL: `http://127.0.0.1:${address.port}`, DZN_CRON_SECRET: "test-only", AUTODEV_WATCH_MINUTES: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let errors = "";
    child.stderr.on("data", (chunk) => { errors += String(chunk); });
    const exit = await new Promise<number | null>((done, reject) => { child.on("error", reject); child.on("close", done); });
    assert.equal(exit, 1, `An overloaded database must remain a failed health check: ${errors}`);
    assert.equal(existsSync(join(temp, ".autodev/reports/adm-cycle-watch.json")), true, `Watch must write a report: ${errors}`);
    const report = JSON.parse(readFileSync(join(temp, ".autodev/reports/adm-cycle-watch.json"), "utf8"));
    assert.equal(report.ok, false);
    assert.equal(report.failures.some((entry: { name: string }) => entry.name === "ADM database overloaded"), true);
  } finally {
    server.close();
    rmSync(temp, { recursive: true, force: true });
  }
}
async function verifyIncompleteHealthRetries() {
  const incomplete = { worker: { heartbeatState: "missing", heartbeatAgeSeconds: null }, services: [], retiredServices: [] };
  const healthy = { worker: { heartbeatState: "fresh", heartbeatAgeSeconds: 8 }, services: [{ serviceId: "active" }], retiredServices: [{ serviceId: "retired" }] };
  let reads = 0;
  const waits: number[] = [];
  const recovered = await readCompleteAdmHealth(async () => (++reads === 1 ? incomplete : healthy), ["active", "retired"], async (ms) => { waits.push(ms); });
  assert.equal(recovered, healthy);
  assert.equal(reads, 2);
  assert.deepEqual(waits, [1000]);

  reads = 0;
  const exhausted = await readCompleteAdmHealth(async () => { reads += 1; return incomplete; }, ["active"], async () => {});
  assert.equal(exhausted, incomplete);
  assert.equal(reads, 3, "Persistent missing health remains missing after bounded retries");

  reads = 0;
  const stale = { ...healthy, worker: { heartbeatState: "stale", heartbeatAgeSeconds: 1000 } };
  const stillStale = await readCompleteAdmHealth(async () => { reads += 1; return stale; }, ["active", "retired"], async () => {});
  assert.equal(stillStale.worker.heartbeatState, "stale");
  assert.equal(reads, 1, "A real stale heartbeat is not replaced with a later healthy observation");
  reads = 0;
  await readCompleteAdmHealth(async () => { reads += 1; return { ...stale, services: [] }; }, ["active"], async () => {});
  assert.equal(reads, 1, "Missing service data must not hide a stale heartbeat");
}
Promise.all([verifyWatchKeepsFailingOnDatabaseOverload(), verifyIncompleteHealthRetries()]).then(() => console.log("ADM heartbeat diagnostics: passed")).catch((error) => { console.error(error); process.exitCode = 1; });
