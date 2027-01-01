import { verifyDiscordPostingChannel } from "./discord-posting";
import { verifiedOptInPing } from "./central-discord-opt-in-pings";
import type { Env } from "./types";

const GUILD = "1504922257481531402", CHANNEL = "1588570036551950488";
const TYPE = "central_server_activity", PREFIX = "central-server-activity:";
type ActivityEnv = Env & { DZN_SERVER_NEWS_ENABLED?: string; DZN_SERVER_ACTIVITY_FROM?: string; DZN_DISCORD_OPT_IN_PINGS_ENABLED?: string };
type Options = { now?: Date; verify?: typeof verifyDiscordPostingChannel; request?: typeof fetch };
type Activity = { id: string; server_name: string; activity_at: string; event_id: string | null; kind: "update" | "bump" };
const PUBLIC = `s.listing_visibility = 'public' AND s.status = 'live' AND s.lifecycle_status = 'active_live'
  AND s.merged_into_server_id IS NULL AND length(s.id) BETWEEN 1 AND 100 AND s.id NOT GLOB '*[^a-zA-Z0-9_-]*'
  AND typeof(s.server_name) = 'text'`;
const UPDATE = `${PUBLIC} AND julianday(s.public_listing_updated_at) > julianday(s.created_at) + (1.0 / 86400)
  AND julianday(s.public_listing_updated_at) >= julianday(?) AND julianday(s.public_listing_updated_at) <= julianday(?)`;
const BUMP = `${PUBLIC} AND length(b.id) BETWEEN 1 AND 100 AND b.id NOT GLOB '*[^a-zA-Z0-9_-]*'
  AND b.bump_type = 'included' AND julianday(b.created_at) >= julianday(?) AND julianday(b.created_at) <= julianday(?)`;

