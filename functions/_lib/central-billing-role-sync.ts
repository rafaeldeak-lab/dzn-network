import { syncCentralMemberRoles } from "./central-member-role-sync";
import type { Env } from "./types";

// Called only after the signed Stripe webhook has reconciled. Resolve the
// Discord identity from the committed billing receipt, not Stripe metadata.
export async function syncRolesAfterBillingEvent(
  env: Env & { DZN_MEMBER_ROLE_SYNC_ENABLED?: string },
  event: { id?: unknown; livemode?: unknown },
  sync: typeof syncCentralMemberRoles = syncCentralMemberRoles,
) {
  if (env.DZN_MEMBER_ROLE_SYNC_ENABLED !== "true") return "disabled" as const;
  if (!env.DB || event.livemode !== true || typeof event.id !== "string" || !/^evt_[A-Za-z0-9_]+$/.test(event.id)) {
    return "unavailable" as const;
  }
  try {
    const result = await env.DB.prepare(`SELECT discord_user_id FROM billing_webhook_receipts
      WHERE stripe_mode = 'live' AND event_id = ? AND outcome = 'applied' LIMIT 2`)
      .bind(event.id).all<{ discord_user_id: unknown }>();
    if (!result.success || !Array.isArray(result.results) || result.results.length !== 1 ||
      typeof result.results[0]?.discord_user_id !== "string" || !/^[1-9]\d{16,19}$/.test(result.results[0].discord_user_id)) {
      return "unavailable" as const;
    }
    return await sync(env, result.results[0].discord_user_id);
  } catch {
    // Discord availability must never change Stripe webhook acknowledgement.
    return "unavailable" as const;
  }
}
