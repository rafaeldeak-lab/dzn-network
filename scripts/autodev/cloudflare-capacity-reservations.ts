/**
 * Conservative host-side reservations, not a Cloudflare billing control.
 * A reservation is never refunded, including after a timeout or crash. The
 * caller must obtain the observation from an authenticated provider and must
 * enforce the reserved upper bounds on every actual request. Until both are
 * connected, this ledger does not authorize a service, heartbeat or job.
 */
type Statement = {
  run(...params: string[]): unknown;
  get(...params: string[]): Record<string, unknown> | undefined;
  all(...params: string[]): Record<string, unknown>[];
};
type Database = { exec(sql: string): void; prepare(sql: string): Statement };
export type Capacity = Readonly<{ requests: number; cpuMs: number; d1Queries: number; rowsRead: number; rowsWritten: number }>;
export type UsageObservation = Readonly<{
  periodStart: string; periodEnd: string; observedAt: string; completeThrough: string;
  coverage: "complete" | "sampled" | "unknown";
  requests: number; cpuMs: number; rowsRead: number; rowsWritten: number;
}>;

// Workers Paid included allowance and a deliberately conservative slice for
// this host. D1 queries have an additional local cap; they are not a separate
// Cloudflare included-billing metric. Review plan/pricing before activation.
export const AUTOPILOT_MONTHLY_CAPACITY: Capacity = Object.freeze({ requests: 2_000, cpuMs: 6_000_000, d1Queries: 2_000, rowsRead: 1_000_000, rowsWritten: 100_000 });
export const AUTOPILOT_JOB_CAPACITY: Capacity = Object.freeze({ requests: 20, cpuMs: 3_000_000, d1Queries: 20, rowsRead: 10_000, rowsWritten: 1_000 });
export const DZN_SITE_MARGIN = Object.freeze({ requests: 2_000_000, cpuMs: 6_000_000, rowsRead: 5_000_000_000, rowsWritten: 10_000_000 });
const INCLUDED = Object.freeze({ requests: 10_000_000, cpuMs: 30_000_000, rowsRead: 25_000_000_000, rowsWritten: 50_000_000 });
const KEYS = ["requests", "cpuMs", "d1Queries", "rowsRead", "rowsWritten"] as const;
const ACCOUNT_KEYS = ["requests", "cpuMs", "rowsRead", "rowsWritten"] as const;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const MAX_OBSERVATION_AGE_MS = 5 * 60_000;
// Avoid carrying an in-flight request across a billing-cycle rollover.
const END_MARGIN_MS = 15 * 60_000;

