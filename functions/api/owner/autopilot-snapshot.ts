import { boundedJson, consumerTokenAuthorized, ownerAuthorizationEnabled } from "../../_lib/autopilot-owner-authorization";
import { json } from "../../_lib/http";
import type { PagesFunction } from "../../_lib/types";
import type { AutopilotReportState } from "../../../lib/autopilot-status";

type SnapshotReport = Readonly<{ state: AutopilotReportState; observedAt: string }>;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAX_AGE_MS = 24 * 60 * 60_000;

function report(value: unknown, now: number): SnapshotReport | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  if (Object.keys(item).length !== 2 || !(item.state === "ready" || item.state === "active" || item.state === "blocked")
    || typeof item.observedAt !== "string" || !ISO.test(item.observedAt)) return undefined;
  const observed = Date.parse(item.observedAt);
  if (!Number.isFinite(observed) || new Date(observed).toISOString() !== item.observedAt
    || observed > now || now - observed > MAX_AGE_MS) return undefined;
  return { state: item.state, observedAt: item.observedAt };
}

/** Status is not authorization. An optional decision probe requires a second credential. */
export const onRequestPost: PagesFunction = async ({ env, request }) => {
  const expected = env.DZN_AUTOPILOT_BROKER_STATUS_SECRET;
  const supplied = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1];
  if (!expected || !/^[A-Za-z0-9_-]{32,256}$/.test(expected) || !supplied || supplied.length !== expected.length
    || [env.DZN_AUTOPILOT_RUNNER_STATUS_SECRET, env.DZN_AUTOPILOT_WATCHDOG_STATUS_SECRET,
      env.DZN_AUTOPILOT_OWNER_AUTH_CONSUMER_SECRET, env.DZN_CRON_SECRET, env.SYNC_CRON_SECRET,
      env.SESSION_SECRET, env.TOKEN_ENCRYPTION_KEY, env.DISCORD_CLIENT_SECRET, env.DISCORD_BOT_TOKEN,
      env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET].includes(expected)) return json({ ok: false }, { status: 401 });
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  if (mismatch !== 0) return json({ ok: false }, { status: 401 });

  let value: unknown;
  try { value = await boundedJson(request, 512); } catch { return json({ ok: false }, { status: 400 }); }
  if (!value || typeof value !== "object" || Array.isArray(value)) return json({ ok: false }, { status: 400 });
  const snapshot = value as Record<string, unknown>;
  const keys = Object.keys(snapshot).sort().join(",");
  if (!(keys === "runner,watchdog" || keys === "candidate,runner,watchdog")) return json({ ok: false }, { status: 400 });
  let candidate: { baseSha: string; headSha: string } | undefined;
  if (keys === "candidate,runner,watchdog") {
    if (!ownerAuthorizationEnabled(env) || !consumerTokenAuthorized(request.headers.get("x-dzn-owner-consumer") ?? undefined, env))
      return json({ ok: false }, { status: 401 });
    const item = snapshot.candidate;
    if (!item || typeof item !== "object" || Array.isArray(item)) return json({ ok: false }, { status: 400 });
    const value = item as Record<string, unknown>;
    if (Object.keys(value).sort().join(",") !== "baseSha,headSha" || typeof value.baseSha !== "string"
      || typeof value.headSha !== "string" || !/^[a-f0-9]{40}$/.test(value.baseSha)
      || !/^[a-f0-9]{40}$/.test(value.headSha) || value.baseSha === value.headSha) return json({ ok: false }, { status: 400 });
    candidate = { baseSha: value.baseSha, headSha: value.headSha };
  }
  const now = Date.now(), runner = report(snapshot.runner, now), watchdog = report(snapshot.watchdog, now);
  if (runner === undefined || watchdog === undefined || (!runner && !watchdog)) return json({ ok: false }, { status: 400 });
  try {
    // A null component leaves its last observation unchanged. A retry with an
    // equal timestamp performs no update; an older report cannot refresh it.
    const saved = await env.DB.prepare(`INSERT INTO autopilot_status_reports (component, state, received_at)
      SELECT 'runner', ?, ? WHERE ? IS NOT NULL
      UNION ALL SELECT 'watchdog', ?, ? WHERE ? IS NOT NULL
      ON CONFLICT(component) DO UPDATE SET state = excluded.state, received_at = excluded.received_at
      WHERE excluded.received_at > autopilot_status_reports.received_at`)
      .bind(runner?.state ?? null, runner?.observedAt ?? null, runner?.state ?? null,
        watchdog?.state ?? null, watchdog?.observedAt ?? null, watchdog?.state ?? null).run();
    if (!saved.success) throw new Error("snapshot unavailable");
    if (!candidate) return json({ ok: true }, { headers: { "cache-control": "no-store" } });
    const decisions = await env.DB.prepare(`SELECT id FROM autopilot_owner_authorizations
      WHERE state = 'authorized' AND base_sha = ? AND head_sha = ? AND expires_at > ? LIMIT 2`)
      .bind(candidate.baseSha, candidate.headSha, new Date(now).toISOString()).all();
    if (!decisions.success || !Array.isArray(decisions.results) || decisions.results.length > 1) throw new Error("decision unavailable");
    return json({ ok: true, ownerDecisionAvailable: decisions.results.length === 1 }, { headers: { "cache-control": "no-store" } });
  } catch { return json({ ok: false }, { status: 503, headers: { "cache-control": "no-store" } }); }
};
