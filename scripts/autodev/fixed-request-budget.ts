import { randomUUID } from "node:crypto";
import { AUTOPILOT_STATUS_STALE_MS } from "../../lib/autopilot-status";
import { protectedStatusReportingPermitted } from "./protected-status-permit";

type Database = { exec(sql: string): void; prepare(sql: string): {
  run(...params: string[]): unknown; all(...params: string[]): Record<string, unknown>[];
} };
export type FixedRequestKind = "status" | "snapshot" | "owner-authorization" | "owner-lookup";

// These are reservations, not measurements of actual remote execution. The
// remote runtime and schema must enforce and prove the bounds before use.
// Each attempt consumes a reservation even if the network fails.
const LIMITS = Object.freeze({ requests: 2_000, cpuMs: 6_000_000, queries: 2_000, rowsRead: 1_000_000, rowsWritten: 100_000 });
const PER_JOB = Object.freeze({ requests: 20, cpuMs: 3_000_000, queries: 20, rowsRead: 10_000, rowsWritten: 1_000 });
const WEIGHTS = Object.freeze({
  status: Object.freeze({ requests: 1, cpuMs: 300_000, queries: 1, rowsRead: 10_000, rowsWritten: 1_000 }),
  // Retain old weights to validate pre-existing journal entries. New combined
  // snapshots use the separate status journal below.
  snapshot: Object.freeze({ requests: 1, cpuMs: 300_000, queries: 1, rowsRead: 10_000, rowsWritten: 1_000 }),
  "owner-authorization": Object.freeze({ requests: 1, cpuMs: 300_000, queries: 2, rowsRead: 10_000, rowsWritten: 1_000 }),
  // Planning weight for an indexed, read-only lookup; not a provider limit.
  "owner-lookup": Object.freeze({ requests: 1, cpuMs: 5_000, queries: 1, rowsRead: 2, rowsWritten: 0 }),
});
const WINDOW_MS = 32 * 24 * 60 * 60 * 1_000;
export const HEARTBEAT_INTERVAL_MS = AUTOPILOT_STATUS_STALE_MS / 2;
// Planning figures only: local workerd CPU profiles averaged about 2.2 ms over
// 500 snapshots, and local D1 statements reported at most 6 reads/4 writes.
// These margins are not provider-enforced limits or account-wide headroom.
// A candidate probe adds an indexed read to some snapshots. The CPU figure
// above was measured for status only, not this new query. These are planning
// weights, not enforced provider-side CPU or D1 limits.
const SNAPSHOT_PLAN = Object.freeze({ cpuMs: 25, rowsRead: 14, rowsWritten: 8, queries: 2 });
const SNAPSHOT_REGULAR = 46_080;
const SNAPSHOT_RETRIES = 4_608; // 10% of the planned 32-day cadence.
const SNAPSHOT_TOTAL = SNAPSHOT_REGULAR + SNAPSHOT_RETRIES;
const SNAPSHOT_TABLE = `CREATE TABLE IF NOT EXISTS autopilot_snapshot_requests (
  reservation_id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL,
  reserved_at INTEGER NOT NULL CHECK(reserved_at >= 0),
  attempt INTEGER NOT NULL CHECK(attempt IN (1, 2)),
  UNIQUE(snapshot_id, attempt))`;
const SNAPSHOT_TIME_INDEX = "CREATE INDEX IF NOT EXISTS autopilot_snapshot_requests_time ON autopilot_snapshot_requests(reserved_at)";
const SNAPSHOT_MINUTE_INDEX = "CREATE UNIQUE INDEX IF NOT EXISTS autopilot_snapshot_requests_minute ON autopilot_snapshot_requests((reserved_at / 60000)) WHERE attempt = 1";
const OFFLINE_DISPATCH_TABLE = `CREATE TABLE IF NOT EXISTS autopilot_offline_dispatches (
  authority_id TEXT NOT NULL, task_id TEXT NOT NULL, reserved_at INTEGER NOT NULL CHECK(reserved_at >= 0),
  PRIMARY KEY(authority_id, task_id))`;
const KEYS = ["requests", "cpuMs", "queries", "rowsRead", "rowsWritten"] as const;
type Counts = Record<(typeof KEYS)[number], number>;
const JOB = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** Capacity planning does not establish Cloudflare billing headroom. */
export function heartbeatBudgetReadiness() {
  const required = { requests: SNAPSHOT_TOTAL, cpuMs: SNAPSHOT_TOTAL * SNAPSHOT_PLAN.cpuMs,
    queries: SNAPSHOT_TOTAL * SNAPSHOT_PLAN.queries, rowsRead: SNAPSHOT_TOTAL * SNAPSHOT_PLAN.rowsRead,
    rowsWritten: SNAPSHOT_TOTAL * SNAPSHOT_PLAN.rowsWritten };
  return Object.freeze({ intervalMs: HEARTBEAT_INTERVAL_MS, requests: SNAPSHOT_REGULAR,
    retryAllowance: SNAPSHOT_RETRIES, required: Object.freeze(required),
    adequate: HEARTBEAT_INTERVAL_MS === 60_000 && SNAPSHOT_REGULAR === Math.ceil(WINDOW_MS / HEARTBEAT_INTERVAL_MS),
    // This protected local permission is not a provider-side cost guarantee.
    // It is absent until the installed host is deliberately enabled.
    networkEnabled: protectedStatusReportingPermitted() });
}