export function initialiseCloudflareReservations(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS autopilot_cloudflare_reservations (
    reservation_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, period_start TEXT NOT NULL, period_end TEXT NOT NULL,
    requests INTEGER NOT NULL, cpu_ms INTEGER NOT NULL, d1_queries INTEGER NOT NULL,
    rows_read INTEGER NOT NULL, rows_written INTEGER NOT NULL, reserved_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS autopilot_cloudflare_period ON autopilot_cloudflare_reservations(period_start, period_end, job_id);
    CREATE TABLE IF NOT EXISTS autopilot_cloudflare_observations (
      period_start TEXT PRIMARY KEY, period_end TEXT NOT NULL, observed_at TEXT NOT NULL,
      requests INTEGER NOT NULL, cpu_ms INTEGER NOT NULL, rows_read INTEGER NOT NULL, rows_written INTEGER NOT NULL);`);
}

function canonical(value: unknown): number {
  if (typeof value !== "string") return NaN;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value ? timestamp : NaN;
}
function count(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function add(a: number, b: number): number {
  const value = a + b;
  if (!Number.isSafeInteger(value)) throw new Error("capacity overflow");
  return value;
}

/**
 * Atomically reserve before a future operation; never release reservations.
 * The caller must not treat success as evidence of authenticated usage, an OS
 * boundary, or enforcement by Cloudflare. Unknown data and failures deny.
 */
export function reserveCloudflareCapacity(db: Database, input: {
  reservationId: string; jobId: string; upperBound: Capacity; observation: UsageObservation;
}): boolean {
  try {
    const { reservationId, jobId, upperBound, observation } = input;
    const now = Date.now();
    if (!ID.test(reservationId) || !ID.test(jobId) || !Number.isSafeInteger(now) || !upperBound || !observation
      || KEYS.some((key) => !count(upperBound[key])) || upperBound.requests < 1
      || (upperBound.d1Queries === 0 && (upperBound.rowsRead !== 0 || upperBound.rowsWritten !== 0))
      || ACCOUNT_KEYS.some((key) => !count(observation[key]))) return false;
    const start = canonical(observation.periodStart), end = canonical(observation.periodEnd), observed = canonical(observation.observedAt);
    const completeThrough = canonical(observation.completeThrough);
    // Fetch time alone is not evidence of freshness. A future adapter must
    // prove complete, unsampled coverage through this timestamp; an assertion
    // from an arbitrary caller still does not constitute such proof.
    if (observation.coverage !== "complete" || ![start, end, observed, completeThrough].every(Number.isFinite)
      || completeThrough < start || completeThrough > observed || now - completeThrough > MAX_OBSERVATION_AGE_MS
      || start > now || now >= end - END_MARGIN_MS
      || observed < start || observed > now || now - observed > MAX_OBSERVATION_AGE_MS
      || end - start < 27 * 86_400_000 || end - start > 32 * 86_400_000) return false;

    db.exec("BEGIN IMMEDIATE");
    try {
      const previous = db.prepare("SELECT * FROM autopilot_cloudflare_observations WHERE period_start = ?").get(observation.periodStart);
      if (previous) {
        const previousObserved = canonical(previous.observed_at);
        const previousCounts = { requests: previous.requests, cpuMs: previous.cpu_ms, rowsRead: previous.rows_read, rowsWritten: previous.rows_written };
        if (previous.period_end !== observation.periodEnd || !Number.isFinite(previousObserved) || previousObserved > observed
          || ACCOUNT_KEYS.some((key) => !count(previousCounts[key]) || observation[key] < (previousCounts[key] as number))) {
          throw new Error("usage observation regressed");
        }
      }
      const rows = db.prepare(`SELECT reservation_id, job_id, period_start, period_end, requests, cpu_ms, d1_queries, rows_read, rows_written, reserved_at
        FROM autopilot_cloudflare_reservations`).all();
      let monthly: Capacity = { requests: 0, cpuMs: 0, d1Queries: 0, rowsRead: 0, rowsWritten: 0 };
      let job: Capacity = { ...monthly };
      for (const row of rows) {
        const rowStart = canonical(row.period_start), rowEnd = canonical(row.period_end), reservedAt = canonical(row.reserved_at);
        const amount = { requests: row.requests, cpuMs: row.cpu_ms, d1Queries: row.d1_queries, rowsRead: row.rows_read, rowsWritten: row.rows_written };
        // A moved-back host clock must not make a later cycle or reservation
        // disappear from accounting. Deny until the clock is trustworthy.
        if (!Number.isFinite(rowStart) || !Number.isFinite(rowEnd) || rowEnd <= rowStart || !Number.isFinite(reservedAt)
          || reservedAt < rowStart || reservedAt >= rowEnd || reservedAt > now
          || typeof row.job_id !== "string" || !ID.test(row.job_id) || typeof row.reservation_id !== "string" || !ID.test(row.reservation_id)
          || KEYS.some((key) => !count(amount[key])) || row.reservation_id === reservationId) throw new Error("invalid reservation journal");
        // Overlapping differently labelled periods could otherwise reset limits.
        if (rowStart < end && rowEnd > start && (rowStart !== start || rowEnd !== end)) throw new Error("overlapping billing periods");
        const safe = amount as Capacity;
        // A job does not gain a fresh per-job allowance at a cycle rollover.
        if (row.job_id === jobId) job = Object.fromEntries(KEYS.map((key) => [key, add(job[key], safe[key])])) as Capacity;
        if (rowStart === start && rowEnd === end) monthly = Object.fromEntries(KEYS.map((key) => [key, add(monthly[key], safe[key])])) as Capacity;
      }
      for (const key of KEYS) {
        if (add(monthly[key], upperBound[key]) > AUTOPILOT_MONTHLY_CAPACITY[key]
          || add(job[key], upperBound[key]) > AUTOPILOT_JOB_CAPACITY[key]) throw new Error("autopilot capacity exhausted");
      }
      // Count outstanding reservations in addition to the observed account
      // total even if the provider already included them. This double-counting
      // intentionally leaves more, not less, capacity for the live website.
      for (const key of ACCOUNT_KEYS) {
        if (add(add(add(observation[key], monthly[key]), upperBound[key]), DZN_SITE_MARGIN[key]) > INCLUDED[key]) {
          throw new Error("account capacity or website margin exhausted");
        }
      }
      db.prepare(`INSERT INTO autopilot_cloudflare_reservations
        (reservation_id, job_id, period_start, period_end, requests, cpu_ms, d1_queries, rows_read, rows_written, reserved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(reservationId, jobId, observation.periodStart, observation.periodEnd,
        String(upperBound.requests), String(upperBound.cpuMs), String(upperBound.d1Queries), String(upperBound.rowsRead),
        String(upperBound.rowsWritten), new Date(now).toISOString());
      db.prepare(`INSERT INTO autopilot_cloudflare_observations
        (period_start, period_end, observed_at, requests, cpu_ms, rows_read, rows_written) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(period_start) DO UPDATE SET period_end=excluded.period_end, observed_at=excluded.observed_at,
        requests=excluded.requests, cpu_ms=excluded.cpu_ms, rows_read=excluded.rows_read, rows_written=excluded.rows_written`)
        .run(observation.periodStart, observation.periodEnd, observation.observedAt, String(observation.requests),
          String(observation.cpuMs), String(observation.rowsRead), String(observation.rowsWritten));
      db.exec("COMMIT");
      return true;
    } catch { db.exec("ROLLBACK"); return false; }
  } catch { return false; }
}
