import test from "node:test";
import assert from "node:assert/strict";
import { verifyD1, verifyWorker } from "./verify-protected-writes.mjs";

const ok = result => ({ ok: true, status: 200, json: async () => ({ success: true, result }) });
const missing = { ok: false, status: 404 };
const project = (name, prod, preview) => ({ name, deployment_configs: { production: { d1_databases: { DB: { id: prod } } }, preview: { d1_databases: { DB: { id: preview } } } } });

test("D1 writes are confined to the verified sandbox and leave no table", async () => {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push({ url, method: options.method || "GET", body: options.body });
    if (url.endsWith("/pages/projects/dzn-network")) return ok(project("dzn-network", "37515c66-2787-49e4-8568-a461517e975e", "other"));
    if (url.endsWith("/pages/projects/dzn-network-checkout-sandbox")) return ok(project("dzn-network-checkout-sandbox", "e8563ccb-7f30-4950-8137-6a7eb3a8cc3c", "3159400b-a1fd-4ab1-b8f7-d727c3ffd044"));
    const sql = JSON.parse(options.body).sql;
    return ok(sql.startsWith("SELECT") ? [{ success: true, results: [] }] : [{ success: true }, { success: true }, { success: true }]);
  };
  await verifyD1("pages", "d1", fetcher, "0123456789abcdef");
  const writes = calls.filter(c => c.method === "POST");
  assert.equal(writes.length, 3);
  assert.ok(writes.every(c => c.url.includes("3159400b-a1fd-4ab1-b8f7-d727c3ffd044")));
  assert.match(writes[1].body, /CREATE TABLE.*INSERT INTO.*DROP TABLE/);
});

test("D1 fails closed if isolation cannot be verified", async () => {
  const calls = [];
  const fetcher = async (url, options = {}) => { calls.push(options.method || "GET"); return ok(project(url.split("/").at(-1), "wrong", "wrong")); };
  await assert.rejects(verifyD1("pages", "d1", fetcher, "0123456789abcdef"), /isolation/);
  assert.ok(calls.every(x => x === "GET"));
});

test("D1 attempts to remove its own table after an interrupted write", async () => {
  const sqlCalls = [];
  const fetcher = async (url, options = {}) => {
    if (url.endsWith("/pages/projects/dzn-network")) return ok(project("dzn-network", "37515c66-2787-49e4-8568-a461517e975e", "other"));
    if (url.endsWith("/pages/projects/dzn-network-checkout-sandbox")) return ok(project("dzn-network-checkout-sandbox", "e8563ccb-7f30-4950-8137-6a7eb3a8cc3c", "3159400b-a1fd-4ab1-b8f7-d727c3ffd044"));
    const sql = JSON.parse(options.body).sql; sqlCalls.push(sql);
    if (sql.startsWith("SELECT")) return ok([{ success: true, results: [] }]);
    if (sql.startsWith("CREATE")) throw new Error("sensitive-example");
    return ok([{ success: true }]);
  };
  await assert.rejects(verifyD1("pages", "d1", fetcher, "0123456789abcdef"), error => !error.message.includes("sensitive-example"));
  assert.match(sqlCalls.at(-2), /^DROP TABLE IF EXISTS __dzn_credential_probe_0123456789abcdef$/);
  assert.match(sqlCalls.at(-1), /^SELECT /);
});

test("Worker probe uploads and removes only its fixed unrouted script", async () => {
  const calls = [];
  const fetcher = async (url, options = {}) => {
    const method = options.method || "GET"; calls.push({ url, method });
    if (method === "GET" && url.endsWith("/secrets")) return ok([{ name: "DZN_PROBE_VALUE" }]);
    if (method === "GET") return missing;
    if (method === "PUT") return ok({});
    return { ok: true, status: 204 };
  };
  await verifyWorker("worker", "1234", fetcher);
  assert.deepEqual(calls.map(x => x.method), ["GET", "PUT", "PUT", "GET", "DELETE", "GET"]);
  assert.ok(calls.every(x => x.url.includes("/workers/scripts/dzn-credential-probe-1234")));
});

test("Worker probe refuses existing resources and cleans up uncertain uploads", async () => {
  let calls = [];
  await assert.rejects(verifyWorker("worker", "42", async (_url, options = {}) => { calls.push(options.method || "GET"); return ok({}); }), /not available/);
  assert.deepEqual(calls, ["GET"]);
  calls = [];
  await assert.rejects(verifyWorker("worker", "42", async (_url, options = {}) => {
    const method = options.method || "GET"; calls.push(method);
    if (method === "PUT") throw new Error("sensitive-example");
    if (method === "DELETE") return { ok: true, status: 204 };
    return missing;
  }), error => !error.message.includes("sensitive-example"));
  assert.deepEqual(calls, ["GET", "PUT", "DELETE", "GET"]);
});

test("Worker probe reports unsuccessful cleanup without exposing credentials", async () => {
  const fetcher = async (url, options = {}) => {
    const method = options.method || "GET";
    if (method === "GET" && url.endsWith("/secrets")) return ok([{ name: "DZN_PROBE_VALUE" }]);
    if (method === "GET") return missing;
    if (method === "PUT") return ok({});
    return { ok: false, status: 403 };
  };
  await assert.rejects(verifyWorker("sensitive-example", "1234", fetcher), error => /cleanup failed/.test(error.message) && !error.message.includes("sensitive-example"));
});
