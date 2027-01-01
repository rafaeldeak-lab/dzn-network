import { verifyDiscordPostingChannel } from "./discord-posting";
import { verifiedOptInPing } from "./central-discord-opt-in-pings";
import type { Env } from "./types";

const GUILD = "1504922257481531402";
const CHANNEL = "1588570036551950488";
const PREFIX = "central-server-news:";
const TYPE = "central_server_news";
type NewsEnv = Env & { DZN_SERVER_NEWS_ENABLED?: string; DZN_SERVER_NEWS_FROM?: string; DZN_DISCORD_OPT_IN_PINGS_ENABLED?: string };
type Options = { now?: Date; verify?: typeof verifyDiscordPostingChannel; request?: typeof fetch };
type Listing = { id: string; server_name: string; created_at: string };
const ELIGIBLE = `s.listing_visibility = 'public' AND s.status = 'live' AND s.lifecycle_status = 'active_live'
  AND s.merged_into_server_id IS NULL AND length(s.id) BETWEEN 1 AND 100 AND s.id NOT GLOB '*[^a-zA-Z0-9_-]*'
  AND typeof(s.server_name) = 'text' AND julianday(s.created_at) >= julianday(?) AND julianday(s.created_at) <= julianday(?)`;

/** Notify only about newly created public live listings; never replay old listings. */
export async function publishCentralServerNews(env: NewsEnv, options: Options = {}) {
  if (env.DZN_SERVER_NEWS_ENABLED !== "true") return { status: "no_op", reason: "disabled" } as const;
  const now = options.now ?? new Date(), start = env.DZN_SERVER_NEWS_FROM;
  const token = env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim();
  if (!env.DB || !token || !start || !Number.isFinite(now.getTime()) || !Number.isFinite(Date.parse(start)) ||
      new Date(start).toISOString() !== start || Date.parse(start) > now.getTime()) return { status: "failed", reason: "not_configured" } as const;
  const db = env.DB, time = now.toISOString(), request = options.request ?? fetch;
  try {
    const unresolved = await db.prepare("SELECT id FROM discord_announcement_posts WHERE event_type = ? AND status != 'sent' LIMIT 1").bind(TYPE).first();
    if (unresolved) return { status: "failed", reason: "previous_delivery_unconfirmed" } as const;
    const listing = await db.prepare(`SELECT s.id, s.server_name, s.created_at FROM linked_servers s WHERE ${ELIGIBLE}
      AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts p WHERE p.dedupe_key = ? || s.id)
      ORDER BY julianday(s.created_at), s.id LIMIT 1`).bind(start, time, PREFIX).first<Listing>();
    if (!listing) return { status: "no_op", reason: "no_new_listing" } as const;
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(listing.id) || typeof listing.server_name !== "string") return { status: "failed", reason: "invalid_listing" } as const;
    const channel = await (options.verify ?? verifyDiscordPostingChannel)(env, GUILD, CHANNEL);
    if (!channel || channel.channel_id !== CHANNEL || channel.permission_source === "unknown" || !channel.can_view ||
        !channel.can_send || !channel.can_embed || !channel.can_read_history || !channel.can_post) return { status: "failed", reason: "destination_not_verified" } as const;
    if (env.DZN_DISCORD_OPT_IN_PINGS_ENABLED !== "true") return { status: "failed", reason: "opt_in_pings_disabled" } as const;
    const role = await verifiedOptInPing("serverNews", token, channel, request);
    if (!role) return { status: "failed", reason: "opt_in_ping_not_verified" } as const;
    const key = PREFIX + listing.id;
    const claim = await db.prepare(`INSERT OR IGNORE INTO discord_announcement_posts
      (id,event_type,channel_id,dedupe_key,status,created_at,updated_at)
      SELECT ?,?,?,?,'claimed',?,? FROM linked_servers s WHERE s.id = ? AND s.server_name = ? AND s.created_at = ? AND ${ELIGIBLE}
      AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts WHERE event_type = ? AND status != 'sent')`)
      .bind(key, TYPE, CHANNEL, key, time, time, listing.id, listing.server_name, listing.created_at, start, time, TYPE).run();
    if (!claim.success || claim.meta.changes !== 1) return { status: "no_op", reason: "claim_conflict_or_listing_changed" } as const;
    const name = listing.server_name.replace(/[@<>`*_~|\[\]\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 120) || "A DayZ server";
    let status: "sent" | "failed" | "uncertain" = "uncertain", messageId: string | null = null;
    try {
      const response = await request(`https://discord.com/api/v10/channels/${CHANNEL}/messages`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(3500),
        headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ content: `<@&${role}>`, allowed_mentions: { parse: [], roles: [role] },
          embeds: [{ title: "New server on DZN", description: `${name} is now listed on DZN Network.`,
            url: "https://dayz-network.com/servers", color: 0x22d3ee, footer: { text: "DZN Network • public server news" } }] }),
      });
      if (response.ok) {
        const result = await response.json() as { id?: unknown; channel_id?: unknown };
        if (typeof result.id === "string" && /^[1-9]\d{16,19}$/.test(result.id) && result.channel_id === CHANNEL) { status = "sent"; messageId = result.id; }
      } else if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) status = "failed";
    } catch { /* A timeout may have delivered. Do not retry automatically. */ }
    const saved = await db.prepare("UPDATE discord_announcement_posts SET status = ?, message_id = ?, failure_reason = ?, updated_at = ? WHERE dedupe_key = ? AND status = 'claimed'")
      .bind(status, messageId, status === "sent" ? null : `delivery_${status}`, new Date().toISOString(), key).run();
    if (!saved.success || saved.meta.changes !== 1) return { status: "failed", reason: "receipt_unconfirmed" } as const;
    return status === "sent" ? { status: "sent" } as const : { status: "failed", reason: `delivery_${status}` } as const;
  } catch { return { status: "failed", reason: "source_or_delivery_unavailable" } as const; }
}
