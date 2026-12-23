export type AutopilotComponent = "runner" | "watchdog";
export type AutopilotReportState = "ready" | "active" | "blocked";
export type AutopilotReport = { state: AutopilotReportState; receivedAt: string };
export type AutopilotStatus = Record<AutopilotComponent, AutopilotReport | null>;
export const AUTOPILOT_STATUS_STALE_MS = 120_000;

export function parseAutopilotStatus(input: unknown): AutopilotStatus | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const data = input as Record<string, unknown>;
  const parse = (value: unknown): AutopilotReport | null | undefined => {
    if (value === null) return null;
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const item = value as Record<string, unknown>;
    if (!(item.state === "ready" || item.state === "active" || item.state === "blocked")
      || typeof item.receivedAt !== "string" || !Number.isFinite(Date.parse(item.receivedAt))) return undefined;
    return { state: item.state, receivedAt: item.receivedAt };
  };
  const runner = parse(data.runner), watchdog = parse(data.watchdog);
  return runner === undefined || watchdog === undefined ? null : { runner, watchdog };
}

/** Status reports are informative, not a release or security attestation. */
export function reportIsFresh(report: AutopilotReport | null, now: number): boolean {
  if (!report || !Number.isFinite(now)) return false;
  const received = Date.parse(report.receivedAt);
  return Number.isFinite(received) && received <= now && now - received <= AUTOPILOT_STATUS_STALE_MS;
}
