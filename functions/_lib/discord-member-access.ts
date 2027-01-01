import { reserveDiscordFinderRead } from "./discord-server-finder";
import { effectiveEntitlementPlan, normalizePlanKey } from "./plans";

const unavailable = "Your DZN account status is temporarily unavailable. Please try again later or visit <https://dayz-network.com/player>.";

/** Read only the Discord-signed caller's own account. This does not change roles. */
export async function getDiscordMemberAccess(discordId: unknown, db?: D1Database, now = Date.now()): Promise<string> {
  if (typeof discordId !== "string" || !/^\d{17,20}$/.test(discordId) || !db || !Number.isFinite(now)) return unavailable;
  try {
    if (!await reserveDiscordFinderRead(db, now)) return "DZN account checks are busy right now. Please try again later.";
    const result = await db.prepare(`SELECT u.id AS user_id, b.plan_key, b.plan_status, b.discord_user_id AS billing_id
      FROM users u LEFT JOIN owner_billing_accounts b ON b.discord_user_id = u.discord_id
      WHERE u.discord_id = ? LIMIT 2`).bind(discordId).all<{
        user_id: unknown; plan_key: unknown; plan_status: unknown; billing_id: unknown;
      }>();
    if (!result.success || !Array.isArray(result.results) || result.results.length > 1) return unavailable;
    if (!result.results.length) return "**DZN account not linked yet**\nSign in with this Discord account at <https://dayz-network.com/player> to create or link your free player account.";
    const row = result.results[0];
    if (!row || typeof row.user_id !== "string" || !row.user_id) return unavailable;
    let plan = "free";
    if (row.billing_id !== null) {
      if (row.billing_id !== discordId || typeof row.plan_key !== "string" || typeof row.plan_status !== "string") return unavailable;
      const key = row.plan_key.trim().toLowerCase(), status = row.plan_status.trim().toLowerCase();
      if (!["free", "starter", "pro", "premium", "network", "partner"].includes(key) ||
          !["free", "active", "trialing", "canceled", "cancelled", "past_due", "unpaid", "incomplete", "incomplete_expired", "paused"].includes(status)) return unavailable;
      plan = effectiveEntitlementPlan(normalizePlanKey(key), status);
    }
    const label = plan === "free" ? "No active paid owner plan" : `${plan[0].toUpperCase()}${plan.slice(1)} owner plan`;
    return `**Your DZN account**\nLinked to this Discord account.\n${label}.\nManage your account: <https://dayz-network.com/player>\nOwner plans and server access: <https://dayz-network.com/dashboard>`;
  } catch { return unavailable; }
}
