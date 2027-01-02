import { getSessionUser, requireDb } from "../../../_lib/db";
import { verifyDiscordPostingChannel } from "../../../_lib/discord-posting";
import { json, methodNotAllowed, readJson } from "../../../_lib/http";
import type { PagesContext, PagesFunction } from "../../../_lib/types";

/** A server owner explicitly chooses a destination; an event or advert channel is never reused implicitly. */
export const onRequest: PagesFunction = (context) => handleHealthAlertSettings(context);

export async function handleHealthAlertSettings({ request, env, params }: PagesContext, verify = verifyDiscordPostingChannel) {
  if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed();
  if (request.method === "POST") {
    const origin = request.headers.get("origin");
    if (!origin || request.headers.get("sec-fetch-site") === "cross-site" || origin !== new URL(request.url).origin) {
      return json({ error: "Cross-origin changes are not allowed." }, { status: 403 });
    }
  }
  const user = await getSessionUser(env, request);
  if (!user) return json({ error: "Unauthorized" }, { status: 401 });
  const serverId = typeof params.serverId === "string" ? params.serverId : "";
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(serverId)) return json({ error: "Invalid server id." }, { status: 400 });
  const db = requireDb(env);
  const server = await db.prepare(`SELECT s.guild_id FROM linked_servers s JOIN discord_guilds g
    ON g.id = s.discord_guild_id AND g.guild_id = s.guild_id AND g.owner_user_id = s.user_id
    WHERE s.id = ? AND s.user_id = ? AND lower(s.status) = 'live'
      AND COALESCE(s.merged_into_server_id, '') = ''`).bind(serverId, user.id).first<{ guild_id: unknown }>();
  if (!server || typeof server.guild_id !== "string" || !/^\d{17,20}$/.test(server.guild_id)) {
    return json({ error: "Server not found or no verified Discord connection." }, { status: 404 });
  }
  if (request.method === "GET") {
    const saved = await db.prepare(`SELECT enabled, channel_id FROM discord_server_health_alerts
      WHERE server_id = ? AND owner_user_id = ? AND guild_id = ?`).bind(serverId, user.id, server.guild_id)
      .first<{ enabled: number; channel_id: string }>();
    const state = await db.prepare("SELECT delivery_state FROM discord_server_health_alert_state WHERE server_id = ?")
      .bind(serverId).first<{ delivery_state: string }>();
    return json({ enabled: saved?.enabled === 1, channel_id: saved?.enabled === 1 ? saved.channel_id : null,
      monitoring_available: (env as typeof env & { DZN_DISCORD_HEALTH_ALERTS_ENABLED?: string }).DZN_DISCORD_HEALTH_ALERTS_ENABLED === "true",
      delivery_attention: ["claimed", "failed", "uncertain"].includes(state?.delivery_state ?? "") }, { headers: { "Cache-Control": "no-store" } });
  }
  const body = await readJson<{ enabled?: unknown; channel_id?: unknown }>(request);
  if (body.enabled !== true && body.enabled !== false) return json({ error: "Choose whether alerts are enabled." }, { status: 400 });
  if (body.enabled === false) {
    await db.prepare(`UPDATE discord_server_health_alerts SET enabled = 0, revision = ?, updated_at = ?
      WHERE server_id = ? AND owner_user_id = ? AND guild_id = ?`)
      .bind(crypto.randomUUID(), new Date().toISOString(), serverId, user.id, server.guild_id).run();
    return json({ enabled: false }, { headers: { "Cache-Control": "no-store" } });
  }
  if (typeof body.channel_id !== "string" || !/^\d{17,20}$/.test(body.channel_id)) return json({ error: "Choose a Discord channel." }, { status: 400 });
  const channel = await verify(env, server.guild_id, body.channel_id).catch(() => null);
  if (!channel || channel.channel_id !== body.channel_id || channel.channel_type !== "text" || channel.permission_source === "unknown"
      || !channel.can_view || !channel.can_send || !channel.can_embed || !channel.can_read_history || !channel.can_post) {
    return json({ error: "Discord channel access could not be verified. Check the bot's permissions and try again." }, { status: 409 });
  }
  // Repeat ownership and guild binding in the write; a concurrent transfer cannot retain the old owner's setting.
  const result = await db.prepare(`INSERT INTO discord_server_health_alerts (server_id, owner_user_id, guild_id, channel_id, enabled, revision, updated_at)
    SELECT s.id, s.user_id, s.guild_id, ?, 1, ?, ? FROM linked_servers s JOIN discord_guilds g
      ON g.id = s.discord_guild_id AND g.guild_id = s.guild_id AND g.owner_user_id = s.user_id
    WHERE s.id = ? AND s.user_id = ? AND s.guild_id = ? AND lower(s.status) = 'live' AND COALESCE(s.merged_into_server_id, '') = ''
    ON CONFLICT(server_id) DO UPDATE SET owner_user_id=excluded.owner_user_id, guild_id=excluded.guild_id,
      channel_id=excluded.channel_id, enabled=1, revision=excluded.revision, updated_at=excluded.updated_at`)
    .bind(body.channel_id, crypto.randomUUID(), new Date().toISOString(), serverId, user.id, server.guild_id).run();
  if (!result.success || result.meta.changes !== 1) return json({ error: "Server access changed. Refresh and try again." }, { status: 409 });
  return json({ enabled: true, channel_id: body.channel_id }, { headers: { "Cache-Control": "no-store" } });
}
