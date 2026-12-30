import assert from "node:assert/strict";
import test from "node:test";
import { verifyCredential } from "./verify-protected-credential.mjs";

test("uses fixed read-only endpoints and rejects unexpected targets", async () => {
  const payloads = {
    pages: { name: "dzn-network" },
    d1: { uuid: "37515c66-2787-49e4-8568-a461517e975e" },
    worker: [],
  };
  for (const [kind, result] of Object.entries(payloads)) {
    let seen;
    await verifyCredential(kind, "test-credential", async (url, options) => {
      seen = { url, method: options.method };
      return { ok: true, json: async () => ({ success: true, result }) };
    });
    assert.equal(seen.method, "GET");
    assert.match(seen.url, /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\//);
  }
  await assert.rejects(verifyCredential("pages", "example", async () => ({ ok: true, json: async () => ({ success: true, result: { name: "wrong" } }) })));
  await assert.rejects(verifyCredential("unknown", "example"));
  await assert.rejects(verifyCredential("d1", ""));
});

test("fails closed without leaking credentials in errors", async () => {
  const token = "sensitive-example";
  for (const fetchImpl of [async () => ({ ok: false }), async () => { throw new Error(token); }, async () => ({ ok: true, json: async () => { throw new Error(token); } })]) {
    await assert.rejects(verifyCredential("pages", token, fetchImpl), (error) => !error.message.includes(token));
  }
});
