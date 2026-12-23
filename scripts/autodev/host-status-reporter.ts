import type { AutopilotComponent, AutopilotReportState } from "../../lib/autopilot-status";
import { randomUUID } from "node:crypto";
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
