import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";

const sources = {
  "./host-runner-session": "exports.windowsOfflineDispatchEnabled = () => globalThis.__dznLookup.enabled",
  "./protected-authority-store": "exports.isProtectedAuthorityStore = x => x === globalThis.__dznLookup.store",
  "./protected-owner-credential": "exports.readProtectedOwnerCredential = () => { const b = Buffer.from('z'.repeat(48)); globalThis.__dznLookup.credential = b; return b; }",
  "./protected-request-guard": "exports.reserveProtectedRequest = (...x) => globalThis.__dznLookup.reserve(...x)",
};
const built = await build({ entryPoints: ["scripts/autodev/protected-owner-lookup.ts"], bundle: true,
  write: false, platform: "node", format: "cjs", target: "node24", logLevel: "silent",
  plugins: [{ name: "synthetic-lookup-host", setup(builder) {
    builder.onResolve({ filter: /^\.\/(host-runner-session|protected-authority-store|protected-owner-credential|protected-request-guard)$/ },
      (args) => ({ path: args.path, namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({ contents: sources[args.path], loader: "js" }));
  } }] });
const fixtureModule = { exports: {} };
new Function("module", "exports", "require", built.outputFiles[0].text)(fixtureModule, fixtureModule.exports, createRequire(import.meta.url));
const { lookupProtectedOwnerDecision } = fixtureModule.exports;
const originalFetch = globalThis.fetch, baseSha = "a".repeat(40), headSha = "b".repeat(40);

async function scenario(variant = {}) {
  const calls = [], store = { nextOwnerPublishCandidate: () => ({ taskId: "task", baseSha, headSha: variant.changedCandidate ? "c".repeat(40) : headSha }),
    hasFreshOwnerDecisionProbe: () => !variant.noSignal };
  globalThis.__dznLookup = { enabled: !variant.disabled, store, reserve: (actualStore, kind, job) => {
    assert.equal(actualStore, store); assert.equal(kind, "owner-lookup"); assert.match(job, /^owner-lookup:[a-f0-9]{64}$/);
    return !variant.exhausted;
  } };
  globalThis.fetch = async (input, init) => {
    calls.push(String(input));
    assert.equal(String(input), "https://dayz-network.com/api/autodev/owner-authorization-pending");
    assert.equal(init.method, "POST"); assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(init.body), { baseSha, headSha });
    const authorized = new Date(Date.now() - 1_000), expires = new Date(authorized.getTime() + 15 * 60_000);
    return Response.json({ ok: true, decision: variant.none ? null : { id: "12345678-1234-4123-8123-123456789abc",
      ownerDiscordId: "123", pullRequestNumber: 613, baseSha, headSha: variant.wrongHead ? "c".repeat(40) : headSha,
      authorizedAt: authorized.toISOString(), expiresAt: expires.toISOString() } });
  };
  const result = await lookupProtectedOwnerDecision({ store: variant.fakeStore ? {} : store, authorityId: "authority", taskId: "task", baseSha, headSha });
  if (globalThis.__dznLookup.credential) assert.ok(globalThis.__dznLookup.credential.every((byte) => byte === 0), "The credential buffer must be cleared.");
  return { result, calls };
}

try {
  assert.equal((await scenario()).result.kind, "pending");
  assert.equal((await scenario({ none: true })).result.kind, "none");
  for (const variant of [{ disabled: true }, { fakeStore: true }, { changedCandidate: true }, { exhausted: true }, { noSignal: true }]) {
    const result = await scenario(variant);
    assert.equal(result.result.kind, "unavailable");
    assert.equal(result.calls.length, 0, "A blocked host must not contact the endpoint.");
  }
  assert.equal((await scenario({ wrongHead: true })).result.kind, "unavailable");
  console.log("Protected owner lookup: candidate binding, request reservation, response validation and credential cleanup passed with a synthetic endpoint.");
} finally { globalThis.fetch = originalFetch; delete globalThis.__dznLookup; }
