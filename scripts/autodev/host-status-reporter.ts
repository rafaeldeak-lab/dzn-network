import type { AutopilotComponent, AutopilotReportState } from "../../lib/autopilot-status";
import { createHash, randomUUID } from "node:crypto";
import { AUTOPILOT_STATUS_STALE_MS } from "../../lib/autopilot-status";
import { reserveProtectedRequest } from "./protected-request-guard";

// This is host-only telemetry. Possession of the component credential cannot
// authorise work or release, and a heartbeat is not a security attestation.
// Callers must measure their real component state; never pass task input here.
export async function reportHostStatus(component: AutopilotComponent, state: AutopilotReportState, secret: string, protectedStore?: unknown): Promise<boolean> {
  if (!(component === "runner" || component === "watchdog")
    || !(state === "ready" || state === "active" || state === "blocked")
    || typeof secret !== "string" || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return false;
  // Background telemetry is not a task; every attempt receives its own ID,
  // while the rolling host budget still applies to all telemetry and jobs.
  if (!reserveProtectedRequest(protectedStore, "status", `status:${randomUUID()}`)) return false;
  try {
    const response = await fetch("https://dayz-network.com/api/owner/autopilot-status", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}`, "x-dzn-autopilot-component": component },
      body: JSON.stringify({ state }),
    });
    return response.status === 200;
  } catch { return false; }
}

/**
 * Only the runner's authenticated local broker may supply these observations.
 * A protected store and an enabled spending gate are mandatory. Identical
 * payloads have one stable reservation identity, so the ledger permits at most
 * one retry even across process restarts. A blocked observation never asserts
 * readiness or grants work or publishing privileges.
 */
export async function reportHostSnapshot(observations: { runner: string | null; watchdog: string | null },
  secret: string, protectedStore?: unknown, probe?: { baseSha: string; headSha: string; secret: string; record: (available: boolean) => void }): Promise<boolean> {
  try {
    if (!observations || typeof observations !== "object" || Array.isArray(observations)
      || Object.keys(observations).length !== 2 || !("runner" in observations) || !("watchdog" in observations)
      || typeof secret !== "string" || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return false;
    const now = Date.now();
    function report(value: unknown): { state: "blocked"; observedAt: string } | null | undefined {
      if (value === null) return null;
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return undefined;
      const time = Date.parse(value);
      if (!Number.isFinite(time) || new Date(time).toISOString() !== value || time > now
        || now - time >= AUTOPILOT_STATUS_STALE_MS) return undefined;
      return { state: "blocked", observedAt: value };
    }
    const runner = report(observations.runner), watchdog = report(observations.watchdog);
    if (runner === undefined || watchdog === undefined || (!runner && !watchdog)) return false;
    if (probe && (!/^[a-f0-9]{40}$/.test(probe.baseSha) || !/^[a-f0-9]{40}$/.test(probe.headSha)
      || probe.baseSha === probe.headSha || !/^[A-Za-z0-9_-]{32,256}$/.test(probe.secret) || probe.secret === secret)) return false;
    const body = JSON.stringify(probe ? { runner, watchdog, candidate: { baseSha: probe.baseSha, headSha: probe.headSha } } : { runner, watchdog });
    const snapshotId = `snapshot:${createHash("sha256").update(body, "utf8").digest("hex")}`;
    if (!reserveProtectedRequest(protectedStore, "snapshot", snapshotId)) return false;
    const response = await fetch("https://dayz-network.com/api/owner/autopilot-snapshot", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}`, ...(probe ? { "x-dzn-owner-consumer": probe.secret } : {}) }, body,
    });
    if (response.status !== 200) return false;
    if (probe) {
      const length = response.headers.get("content-length");
      if (length !== null && (!/^\d{1,3}$/.test(length) || Number(length) > 256)) return false;
      if (!response.body) return false;
      const reader = response.body.getReader(), chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          total += part.value.byteLength;
          if (total > 256) return false;
          chunks.push(part.value);
        }
      } finally { await reader.cancel().catch(() => undefined); }
      const bytes = new Uint8Array(total); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      const result = value as Record<string, unknown>;
      if (Object.keys(result).sort().join(",") !== "ok,ownerDecisionAvailable" || result.ok !== true || typeof result.ownerDecisionAvailable !== "boolean") return false;
      probe.record(result.ownerDecisionAvailable);
    }
    return true;
  } catch { return false; }
}
