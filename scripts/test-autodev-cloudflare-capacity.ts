import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { AUTOPILOT_JOB_CAPACITY, AUTOPILOT_MONTHLY_CAPACITY, DZN_SITE_MARGIN,
  initialiseCloudflareReservations, reserveCloudflareCapacity, type Capacity, type UsageObservation } from "./autodev/cloudflare-capacity-reservations";

const { DatabaseSync } = createRequire(`${process.cwd()}/package.json`)("node:sqlite") as {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void;
    prepare(sql: string): { run(...params: string[]): unknown; get(...params: string[]): Record<string, unknown> | undefined; all(...params: string[]): Record<string, unknown>[] };
    close(): void;
  };
};
const db = new DatabaseSync(":memory:");
initialiseCloudflareReservations(db);
const now = Date.parse("2026-12-23T12:00:00.000Z");
const originalClock = Date.now;
Date.now = () => now;
const observation: UsageObservation = { periodStart: "2026-12-21T00:00:00.000Z", periodEnd: "2027-01-21T00:00:00.000Z",
  observedAt: "2026-12-23T11:59:59.000Z", completeThrough: "2026-12-23T11:59:58.000Z", coverage: "complete",
  requests: 1_000, cpuMs: 1_000, rowsRead: 1_000, rowsWritten: 1_000 };
const unit: Capacity = { requests: 1, cpuMs: 100, d1Queries: 1, rowsRead: 10, rowsWritten: 1 };
const reserve = (reservationId: string, jobId: string, upperBound: Capacity = unit, seen: UsageObservation = observation) =>
  reserveCloudflareCapacity(db, { reservationId, jobId, upperBound, observation: seen });

assert.equal(reserve("one", "job-a"), true);
assert.equal(reserve("one", "job-a"), false, "duplicate requests cannot reserve twice");
assert.equal(reserve("stale", "job-b", unit, { ...observation, observedAt: "2026-12-23T11:00:00.000Z" }), false);
assert.equal(reserve("stale-data", "job-b", unit, { ...observation, completeThrough: "2026-12-23T11:00:00.000Z" }), false);
assert.equal(reserve("sampled", "job-b", unit, { ...observation, coverage: "sampled" }), false);
assert.equal(reserve("unknown", "job-b", unit, { ...observation, coverage: "unknown" }), false);
assert.equal(reserve("future-coverage", "job-b", unit, { ...observation, completeThrough: "2026-12-23T12:00:00.000Z" }), false);
assert.equal(reserve("future", "job-b", unit, { ...observation, observedAt: "2026-12-23T12:00:01.000Z" }), false);
assert.equal(reserve("regressed", "job-b", unit, { ...observation, requests: 999 }), false);
assert.equal(reserve("bad-bound", "job-b", { ...unit, requests: -1 }), false);
assert.equal(reserve("bad-queries", "job-b", { ...unit, d1Queries: 0 }), false);
assert.equal(reserve("too-big", "job-b", { ...unit, requests: AUTOPILOT_JOB_CAPACITY.requests + 1 }), false);
assert.equal(reserve("job-limit", "job-a", { ...unit, requests: AUTOPILOT_JOB_CAPACITY.requests }), false);
assert.equal(reserve("site-margin", "job-b", unit, { ...observation, requests: 10_000_000 - DZN_SITE_MARGIN.requests }), false);
assert.equal(reserve("site-cpu", "job-b", unit, { ...observation, cpuMs: 30_000_000 - DZN_SITE_MARGIN.cpuMs }), false);
assert.equal(reserve("site-reads", "job-b", unit, { ...observation, rowsRead: 25_000_000_000 - DZN_SITE_MARGIN.rowsRead }), false);
assert.equal(reserve("site-writes", "job-b", unit, { ...observation, rowsWritten: 50_000_000 - DZN_SITE_MARGIN.rowsWritten }), false);
Date.now = () => Date.parse("2027-01-21T00:00:00.000Z") - 1_000;
assert.equal(reserve("near-rollover", "job-b", unit, { ...observation, observedAt: "2027-01-20T23:59:59.000Z",
  completeThrough: "2027-01-20T23:59:58.000Z" }), false);
