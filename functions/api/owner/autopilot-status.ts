import { json } from "../../_lib/http";
import { requirePlatformOwner } from "../../_lib/platform-owner";
import type { PagesFunction } from "../../_lib/types";
import type { AutopilotComponent, AutopilotReportState, AutopilotStatus } from "../../../lib/autopilot-status";

// Dedicated per-component credentials must never be reused for other DZN APIs.
function authorised(provided: string | null, expected: string | undefined): boolean {
  if (!expected || expected.length < 32 || expected.length > 256 || !provided || provided.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  return mismatch === 0;
}

// Reject oversize streams before buffering them. Content-Length alone cannot
// bound a chunked request or be trusted as an accurate measurement.
async function readReport(request: Request): Promise<{ state?: unknown } | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d{1,3}$/.test(declared) || Number(declared) > 256)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > 256) { await reader.cancel().catch(() => undefined); return null; }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as { state?: unknown } : null;
  } catch { return null; } finally { reader.releaseLock(); }
}

export const onRequestGet: PagesFunction = async ({ env, request }) => {
  const auth = await requirePlatformOwner(env, request);
  if (!auth.ok) return auth.response;
  try {
    const rows = await env.DB.prepare("SELECT component, state, received_at FROM autopilot_status_reports").all<{ component: string; state: string; received_at: string }>();
    if (!rows.success) throw new Error("status unavailable");
    const status: AutopilotStatus = { runner: null, watchdog: null };
    for (const row of rows.results ?? []) {
      if ((row.component === "runner" || row.component === "watchdog")
        && (row.state === "ready" || row.state === "active" || row.state === "blocked")
        && typeof row.received_at === "string" && Number.isFinite(Date.parse(row.received_at))) {
        status[row.component] = { state: row.state, receivedAt: row.received_at };
      }
    }
    return json(status, { headers: { "cache-control": "private, no-store" } });
  } catch { return json({ error: "status unavailable" }, { status: 503 }); }
};

export const onRequestPost: PagesFunction = async ({ env, request }) => {
  const component = request.headers.get("x-dzn-autopilot-component");
  if (!(component === "runner" || component === "watchdog")) return json({ error: "unauthorized" }, { status: 401 });
  if (!env.DZN_AUTOPILOT_RUNNER_STATUS_SECRET || !env.DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET
    || env.DZN_AUTOPILOT_RUNNER_STATUS_SECRET === env.DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET
    || (env.DZN_AUTOPILOT_BROKER_STATUS_SECRET && (env.DZN_AUTOPILOT_BROKER_STATUS_SECRET === env.DZN_AUTOPILOT_RUNNER_STATUS_SECRET
      || env.DZN_AUTOPILOT_BROKER_STATUS_SECRET === env.DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET))) {
    return json({ error: "unauthorized" }, { status: 401 });
  }
  const expected = component === "runner" ? env.DZN_AUTOPILOT_RUNNER_STATUS_SECRET : env.DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET;
  const token = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1] ?? null;
  if (!authorised(token, expected)) return json({ error: "unauthorized" }, { status: 401 });
  const parsed = await readReport(request);
  if (!parsed) return json({ error: "invalid report" }, { status: 400 });
  const { state } = parsed;
  if (!(state === "ready" || state === "active" || state === "blocked")) return json({ error: "invalid report" }, { status: 400 });
  try {
    const saved = await env.DB.prepare(`INSERT INTO autopilot_status_reports (component, state, received_at) VALUES (?, ?, ?)
      ON CONFLICT(component) DO UPDATE SET state = excluded.state, received_at = excluded.received_at`)
      .bind(component as AutopilotComponent, state as AutopilotReportState, new Date().toISOString()).run();
    if (!saved.success) throw new Error("status unavailable");
    return json({ ok: true });
  } catch { return json({ error: "status unavailable" }, { status: 503 }); }
};
