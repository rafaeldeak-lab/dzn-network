export type AutopilotAuditRun = {
  id: number;
  status: "queued" | "running" | "completed";
  conclusion: "success" | "failure" | "cancelled" | "other" | null;
  updatedAt: string;
};

/** Parse only the public audit workflow's non-sensitive status fields. */
export function parseAutopilotAuditRun(payload: unknown): AutopilotAuditRun | null {
  if (!payload || typeof payload !== "object") return null;
  const runs = (payload as { workflow_runs?: unknown }).workflow_runs;
  if (!Array.isArray(runs) || !runs[0] || typeof runs[0] !== "object") return null;
  const run = runs[0] as Record<string, unknown>;
  if (!Number.isSafeInteger(run.id) || (run.id as number) < 1 || typeof run.updated_at !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(run.updated_at)
    || !Number.isFinite(Date.parse(run.updated_at))) return null;
  const status = run.status === "completed" ? "completed"
    : run.status === "in_progress" ? "running"
    : ["queued", "waiting", "requested", "pending"].includes(String(run.status)) ? "queued" : null;
  if (!status) return null;
  const conclusion = status !== "completed" ? null
    : run.conclusion === "success" ? "success"
    : run.conclusion === "failure" || run.conclusion === "timed_out" ? "failure"
    : run.conclusion === "cancelled" ? "cancelled" : "other";
  return { id: run.id as number, status, conclusion, updatedAt: run.updated_at };
}

export function auditRunLabel(run: AutopilotAuditRun): string {
  if (run.status === "queued") return "Queued";
  if (run.status === "running") return "Running";
  if (run.conclusion === "success") return "Passed";
  if (run.conclusion === "failure") return "Needs attention";
  if (run.conclusion === "cancelled") return "Cancelled";
  return "Result unavailable";
}

/** The scheduled audit normally runs every six hours; old data is not current health. */
export function isAuditRunStale(run: AutopilotAuditRun, now = Date.now()): boolean {
  const updated = Date.parse(run.updatedAt);
  return !Number.isFinite(now) || !Number.isFinite(updated) || now - updated > 12 * 60 * 60 * 1000 || updated - now > 5 * 60 * 1000;
}
