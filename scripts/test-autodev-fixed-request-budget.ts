import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { hasCurrentOfflineDispatch, heartbeatBudgetReadiness, initialiseFixedRequestBudget, reserveFixedRequest, reserveOfflineDispatch } from "./autodev/fixed-request-budget";
import { AUTOPILOT_STATUS_STALE_MS } from "../lib/autopilot-status";
import { readFileSync } from "node:fs";

const { DatabaseSync } = createRequire(`${process.cwd()}/package.json`)("node:sqlite") as {
  DatabaseSync: new (path: string) => { exec(sql: string): void; close(): void; prepare(sql: string): {
    run(...values: string[]): unknown; all(...values: string[]): Record<string, unknown>[];
  } };
};
const db = new DatabaseSync(":memory:");
const readiness = heartbeatBudgetReadiness();
assert.equal(readiness.intervalMs, AUTOPILOT_STATUS_STALE_MS / 2);
assert.equal(readiness.requests, 46_080, "Both services share one snapshot per minute.");
assert.equal(readiness.retryAllowance, 4_608);
assert.deepEqual(readiness.required, { requests: 50_688, cpuMs: 1_267_200, queries: 101_376, rowsRead: 709_632, rowsWritten: 405_504 });
assert.equal(readiness.adequate, true, "The status budget plans for the full cadence and retries.");
assert.equal(readiness.networkEnabled, false, "Planning figures must not authorize network traffic.");
for (const component of ["runner", "watchdog"]) {
  const source = readFileSync(`scripts/autodev/windows-${component}-service.cs`, "utf8");
  assert.ok(source.includes(`TimeSpan.FromSeconds(${readiness.intervalMs / 1_000})`), "Service cadence must match the budget plan.");
}
initialiseFixedRequestBudget(db);
const oldClock = Date.now;
let now = Date.parse("2026-12-23T12:00:00.000Z");
Date.now = () => now;
try {
  assert.equal(reserveOfflineDispatch(db, "owner", "offline-0"), true);
  assert.equal(hasCurrentOfflineDispatch(db, "owner", "offline-0"), true, "A reserved start can be checked without spending another start.");
  assert.equal(hasCurrentOfflineDispatch(db, "owner", "another-task"), false, "A reservation belongs to one task.");
  assert.equal(reserveOfflineDispatch(db, "owner", "offline-0"), false, "One task cannot reserve a second start.");
  for (let i = 1; i < 20; i++) assert.equal(reserveOfflineDispatch(db, "owner", `offline-${i}`), true);
  assert.equal(reserveOfflineDispatch(db, "owner", "offline-overflow"), false, "Offline starts have their own rolling cap.");
  now -= 1;
  assert.equal(reserveOfflineDispatch(db, "owner", "clock-rollback"), false);
  assert.equal(hasCurrentOfflineDispatch(db, "owner", "offline-0"), false, "A reservation cannot survive a clock rollback.");
  now += 1;
  now += 300_001;
  assert.equal(hasCurrentOfflineDispatch(db, "owner", "offline-0"), false, "An offline permit expires with the maximum job duration.");
  now -= 300_001;
  assert.equal(reserveFixedRequest(db, "status", "job-a"), false, "Individual status requests are disabled.");
  assert.equal(reserveFixedRequest(db, "snapshot", "snapshot-a"), true);
  assert.equal(reserveFixedRequest(db, "snapshot", "snapshot-a"), true, "One retry is reserved separately.");
  assert.equal(reserveFixedRequest(db, "snapshot", "snapshot-a"), false, "A snapshot cannot be retried twice.");
  assert.equal(reserveFixedRequest(db, "owner-authorization", "job-a"), true);
  assert.equal(reserveFixedRequest(db, "owner-authorization", "job-a"), false, "A job cannot exceed its fixed row reservation.");
  for (let i = 1; i < 20; i++) assert.equal(reserveFixedRequest(db, "owner-authorization", `job-${i}`), true);
  assert.equal(reserveFixedRequest(db, "owner-authorization", "job-overflow"), false, "The rolling job budget must be enforced.");
  assert.equal(reserveFixedRequest(db, "snapshot", "same-minute"), false, "Only one new snapshot may be reserved per minute.");
  now += 60_000;
  assert.equal(reserveFixedRequest(db, "snapshot", "snapshot-independent"), true, "Job exhaustion must not consume status capacity.");
  now -= 1;
  assert.equal(reserveFixedRequest(db, "snapshot", "clock-rollback"), false);
  now += 33 * 24 * 60 * 60 * 1_000;
  assert.equal(reserveFixedRequest(db, "owner-authorization", "next-period"), true);
  assert.equal(reserveFixedRequest(db, "owner-authorization", "job-a"), false, "A job cannot reset its allowance by waiting.");
  assert.equal(reserveFixedRequest(db, "owner-authorization", "../invalid"), false);
  const lookup = new DatabaseSync(":memory:");
  const beforeLookup = now;
  try {
    initialiseFixedRequestBudget(lookup);
    assert.equal(reserveFixedRequest(lookup, "owner-lookup", "owner-lookup:one"), true);
    assert.equal(reserveFixedRequest(lookup, "owner-lookup", "owner-lookup:one"), false, "A candidate cannot be polled more than once in five minutes.");
    for (let i = 1; i < 20; i++) { now += 5 * 60_000; assert.equal(reserveFixedRequest(lookup, "owner-lookup", "owner-lookup:one"), true); }
    now += 5 * 60_000;
    assert.equal(reserveFixedRequest(lookup, "owner-lookup", "owner-lookup:one"), false, "A candidate has at most 20 lookups per rolling window.");
    assert.equal(reserveFixedRequest(lookup, "owner-authorization", "owner:one"), true, "A lookup must leave its own candidate's consumption capacity available.");
    now += 33 * 24 * 60 * 60_000;
    assert.equal(reserveFixedRequest(lookup, "owner-lookup", "owner-lookup:one"), true, "Lookup capacity recovers after the rolling window.");
  } finally { lookup.close(); now = beforeLookup; }
  db.exec("UPDATE autopilot_fixed_requests SET cpu_ms = 0 WHERE job_id = 'job-a'");
  assert.equal(reserveFixedRequest(db, "owner-authorization", "tampered"), false, "Changed stored job weights must fail closed.");
  const exhausted = new DatabaseSync(":memory:");
  try {
    initialiseFixedRequestBudget(exhausted);
    exhausted.exec(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<4608)
      INSERT INTO autopilot_snapshot_requests SELECT 'first-'||x, 'retry-'||x, ${now}-(4609-x)*60000, 1 FROM n`);
    exhausted.exec(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<4608)
      INSERT INTO autopilot_snapshot_requests SELECT 'second-'||x, 'retry-'||x, ${now}-(4609-x)*60000, 2 FROM n`);
    assert.equal(reserveFixedRequest(exhausted, "snapshot", "new-snapshot"), true);
    assert.equal(reserveFixedRequest(exhausted, "snapshot", "new-snapshot"), false, "The retry pool is capped separately.");
  } finally { exhausted.close(); }
  const full = new DatabaseSync(":memory:");
  try {
    initialiseFixedRequestBudget(full);
    full.exec(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<46080)
      INSERT INTO autopilot_snapshot_requests SELECT 'id-'||x, 'snapshot-'||x, ${now}-(46080-x)*60000, 1 FROM n`);
    full.exec(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<4608)
      INSERT INTO autopilot_snapshot_requests SELECT 'retry-'||x, 'snapshot-'||x, ${now}-(46080-x)*60000, 2 FROM n`);
    assert.equal(reserveFixedRequest(full, "snapshot", "overflow"), false, "The status request budget must stop at 50,688 attempts.");
    assert.equal(reserveFixedRequest(full, "owner-authorization", "separate-job"), true, "Status exhaustion must not consume job capacity.");
  } finally { full.close(); }
  const legacy = new DatabaseSync(":memory:");
  try {
    initialiseFixedRequestBudget(legacy);
    legacy.exec(`INSERT INTO autopilot_fixed_requests VALUES ('legacy', 'legacy', 'status', ${now}, 1, 300000, 1, 10000, 1000)`);
    assert.equal(reserveFixedRequest(legacy, "snapshot", "new-status"), false, "Old status usage must not be forgotten after an upgrade.");
    assert.equal(reserveFixedRequest(legacy, "owner-authorization", "separate-job"), true, "Legacy status must not consume the job allowance.");
    now += 33 * 24 * 60 * 60_000;
    assert.equal(reserveFixedRequest(legacy, "snapshot", "new-status"), true);
    now += 61_000;
    assert.equal(reserveFixedRequest(legacy, "snapshot", "new-status"), false, "A stale snapshot must not be retried.");
  } finally { legacy.close(); }
  const malformed = new DatabaseSync(":memory:");
  try {
    malformed.exec("CREATE TABLE autopilot_snapshot_requests (reservation_id TEXT, snapshot_id TEXT, reserved_at INTEGER, attempt INTEGER)");
    assert.throws(() => initialiseFixedRequestBudget(malformed), /Unexpected snapshot budget schema/, "A missing retry constraint must fail closed.");
  } finally { malformed.close(); }
  const badIndex = new DatabaseSync(":memory:");
  try {
    initialiseFixedRequestBudget(badIndex);
    badIndex.exec("DROP INDEX autopilot_snapshot_requests_minute");
    badIndex.exec("CREATE INDEX autopilot_snapshot_requests_minute ON autopilot_snapshot_requests(reserved_at)");
    assert.throws(() => initialiseFixedRequestBudget(badIndex), /Unexpected snapshot budget schema/, "A weakened rate index must fail closed.");
  } finally { badIndex.close(); }
} finally { Date.now = oldClock; db.close(); }
console.log("Fixed Cloudflare request reservation checks passed; no network requests were made.");
