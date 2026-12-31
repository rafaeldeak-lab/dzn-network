import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { verifyCredential } from "./verify-protected-credential.mjs";

test("production Workers explicitly keep version preview URLs disabled", () => {
  for (const config of ["wrangler.adm-sync.toml", "wrangler.auto-update.toml"]) {
    const source = readFileSync(new URL(`../${config}`, import.meta.url), "utf8");
    const topLevel = source.split(/^\s*\[/m, 1)[0];
    assert.match(topLevel, /^preview_urls\s*=\s*false\s*$/m, config);
    assert.doesNotMatch(source, /^\s*preview_urls\s*=\s*true\b/m, config);
  }
});

test("uses fixed read-only endpoints and rejects unexpected targets", async () => {
  const payloads = {
    pages: { name: "dzn-network" },
    d1: { uuid: "37515c66-2787-49e4-8568-a461517e975e" },
    worker: [],
  };
  for (const [kind, result] of Object.entries(payloads)) {
    const seen = [];
    await verifyCredential(kind, "test-credential", async (url, options) => {
      seen.push({ url, method: options.method });
      return { ok: true, json: async () => ({ success: true, result }) };
    });
    assert.equal(seen.length, kind === "worker" ? 2 : 1);
    for (const request of seen) {
      assert.equal(request.method, "GET");
      assert.match(request.url, /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\//);
    }
    if (kind === "worker") {
      assert.deepEqual(seen.map(({ url }) => new URL(url).pathname.split("/").slice(-2).join("/")), [
        "dzn-adm-sync-worker/schedules", "dzn-auto-update-worker/schedules",
      ]);
    }
  }
  await assert.rejects(verifyCredential("pages", "example", async () => ({ ok: true, json: async () => ({ success: true, result: { name: "wrong" } }) })));
  await assert.rejects(verifyCredential("unknown", "example"));
  await assert.rejects(verifyCredential("d1", ""));
});

test("denies a Worker preflight if either approved Worker cannot be read", async () => {
  for (const failedAt of [1, 2]) {
    let calls = 0;
    await assert.rejects(verifyCredential("worker", "test-credential", async () => {
      calls++;
      return { ok: calls !== failedAt, json: async () => ({ success: true, result: [] }) };
    }), /could not read/);
    assert.equal(calls, failedAt);
  }
});

test("fails closed without leaking credentials in errors", async () => {
  const token = "sensitive-example";
  for (const fetchImpl of [async () => ({ ok: false }), async () => { throw new Error(token); }, async () => ({ ok: true, json: async () => { throw new Error(token); } })]) {
    await assert.rejects(verifyCredential("pages", token, fetchImpl), (error) => !error.message.includes(token));
  }
});
