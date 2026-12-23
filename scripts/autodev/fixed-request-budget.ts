import { randomUUID } from "node:crypto";
import { AUTOPILOT_STATUS_STALE_MS } from "../../lib/autopilot-status";

type Database = { exec(sql: string): void; prepare(sql: string): {
  run(...params: string[]): unknown; all(...params: string[]): Record<string, unknown>[];
} };
export type FixedRequestKind = "status" | "snapshot" | "owner-authorization";

// These are reservations, not measurements of actual remote execution. The
// remote runtime and schema must enforce and prove the bounds before use.
// Each attempted request is charged permanently, even if the network fails.
const LIMITS = Object.freeze({ requests: 2_000, cpuMs: 6_000_000, queries: 2_000, rowsRead: 1_000_000, rowsWritten: 100_000 });
const PER_JOB = Object.freeze({ requests: 20, cpuMs: 3_000_000, queries: 20, rowsRead: 10_000, rowsWritten: 1_000 });
const WEIGHTS = Object.freeze({
  status: Object.freeze({ requests: 1, cpuMs: 300_000, queries: 1, rowsRead: 10_000, rowsWritten: 1_000 }),
  // Until an endpoint-specific CPU and D1 ceiling is proven, do not replace
  // these conservative weights with the lower local measurement.
  snapshot: Object.freeze({ requests: 1, cpuMs: 300_000, queries: 1, rowsRead: 10_000, rowsWritten: 1_000 }),
  "owner-authorization": Object.freeze({ requests: 1, cpuMs: 300_000, queries: 2, rowsRead: 10_000, rowsWritten: 1_000 }),
});
const WINDOW_MS = 32 * 24 * 60 * 60 * 1_000;
export const HEARTBEAT_INTERVAL_MS = AUTOPILOT_STATUS_STALE_MS / 2;
const KEYS = ["requests", "cpuMs", "queries", "rowsRead", "rowsWritten"] as const;
type Counts = Record<(typeof KEYS)[number], number>;
const JOB = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** No retries are assumed; a real system needs additional capacity for them. */
export function heartbeatBudgetReadiness() {
  // One combined snapshot reports both services, once per interval.
  const requests = Math.ceil(WINDOW_MS / HEARTBEAT_INTERVAL_MS);
  const required = Object.fromEntries(KEYS.map((key) => [key, requests * WEIGHTS.snapshot[key]])) as Counts;
  return Object.freeze({ intervalMs: HEARTBEAT_INTERVAL_MS, requests, required: Object.freeze(required),
    adequate: KEYS.every((key) => required[key] <= LIMITS[key]) });
}

export function initialiseFixedRequestBudget(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS autopilot_fixed_requests (
    reservation_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, kind TEXT NOT NULL,
    reserved_at INTEGER NOT NULL, requests INTEGER NOT NULL, cpu_ms INTEGER NOT NULL,
    queries INTEGER NOT NULL, rows_read INTEGER NOT NULL, rows_written INTEGER NOT NULL)`);
}

/** Reserve fixed host-defined weights atomically; no caller can set a limit. */
export function reserveFixedRequest(db: Database, kind: FixedRequestKind, jobId: string): boolean {
  try {
    if (!Object.prototype.hasOwnProperty.call(WEIGHTS, kind) || typeof jobId !== "string" || !JOB.test(jobId)) return false;
    const now = Date.now(), weight = WEIGHTS[kind];
    if (!Number.isSafeInteger(now)) return false;
    db.exec("BEGIN IMMEDIATE");
    try {
      const rows = db.prepare("SELECT job_id, kind, reserved_at, requests, cpu_ms, queries, rows_read, rows_written FROM autopilot_fixed_requests").all();
      const rolling: Counts = { requests: 0, cpuMs: 0, queries: 0, rowsRead: 0, rowsWritten: 0 };
      const job: Counts = { ...rolling };
      for (const row of rows) {
        const recorded = row.reserved_at;
        const item = { requests: row.requests, cpuMs: row.cpu_ms, queries: row.queries, rowsRead: row.rows_read, rowsWritten: row.rows_written };
        if (typeof recorded !== "number" || !Number.isSafeInteger(recorded) || recorded > now || recorded < 0
          || typeof row.job_id !== "string" || !JOB.test(row.job_id) || typeof row.kind !== "string"
          || !Object.prototype.hasOwnProperty.call(WEIGHTS, row.kind)
          || KEYS.some((key) => typeof item[key] !== "number" || !Number.isSafeInteger(item[key]) || (item[key] as number) < 0)) throw new Error("invalid budget journal");
        const amount = item as Counts;
        const expected = WEIGHTS[row.kind as FixedRequestKind];
        if (KEYS.some((key) => amount[key] !== expected[key])) throw new Error("changed reservation weights");
        for (const key of KEYS) {
          if (recorded > now - WINDOW_MS) rolling[key] += amount[key];
          if (row.job_id === jobId) job[key] += amount[key];
          if (!Number.isSafeInteger(rolling[key]) || !Number.isSafeInteger(job[key])) throw new Error("budget overflow");
        }
      }
      for (const key of KEYS) {
        if (rolling[key] + weight[key] > LIMITS[key] || job[key] + weight[key] > PER_JOB[key]) throw new Error("budget exhausted");
      }
      db.prepare(`INSERT INTO autopilot_fixed_requests
        (reservation_id, job_id, kind, reserved_at, requests, cpu_ms, queries, rows_read, rows_written) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(randomUUID(), jobId, kind, String(now), String(weight.requests), String(weight.cpuMs), String(weight.queries), String(weight.rowsRead), String(weight.rowsWritten));
      db.exec("COMMIT");
      return true;
    } catch { db.exec("ROLLBACK"); return false; }
  } catch { return false; }
}
