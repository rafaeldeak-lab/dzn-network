import { requireCronSecret } from "../../../_lib/cron-auth";
import { processPlayerLinkWaits } from "../../../_lib/player-link-waits";
import { json, methodNotAllowed } from "../../../_lib/http";
import { dispatchQueuedPlayerGameIdentityNotifications } from "../../../_lib/player-game-identity-notifications";
import type { PagesFunction } from "../../../_lib/types";

export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "POST") return methodNotAllowed();
  const unauthorized = requireCronSecret(request, env);
  if (unauthorized) return unauthorized;

  const result = await dispatchQueuedPlayerGameIdentityNotifications(env, { maxJobs: 20 });
  const waits = result.unavailable ? {linked:0,failed:0}
    : await processPlayerLinkWaits(env).catch(() => ({linked:0,failed:1}));
  const ok = result.ok && !waits.failed;
  const taskStatus = !ok ? "failed" : result.processed || waits.linked ? "success" : "no_op";
  return json({
    ...result,
    ok,
    linked: waits.linked,
    link_failures: waits.failed,
    task_status: taskStatus,
    taskStatus,
    no_op_reason: taskStatus === "no_op" ? result.unavailable ? "delivery_ledger_unavailable" : "no_due_player_link_notifications" : null,
  }, {
    status: ok ? 200 : 503,
    headers: {
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
    },
  });
};
