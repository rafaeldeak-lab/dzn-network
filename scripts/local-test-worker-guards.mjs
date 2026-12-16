import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { prepareWorker, protectManualRun } from "./local-prepare-worker-guards.mjs";

const temp = mkdtempSync(join(tmpdir(), "dzn-worker-guards-"));
try {
  for (const [kind, filename] of [["adm", "production-adm-worker-baseline.js"], ["auto", "production-auto-update-worker-baseline.js"]]) {
    const source = readFileSync(filename, "utf8");
    const candidate = prepareWorker(kind, source);
    assert.throws(() => prepareWorker(kind, source + "\nchanged"));
    assert.throws(() => protectManualRun("unexpected source"));
    const file = join(temp, `${kind}.mjs`); writeFileSync(file, candidate);
    const worker = await import(pathToFileURL(file).href);
    assert.equal(typeof worker.scheduled, "function");
    const request = (headers = {}) => new Request("https://local.invalid/run-now", { method: "POST", headers });
    assert.equal((await worker.fetch(request(), {}, {})).status, 401, `${kind}: missing token must deny manual runs`);
    assert.equal((await worker.fetch(request({ authorization: "Bearer fake" }), {}, {})).status, 401);
    assert.equal((await worker.fetch(request(), { SYNC_WORKER_HEALTH_TOKEN: "unit-token" }, {})).status, 401);
    assert.equal((await worker.fetch(request({ authorization: "Bearer bad" }), { SYNC_WORKER_HEALTH_TOKEN: "unit-token" }, {})).status, 401);
    const authorized = await worker.fetch(request({ authorization: "Bearer unit-token" }), { SYNC_WORKER_HEALTH_TOKEN: "unit-token" }, {});
    assert.equal(authorized.status, 200, `${kind}: configured token reaches the existing handler`);
    assert.equal((await authorized.json()).ok, false, "No cron secret or live services exist in the local test.");
    assert.equal((await worker.fetch(new Request("https://local.invalid/health"), {}, {})).status, 200, `${kind}: existing public health stays available`);
  }
  console.log("Both worker candidates deny uncredentialed manual runs; scheduler exports and health remain present.");
} finally { rmSync(temp, { recursive: true, force: true }); }