export function initialiseFixedRequestBudget(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS autopilot_fixed_requests (
    reservation_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, kind TEXT NOT NULL,
    reserved_at INTEGER NOT NULL, requests INTEGER NOT NULL, cpu_ms INTEGER NOT NULL,
    queries INTEGER NOT NULL, rows_read INTEGER NOT NULL, rows_written INTEGER NOT NULL)`);
  db.exec(SNAPSHOT_TABLE);
  db.exec(SNAPSHOT_TIME_INDEX);
  db.exec(SNAPSHOT_MINUTE_INDEX);
  db.exec(OFFLINE_DISPATCH_TABLE);
  const normalise = (sql: string) => sql.replace(/\bIF NOT EXISTS\b/i, "").replace(/\s+/g, " ").trim().toLowerCase();
  for (const [name, expected] of [["autopilot_snapshot_requests", SNAPSHOT_TABLE],
    ["autopilot_snapshot_requests_time", SNAPSHOT_TIME_INDEX], ["autopilot_snapshot_requests_minute", SNAPSHOT_MINUTE_INDEX],
    ["autopilot_offline_dispatches", OFFLINE_DISPATCH_TABLE]]) {
    const actual = db.prepare("SELECT sql FROM sqlite_master WHERE name = ?").all(name)[0]?.sql;
    if (typeof actual !== "string" || normalise(actual) !== normalise(expected)) throw new Error("Unexpected snapshot budget schema");
  }
}

/** At most one attempt per task and 20 offline starts in any 32-day period.
 * This is a local start limit, not a Cloudflare or billing guarantee. */
export function reserveOfflineDispatch(db: Database, authorityId: string, taskId: string): boolean {
  try {
    if (![authorityId, taskId].every((id) => typeof id === "string" && id.length > 0 && id.length <= 200 && !/[\x00-\x1f]/.test(id))) return false;
    const now = Date.now();
    if (!Number.isSafeInteger(now) || now < 0) return false;
    db.exec("BEGIN IMMEDIATE");
    try {
      const invalid = db.prepare(`SELECT COUNT(*) AS count FROM autopilot_offline_dispatches
        WHERE typeof(authority_id) <> 'text' OR length(authority_id) < 1 OR length(authority_id) > 200
        OR typeof(task_id) <> 'text' OR length(task_id) < 1 OR length(task_id) > 200
        OR typeof(reserved_at) <> 'integer' OR reserved_at < 0 OR reserved_at > ?`).all(String(now))[0]?.count;
      const count = db.prepare("SELECT COUNT(*) AS count FROM autopilot_offline_dispatches WHERE reserved_at > ?").all(String(now - WINDOW_MS))[0]?.count;
      if (invalid !== 0 || typeof count !== "number" || !Number.isSafeInteger(count) || count >= 20) throw new Error("offline budget unavailable");
      db.prepare("INSERT INTO autopilot_offline_dispatches (authority_id, task_id, reserved_at) VALUES (?, ?, ?)")
        .run(authorityId, taskId, String(now));
      db.exec("COMMIT");
      return true;
    } catch { db.exec("ROLLBACK"); return false; }
  } catch { return false; }
}

/** Check a previously reserved local start without creating another start.
 * This is not a Cloudflare usage or billing assertion. */
export function hasCurrentOfflineDispatch(db: Database, authorityId: string, taskId: string): boolean {
  try {
    if (![authorityId, taskId].every((id) => typeof id === "string" && id.length > 0 && id.length <= 200 && !/[\x00-\x1f]/.test(id))) return false;
    const now = Date.now();
    if (!Number.isSafeInteger(now) || now < 0) return false;
    const invalid = db.prepare(`SELECT COUNT(*) AS count FROM autopilot_offline_dispatches
      WHERE typeof(authority_id) <> 'text' OR length(authority_id) < 1 OR length(authority_id) > 200
      OR typeof(task_id) <> 'text' OR length(task_id) < 1 OR length(task_id) > 200
      OR typeof(reserved_at) <> 'integer' OR reserved_at < 0 OR reserved_at > ?`).all(String(now))[0]?.count;
    const count = db.prepare("SELECT COUNT(*) AS count FROM autopilot_offline_dispatches WHERE reserved_at > ?").all(String(now - WINDOW_MS))[0]?.count;
    const rows = db.prepare("SELECT reserved_at FROM autopilot_offline_dispatches WHERE authority_id = ? AND task_id = ?").all(authorityId, taskId);
    const reserved = rows[0]?.reserved_at;
    return invalid === 0 && typeof count === "number" && Number.isSafeInteger(count) && count > 0 && count <= 20
      && rows.length === 1 && typeof reserved === "number" && Number.isSafeInteger(reserved)
      && reserved <= now && now - reserved <= 300_000;
  } catch { return false; }
}

// Separate durable status ledger: each unique snapshot can be attempted once
// and retried once; failed or uncertain network attempts remain reserved.
function reserveSnapshot(db: Database, snapshotId: string): boolean {
  try {
    const now = Date.now();
    if (!Number.isSafeInteger(now) || now < 0) return false;
    db.exec("BEGIN IMMEDIATE");
    try {
      // An older version may already have sent component reports. Do not reset
      // their allowance when introducing the separate snapshot journal.
      const legacy = db.prepare("SELECT COUNT(*) AS count FROM autopilot_fixed_requests WHERE kind IN ('status', 'snapshot') AND reserved_at > ?").all(String(now - WINDOW_MS))[0]?.count;
      if (typeof legacy !== "number" || legacy !== 0) throw new Error("legacy status accounting requires reconciliation");
      const latest = db.prepare("SELECT MAX(reserved_at) AS latest FROM autopilot_snapshot_requests").all()[0]?.latest;
      if (latest !== null && (typeof latest !== "number" || !Number.isSafeInteger(latest) || latest > now)) throw new Error("invalid snapshot clock");
      const previous = db.prepare("SELECT attempt, reserved_at FROM autopilot_snapshot_requests WHERE snapshot_id = ? ORDER BY attempt").all(snapshotId);
      if (previous.length > 1 || (previous.length === 1 && (previous[0]?.attempt !== 1
        || typeof previous[0]?.reserved_at !== "number" || now - previous[0].reserved_at > HEARTBEAT_INTERVAL_MS))) throw new Error("snapshot retries exhausted");
      const attempt = previous.length + 1;
      const totals = db.prepare("SELECT COUNT(*) AS attempts, COALESCE(SUM(CASE WHEN attempt = 2 THEN 1 ELSE 0 END), 0) AS retries FROM autopilot_snapshot_requests WHERE reserved_at > ?").all(String(now - WINDOW_MS))[0];
      if (!totals || typeof totals.attempts !== "number" || !Number.isSafeInteger(totals.attempts)
        || typeof totals.retries !== "number" || !Number.isSafeInteger(totals.retries)
        || totals.attempts >= SNAPSHOT_TOTAL || (attempt === 1 && totals.attempts - totals.retries >= SNAPSHOT_REGULAR)
        || (attempt === 2 && totals.retries >= SNAPSHOT_RETRIES)) throw new Error("snapshot budget exhausted");
      db.prepare("INSERT INTO autopilot_snapshot_requests (reservation_id, snapshot_id, reserved_at, attempt) VALUES (?, ?, ?, ?)")
        .run(randomUUID(), snapshotId, String(now), String(attempt));
      db.exec("COMMIT");
      return true;
    } catch { db.exec("ROLLBACK"); return false; }
  } catch { return false; }
}

/** Reserve fixed host-defined weights atomically; no caller can set a limit. */
export function reserveFixedRequest(db: Database, kind: FixedRequestKind, jobId: string): boolean {
  try {
    if (!Object.prototype.hasOwnProperty.call(WEIGHTS, kind) || typeof jobId !== "string" || !JOB.test(jobId)) return false;
    if (kind === "snapshot") return reserveSnapshot(db, jobId);
    // The separate component endpoint is retired from background reporting;
    // both components must use a single combined snapshot.
    if (kind === "status") return false;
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
          if ((row.kind === "owner-authorization" || row.kind === "owner-lookup") && recorded > now - WINDOW_MS) rolling[key] += amount[key];
          if (row.kind === kind && row.job_id === jobId && (kind !== "owner-lookup" || recorded > now - WINDOW_MS)) job[key] += amount[key];
          if (!Number.isSafeInteger(rolling[key]) || !Number.isSafeInteger(job[key])) throw new Error("budget overflow");
        }
        // Decisions expire after 15 minutes; poll at most every five minutes
        // so an approved decision has time to be consumed before it expires.
        if (kind === "owner-lookup" && row.kind === kind && row.job_id === jobId && now - recorded < 5 * 60_000) {
          throw new Error("owner lookup is rate limited");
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
