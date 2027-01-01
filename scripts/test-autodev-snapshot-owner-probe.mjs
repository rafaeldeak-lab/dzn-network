import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

// The reporter is real; the reservation boundary and endpoint are synthetic.
// This does not claim an installed service or production heartbeat.
const built = await build({ entryPoints: ["scripts/autodev/host-status-reporter.ts"], bundle: true, write: false,
  platform: "node", format: "cjs", target: "node24", logLevel: "silent", plugins: [{ name: "reservation-fixture", setup(builder) {
    builder.onResolve({ filter: /^\.\/protected-request-guard$/ }, () => ({ path: "guard", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "exports.reserveProtectedRequest = (...a) => globalThis.__dznSnapshotReserve(...a)", loader: "js" }));
  } }] });
const loaded = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(loaded, loaded.exports, createRequire(import.meta.url));
const { reportHostSnapshot } = loaded.exports, oldFetch = globalThis.fetch;
const broker = "b".repeat(48), owner = "o".repeat(48), baseSha = "a".repeat(40), headSha = "c".repeat(40);
const observations = { runner: new Date().toISOString(), watchdog: new Date().toISOString() };
let reserve = false, calls = 0, recorded;
globalThis.__dznSnapshotReserve = (_store, kind, id) => { assert.equal(kind, "snapshot"); assert.match(id, /^snapshot:[0-9a-f]{64}$/); return reserve; };
globalThis.fetch = async (_url, init) => {
  calls++;
  assert.deepEqual(JSON.parse(init.body).candidate, { baseSha, headSha });
  assert.equal(init.headers["x-dzn-owner-consumer"], owner);
  return Response.json({ ok: true, ownerDecisionAvailable: true });
};
try {
  const probe = { baseSha, headSha, secret: owner, record: (value) => { recorded = value; } };
  assert.equal(await reportHostSnapshot(observations, broker, {}, probe), false);
  assert.equal(calls, 0, "An unreserved snapshot cannot reach the endpoint.");
  reserve = true;
  assert.equal(await reportHostSnapshot(observations, broker, {}, probe), true);
  assert.equal(recorded, true);
  recorded = undefined;
  globalThis.fetch = async () => new Response("x".repeat(257), { status: 200 });
  assert.equal(await reportHostSnapshot(observations, broker, {}, probe), false);
  assert.equal(recorded, undefined, "An invalid response cannot signal a decision.");
  console.log("Snapshot owner probe: reservation, exact candidate, distinct credential and bounded response passed with synthetic transport.");
} finally { globalThis.fetch = oldFetch; delete globalThis.__dznSnapshotReserve; }
