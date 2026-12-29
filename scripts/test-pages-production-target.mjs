import test from "node:test";
import assert from "node:assert/strict";
import { validateProductionTarget, verifyProductionTarget } from "./verify-pages-production-target.mjs";

const accountId = "1b612169d3cfb134587e8a68fd3888eb";
const sample = () => ({ success: true, result: { name: "dzn-network", production_branch: "main", source: { type: "github", config: { preview_deployment_setting: "none", production_deployments_enabled: true } }, deployment_configs: { production: { d1_databases: { DB: { id: "37515c66-2787-49e4-8568-a461517e975e" } } }, preview: { d1_databases: { DB: { id: "8fea27d9-cf90-4afc-bd23-bbf0b9d43ad2" } } } } } });

test("accepts only the expected production target and separated databases", () => {
  assert.doesNotThrow(() => validateProductionTarget(sample()));
  for (const mutate of [
    (s) => { s.success = false; },
    (s) => { s.result.name = "another-project"; },
    (s) => { s.result.production_branch = "another-branch"; },
    (s) => { s.result.source.type = "direct_upload"; },
    (s) => { s.result.source.config.preview_deployment_setting = "all"; },
    (s) => { s.result.source.config.production_deployments_enabled = false; },
    (s) => { s.result.deployment_configs.preview.d1_databases.DB.id = s.result.deployment_configs.production.d1_databases.DB.id; },
    (s) => { delete s.result.deployment_configs.production.d1_databases.DB; },
  ]) {
    const s = sample(); mutate(s); assert.throws(() => validateProductionTarget(s));
  }
});

test("fails closed without logging credentials when verification is unavailable", async () => {
  const token = "example-not-a-credential";
  const ok = async () => ({ ok: true, json: async () => sample() });
  await verifyProductionTarget({ accountId, token, fetchImpl: ok });
  await assert.rejects(verifyProductionTarget({ accountId: "wrong", token, fetchImpl: ok }));
  await assert.rejects(verifyProductionTarget({ accountId, token: "", fetchImpl: ok }));
  for (const fetchImpl of [async () => ({ ok: false }), async () => { throw new Error(token); }, async () => ({ ok: true, json: async () => { throw new Error(token); } })]) {
    await assert.rejects(verifyProductionTarget({ accountId, token, fetchImpl }), (error) => !error.message.includes(token));
  }
});