Date.now = () => now;
assert.equal(reserve("overlap", "job-b", unit, { ...observation, periodStart: "2026-12-22T00:00:00.000Z", periodEnd: "2027-01-22T00:00:00.000Z" }), false);

// Reserve all remaining monthly CPU in two jobs and prove the next job stops.
const half = AUTOPILOT_JOB_CAPACITY.cpuMs;
assert.equal(reserve("cpu-a", "cpu-a", { ...unit, cpuMs: half }), true);
assert.equal(reserve("cpu-b", "cpu-b", { ...unit, cpuMs: half }), false);
assert.equal(reserve("cpu-b-adjusted", "cpu-b", { ...unit, cpuMs: AUTOPILOT_MONTHLY_CAPACITY.cpuMs - half - 100 }), true);
assert.equal(reserve("cpu-exhausted", "cpu-c", unit), false);

const count = db.prepare("SELECT count(*) AS n FROM autopilot_cloudflare_reservations").get();
assert.equal(count?.n, 3, "denied reservations do not change the durable ledger");
Date.now = () => Date.parse("2027-01-22T12:00:00.000Z");
const nextCycle: UsageObservation = { ...observation, periodStart: "2027-01-21T00:00:00.000Z",
  periodEnd: "2027-02-21T00:00:00.000Z", observedAt: "2027-01-22T11:59:59.000Z", completeThrough: "2027-01-22T11:59:58.000Z" };
assert.equal(reserve("next-same-job", "job-a", { ...unit, requests: AUTOPILOT_JOB_CAPACITY.requests }, nextCycle), false,
  "A new billing cycle cannot reset a job's individual limit.");
assert.equal(reserve("next-other-job", "new-job", { ...unit, requests: AUTOPILOT_JOB_CAPACITY.requests }, nextCycle), true);
Date.now = () => now;
assert.equal(reserve("clock-rollback", "clock-job"), false,
  "A host clock moved behind an existing reservation cannot reset usage limits.");
db.close();

for (const key of ["requests", "cpuMs", "d1Queries", "rowsRead", "rowsWritten"] as const) {
  const isolated = new DatabaseSync(":memory:");
  initialiseCloudflareReservations(isolated);
  const oneJob: Capacity = { requests: key === "requests" ? AUTOPILOT_JOB_CAPACITY.requests : 1,
    cpuMs: key === "cpuMs" ? AUTOPILOT_JOB_CAPACITY.cpuMs : 0,
    d1Queries: key === "d1Queries" ? AUTOPILOT_JOB_CAPACITY.d1Queries : key === "rowsRead" || key === "rowsWritten" ? 1 : 0,
    rowsRead: key === "rowsRead" ? AUTOPILOT_JOB_CAPACITY.rowsRead : 0,
    rowsWritten: key === "rowsWritten" ? AUTOPILOT_JOB_CAPACITY.rowsWritten : 0 };
  const jobCount = AUTOPILOT_MONTHLY_CAPACITY[key] / AUTOPILOT_JOB_CAPACITY[key];
  for (let i = 0; i < jobCount; i++) {
    assert.equal(reserveCloudflareCapacity(isolated, { reservationId: `${key}-${i}`, jobId: `job-${i}`,
      upperBound: oneJob, observation }), true, `${key} reservation ${i}`);
  }
  assert.equal(reserveCloudflareCapacity(isolated, { reservationId: `${key}-overflow`, jobId: "overflow",
    upperBound: oneJob, observation }), false, `${key} monthly cap`);
  isolated.close();
}
Date.now = originalClock;
console.log("Cloudflare capacity reservation exhaustion checks passed; no production requests were made.");
