import { requireDb } from "./db";
import { isDiscordNotificationsEnabled, isDznPulseEnabled } from "./feature-flags";
import type { Env } from "./types";

export function botToken(env: Env) {
  const value = typeof env.DISCORD_BOT_TOKEN === "string" ? env.DISCORD_BOT_TOKEN.trim().replace(/^Bot\s+/i, "") : "";
  return value.length >= 20 && !/\s/.test(value) ? value : null;
}

export function isPulseDiscordAvailable(env: Env) {
  return isDiscordNotificationsEnabled(env) && botToken(env) !== null;
}

/** Deliver a newly created event-entry receipt only to its opted-in owner.
 * The durable claim is deliberately not retried: a lost Discord response may
 * mean the message was delivered, and retrying could send a duplicate. */
export async function dispatchPulseEventDiscord(env: Env, notification: { id: string; userId: string }, fetchImpl: typeof fetch = fetch) {
  if (!isDznPulseEnabled(env) || !isDiscordNotificationsEnabled(env)) return { status: "skipped", reason: "disabled" } as const;
  const db = requireDb(env);
  const token = botToken(env);
  if (!token) return { status: "skipped", reason: "bot_unavailable" } as const;

  const row = await db.prepare(`SELECT u.discord_id FROM user_notifications n
    JOIN users u ON u.id = n.user_id
    JOIN notification_preferences p ON p.user_id = n.user_id
    WHERE n.id = ? AND n.user_id = ? AND n.type = 'event_entry_confirmed'
      AND p.discord_enabled = 1 AND p.events_enabled = 1`)
    .bind(notification.id, notification.userId).first<{ discord_id: string }>();
  if (!row || !/^\d{5,32}$/.test(row.discord_id)) return { status: "skipped", reason: "not_opted_in" } as const;

  // Refuse malformed metadata and preserve all existing metadata. The claim is
  // made before contacting Discord, so concurrent requests cannot both send.
  const claim = await db.prepare(`UPDATE user_notifications
    SET metadata = json_set(COALESCE(metadata, '{}'), '$.pulse_discord.status', 'claimed', '$.pulse_discord.attempted_at', CURRENT_TIMESTAMP)
    WHERE id = ? AND user_id = ? AND type = 'event_entry_confirmed'
      AND (metadata IS NULL OR (json_valid(metadata) AND json_type(metadata) = 'object'))
      AND json_type(COALESCE(metadata, '{}'), '$.pulse_discord') IS NULL
      AND EXISTS (SELECT 1 FROM notification_preferences p WHERE p.user_id = user_notifications.user_id
        AND p.discord_enabled = 1 AND p.events_enabled = 1)`)
    .bind(notification.id, notification.userId).run();
  if (Number(claim.meta?.changes ?? 0) !== 1) return { status: "skipped", reason: "already_claimed_or_unavailable" } as const;

  async function record(status: "delivered" | "failed" | "unknown" | "skipped", reason: string) {
    await db.prepare(`UPDATE user_notifications SET metadata = json_set(metadata,
      '$.pulse_discord.status', ?, '$.pulse_discord.result', ?, '$.pulse_discord.finished_at', CURRENT_TIMESTAMP)
      WHERE id = ? AND user_id = ? AND json_extract(metadata, '$.pulse_discord.status') = 'claimed'`)
      .bind(status, reason, notification.id, notification.userId).run();
    return { status, reason } as const;
  }

  try {
    const channel = await fetchImpl("https://discord.com/api/v10/users/@me/channels", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(4000),
      headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ recipient_id: row.discord_id }),
    });
    if (!channel.ok) return await record("failed", `channel_http_${channel.status}`);
    const payload = await channel.json().catch(() => null) as { id?: unknown } | null;
    const channelId = typeof payload?.id === "string" && /^\d{5,32}$/.test(payload.id) ? payload.id : null;
    if (!channelId) return await record("failed", "invalid_channel");
    const preference = await db.prepare(`SELECT p.discord_enabled, p.events_enabled, u.discord_id
      FROM notification_preferences p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?`)
      .bind(notification.userId).first<{ discord_enabled: number; events_enabled: number; discord_id: string }>();
    if (preference?.discord_enabled !== 1 || preference.events_enabled !== 1 || preference.discord_id !== row.discord_id) {
      return await record("skipped", "preference_or_identity_changed");
    }
    const message = await fetchImpl(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(4000),
      headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ content: "Your DZN event entry is confirmed. View your events at https://dayz-network.com/events", allowed_mentions: { parse: [] } }),
    });
    return await record(message.ok ? "delivered" : "failed", message.ok ? "delivered" : `message_http_${message.status}`);
  } catch {
    // A network error can follow a successful POST. Never retry automatically.
    return await record("unknown", "delivery_unconfirmed");
  }
}
