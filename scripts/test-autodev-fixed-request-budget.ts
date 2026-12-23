import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { initialiseFixedRequestBudget, reserveFixedRequest } from "./autodev/fixed-request-budget";

const { DatabaseSync } = createRequire(`${process.cwd()}/package.json`)("node:sqlite") as {
  DatabaseSync: new (path: string) => { exec(sql: string): void; close(): void; prepare(sql: string): {
    run(...values: string[]): unknown; all(...values: string[]): Record<string, unknown>[];
  } };
};
const db = new DatabaseSync(":memory:");
initialiseFixedRequestBudget(db);
const oldClock = Date.now;
let now = Date.parse("2026-12-23T12:00:00.000Z");
Date.now = () => now;
try {
  assert.equal(reserveFixedRequest(db, "status", "job-a"), true);
  assert.equal(reserveFixedRequest(db, "status", "job-a"), false, "a job cannot exceed its fixed row reservation");
  for (let i = 1; i < 20; i++) assert.equal(reserveFixedRequest(db, "status", `job-${i}`), true);
  assert.equal(reserveFixedRequest(db, "status", "job-overflow"), false, "rolling CPU budget must be enforced");
  now -= 1;
  assert.equal(reserveFixedRequest(db, "status", "clock-rollback"), false);
  now += 33 * 24 * 60 * 60 * 1_000;
  assert.equal(reserveFixedRequest(db, "status", "next-period"), true);
  assert.equal(reserveFixedRequest(db, "status", "job-a"), false, "a job cannot reset its allowance by waiting");
  assert.equal(reserveFixedRequest(db, "owner-authorization", "../invalid"), false);
  db.exec("UPDATE autopilot_fixed_requests SET cpu_ms = 0 WHERE job_id = 'job-a'");
  assert.equal(reserveFixedRequest(db, "status", "tampered"), false, "changed stored weights must fail closed");
} finally { Date.now = oldClock; db.close(); }
console.log("Fixed Cloudflare request reservation checks passed; no network requests were made.");
