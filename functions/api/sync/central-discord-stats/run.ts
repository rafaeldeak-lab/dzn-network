import { publishCentralDiscordStatsDigest } from "../../../_lib/central-discord-stats";
import { requireCronSecret } from "../../../_lib/cron-auth";
import { json, methodNotAllowed } from "../../../_lib/http";
import { publicApiSnapshotKey, writePublicApiCache } from "../../../_lib/public-api-cache";
import { getPublicHomeStatsPayload } from "../../public/home-stats";
import type { PagesContext, PagesFunction } from "../../../_lib/types";

export const onRequestGet: PagesFunction = () => methodNotAllowed();
export const onRequestPost: PagesFunction = (context) => handleCentralDiscordStatsRun(context);

export async function handleCentralDiscordStatsRun(
  { env, request }: Pick<PagesContext, "env" | "request">,
  publish: typeof publishCentralDiscordStatsDigest = publishCentralDiscordStatsDigest,
  refresh: typeof refreshAnonymousHomeStatsSnapshot = refreshAnonymousHomeStatsSnapshot,
  clock: () => Date = () => new Date(),
) {
  if (request.method !== "POST") return methodNotAllowed();
  const unauthorized = requireCronSecret(request, env);
  if (unauthorized) return unauthorized;

  // Use the Pages runtime clock; never use caller-supplied times to publish outside the weekly window.
  try {
    let result = await publish(env);
    const now = clock();
    // Public traffic is not required for every scheduled digest. If the cache
    // hasn't been refreshed, allow one bounded rebuild at the opening tick
    // and one halfway through the hour; never retry a claimed delivery here.
    if (result.status === "no_op" && result.reason === "central_stats_fresh_public_snapshot_unavailable"
      && now.getUTCDay() === 1 && now.getUTCHours() === 18
      && (now.getUTCMinutes() < 5 || (now.getUTCMinutes() >= 30 && now.getUTCMinutes() < 35))) {
      if (await refresh(env, now)) result = await publish(env);
    }
    if (result.status === "sent") {
      return json({ ok: true, task_status: "success", processed: 1, skipped: 0, failed: 0 });
    }
    const reason = safeOutcome(result.reason);
    if (result.status === "no_op") {
      return json({ ok: true, task_status: "no_op", no_op_reason: reason, processed: 0, skipped: 1, failed: 0 });
    }
    return json({
      ok: false, task_status: "failed", error: reason, processed: 0, skipped: 0, failed: 1,
    }, { status: 503 });
  } catch {
    // No upstream responses, Discord details, or credential-dependent errors leave this endpoint.
    return json({
      ok: false, task_status: "failed", error: "central_stats_runtime_error", processed: 0, skipped: 0, failed: 1,
    }, { status: 503 });
  }
}

async function refreshAnonymousHomeStatsSnapshot(env: PagesContext["env"], now: Date) {
  // The shared public-preview builder applies public server visibility and
  // removes private fields. Never build or cache the authenticated view here.
  const snapshot = await getPublicHomeStatsPayload(env, false);
  const lastAdm = Date.parse(snapshot.lastSuccessfulAdmImportAt ?? "");
  if (snapshot.access_level !== "preview"
    || !(Number(snapshot.totals.statsActiveServers) > 0)
    || !(Number(snapshot.totals.totalEventsTracked) > 0)
    || !Number.isFinite(lastAdm) || lastAdm > now.getTime()
    || now.getTime() - lastAdm > 24 * 60 * 60 * 1000) return false;
  await writePublicApiCache(env, publicApiSnapshotKey("home-stats", "preview"), snapshot, now.toISOString(), "preview");
  return true;
}

function safeOutcome(reason: string | undefined) {
  return reason && /^[a-z][a-z0-9_]{0,63}$/.test(reason) ? reason : "central_stats_no_result";
}
