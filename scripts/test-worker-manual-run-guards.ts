import assert from "node:assert/strict";
import { fetch as admFetch, scheduled as admScheduled } from "../workers/adm-sync-worker";
import { fetch as autoFetch, scheduled as autoScheduled } from "../workers/dzn-auto-update-worker";

async function main() {
  assert.equal(typeof admScheduled, "function");
  assert.equal(typeof autoScheduled, "function");
  for (const token of [undefined, "", "  ", "unit-token"]) {
    const request = new Request("https://local.invalid/run-now", { method: "POST", headers: { authorization: "Bearer wrong" } });
    const env = { SYNC_WORKER_HEALTH_TOKEN: token } as Parameters<typeof admFetch>[1];
    assert.equal((await admFetch(request.clone(), env, {} as Parameters<typeof admFetch>[2])).status, 401);
    assert.equal((await autoFetch(request.clone(), env)).status, 401);
  }
  const noToken = {} as Parameters<typeof admFetch>[1];
  const health = new Request("https://local.invalid/health");
  assert.equal((await admFetch(health.clone(), noToken, {} as Parameters<typeof admFetch>[2])).status, 200);
  assert.equal((await autoFetch(health.clone(), noToken)).status, 200);
  const allowedRequest = new Request("https://local.invalid/run-now", { method: "POST", headers: { authorization: "Bearer unit-token" } });
  const configured = { SYNC_WORKER_HEALTH_TOKEN: "unit-token" } as Parameters<typeof admFetch>[1];
  const admAllowed = await admFetch(allowedRequest.clone(), configured, {} as Parameters<typeof admFetch>[2]);
  const autoAllowed = await autoFetch(allowedRequest.clone(), configured);
  assert.equal(admAllowed.status, 200);
  assert.equal(autoAllowed.status, 200);
  assert.equal((await admAllowed.json() as { ok: boolean }).ok, false);
  assert.equal((await autoAllowed.json() as { ok: boolean }).ok, false);
  console.log("Both source workers reject manual runs without the configured token.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