/** Publish one verified public listing change or successful bump per tick. */
export async function publishCentralServerActivity(env: ActivityEnv, options: Options = {}) {
  if (env.DZN_SERVER_NEWS_ENABLED !== "true") return { status: "no_op", reason: "disabled" } as const;
  const now = options.now ?? new Date(), start = env.DZN_SERVER_ACTIVITY_FROM;
  const token = env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim();
  if (!env.DB || !token || !start || !Number.isFinite(now.getTime()) || !Number.isFinite(Date.parse(start)) ||
      new Date(start).toISOString() !== start || Date.parse(start) > now.getTime()) return { status: "failed", reason: "not_configured" } as const;
  const db = env.DB, time = now.toISOString(), request = options.request ?? fetch;
  try {
    const unresolved = await db.prepare("SELECT id FROM discord_announcement_posts WHERE event_type = ? AND status != 'sent' LIMIT 1").bind(TYPE).first();
    if (unresolved) return { status: "failed", reason: "previous_delivery_unconfirmed" } as const;
    const update = await db.prepare(`SELECT s.id,s.server_name,s.public_listing_updated_at AS activity_at,NULL AS event_id,'update' AS kind
      FROM linked_servers s WHERE ${UPDATE} AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts p
      WHERE p.dedupe_key = ? || 'update:' || s.id || ':' || s.public_listing_updated_at)
      AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts p WHERE p.event_type = ? AND p.server_id = s.id
      AND p.dedupe_key LIKE ? AND p.status = 'sent' AND julianday(p.created_at) > julianday(?) - 1)
      ORDER BY julianday(s.public_listing_updated_at),s.id LIMIT 1`).bind(start, time, PREFIX, TYPE, PREFIX + "update:%", time).first<Activity>();
    const bump = await db.prepare(`SELECT s.id,s.server_name,b.created_at AS activity_at,b.id AS event_id,'bump' AS kind
      FROM server_ad_bump_events b JOIN linked_servers s ON s.id = b.linked_server_id WHERE ${BUMP}
      AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts p WHERE p.dedupe_key = ? || 'bump:' || b.id)
      ORDER BY julianday(b.created_at),b.id LIMIT 1`).bind(start, time, PREFIX).first<Activity>();
    const item = [update, bump].filter((v): v is Activity => !!v).sort((a,b) => Date.parse(a.activity_at) - Date.parse(b.activity_at))[0];
    if (!item) return { status: "no_op", reason: "no_new_activity" } as const;
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) || typeof item.server_name !== "string" ||
        typeof item.activity_at !== "string" || item.activity_at.length > 40 || !Number.isFinite(Date.parse(item.activity_at)) ||
        (item.kind === "bump" && (!item.event_id || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.event_id)))) return { status: "failed", reason: "invalid_activity" } as const;
    const channel = await (options.verify ?? verifyDiscordPostingChannel)(env, GUILD, CHANNEL);
    if (!channel || channel.channel_id !== CHANNEL || channel.permission_source === "unknown" || !channel.can_view ||
        !channel.can_send || !channel.can_embed || !channel.can_read_history || !channel.can_post) return { status: "failed", reason: "destination_not_verified" } as const;
    if (env.DZN_DISCORD_OPT_IN_PINGS_ENABLED !== "true") return { status: "failed", reason: "opt_in_pings_disabled" } as const;
    const role = await verifiedOptInPing("serverNews", token, channel, request);
    if (!role) return { status: "failed", reason: "opt_in_ping_not_verified" } as const;
    const key = PREFIX + (item.kind === "update" ? `update:${item.id}:${item.activity_at}` : `bump:${item.event_id}`);
    const source = item.kind === "update"
      ? `FROM linked_servers s WHERE s.id = ? AND s.server_name = ? AND s.public_listing_updated_at = ? AND ${UPDATE}
        AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts p WHERE p.event_type = ? AND p.server_id = s.id
        AND p.dedupe_key LIKE ? AND p.status = 'sent' AND julianday(p.created_at) > julianday(?) - 1)`
      : `FROM server_ad_bump_events b JOIN linked_servers s ON s.id = b.linked_server_id WHERE s.id = ? AND s.server_name = ? AND b.created_at = ? AND b.id = ? AND ${BUMP}`;
    const args = item.kind === "update" ? [item.id, item.server_name, item.activity_at, start, time, TYPE, PREFIX + "update:%", time] : [item.id, item.server_name, item.activity_at, item.event_id, start, time];
    const claim = await db.prepare(`INSERT OR IGNORE INTO discord_announcement_posts
      (id,event_type,channel_id,dedupe_key,status,created_at,updated_at,server_id)
      SELECT ?,?,?,?,'claimed',?,?,? ${source} AND NOT EXISTS
      (SELECT 1 FROM discord_announcement_posts WHERE event_type = ? AND status != 'sent')`)
      .bind(key, TYPE, CHANNEL, key, time, time, item.id, ...args, TYPE).run();
    if (!claim.success || claim.meta.changes !== 1) return { status: "no_op", reason: "claim_conflict_or_activity_changed" } as const;
    const name = item.server_name.replace(/[@<>`*_~|\[\]\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 120) || "A DayZ server";
    let status: "sent" | "failed" | "uncertain" = "uncertain", messageId: string | null = null;
    try {
      const response = await request(`https://discord.com/api/v10/channels/${CHANNEL}/messages`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(3500),
        headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ content: `<@&${role}>`, allowed_mentions: { parse: [], roles: [role] }, embeds: [{
          title: item.kind === "bump" ? "Server listing bumped" : "Server listing updated",
          description: item.kind === "bump" ? `${name} refreshed its listing on DZN Network.` : `${name} updated its public listing on DZN Network.`,
          url: "https://dayz-network.com/servers", color: 0x22d3ee, footer: { text: "DZN Network • public server news" },
        }] }),
      });
      if (response.ok) {
        const result = await response.json() as { id?: unknown; channel_id?: unknown };
        if (typeof result.id === "string" && /^[1-9]\d{16,19}$/.test(result.id) && result.channel_id === CHANNEL) { status = "sent"; messageId = result.id; }
      } else if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) status = "failed";
    } catch { /* Do not retry a delivery that may have reached Discord. */ }
    const saved = await db.prepare("UPDATE discord_announcement_posts SET status = ?, message_id = ?, failure_reason = ?, updated_at = ? WHERE dedupe_key = ? AND status = 'claimed'")
      .bind(status, messageId, status === "sent" ? null : `delivery_${status}`, new Date().toISOString(), key).run();
    if (!saved.success || saved.meta.changes !== 1) return { status: "failed", reason: "receipt_unconfirmed" } as const;
    return status === "sent" ? { status: "sent", kind: item.kind } as const : { status: "failed", reason: `delivery_${status}` } as const;
  } catch { return { status: "failed", reason: "source_or_delivery_unavailable" } as const; }
}
