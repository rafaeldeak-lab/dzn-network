import { officialDznUpdates, type DznOfficialUpdate } from "../../lib/dzn-updates";
import { verifyDiscordPostingChannel } from "./discord-posting";
import { verifiedOptInPing } from "./central-discord-opt-in-pings";
import type { Env } from "./types";

// The public channel is separate from Discord's private staff-alert channel.
export const RELEASE_GUILD_ID = "1504922257481531402";
export const RELEASE_CHANNEL_ID = "1588570036551950488";
const PREFIX = "central-site-update:";
const LIMIT = 4;
type ReleaseEnv = Env & { DZN_DISCORD_RELEASE_UPDATES_ENABLED?: string; DZN_DISCORD_RELEASE_BASELINE_ID?: string; DZN_DISCORD_OPT_IN_PINGS_ENABLED?: string };
type Options = {
  now?: Date;
  updates?: readonly DznOfficialUpdate[];
  verify?: typeof verifyDiscordPostingChannel;
  request?: typeof fetch;
};

export function releaseUpdatesDue(now: Date) {
  return Number.isFinite(now.getTime()) && now.getUTCMinutes() % 5 === 0;
}

/** Publish only new, source-controlled public release notes; never ping users by default. */
export async function publishCentralReleaseUpdates(env: ReleaseEnv, options: Options = {}) {
  const now = options.now ?? new Date();
  if (env.DZN_DISCORD_RELEASE_UPDATES_ENABLED !== "true" || !releaseUpdatesDue(now)) return { status: "no_op", reason: "disabled_or_not_due" } as const;
  const token = env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim();
  const baseline = env.DZN_DISCORD_RELEASE_BASELINE_ID?.trim();
  if (!env.DB || !token || !baseline || !/^[a-z0-9-]{1,100}$/.test(baseline)) return { status: "failed", reason: "not_configured" } as const;
  const updates = options.updates ?? officialDznUpdates();
  if (!Array.isArray(updates) || updates.length > 1000 || updates.some(item => !item || typeof item.id !== "string") ||
    new Set(updates.map(item => item.id)).size !== updates.length) {
    return { status: "failed", reason: "invalid_updates" } as const;
  }
  const anchor = updates.findIndex(item => item.id === baseline);
  // A missing baseline must never replay the historical release feed.
  if (anchor < 0) return { status: "failed", reason: "baseline_missing" } as const;
  const newer = updates.slice(0, anchor);
  if (newer.some(item => !validUpdate(item))) return { status: "failed", reason: "invalid_updates" } as const;
  const candidates = newer.filter(item => item.publishedAt <= now.toISOString().slice(0, 10)).reverse();
  if (!candidates.length) return { status: "no_op", reason: "no_new_updates" } as const;
  const db = env.DB;
  try {
    // An earlier timeout may have delivered a message even if its update no
    // longer appears in the current feed. Require reconciliation before any
    // later release is posted, rather than hiding the unresolved delivery.
    const unresolved = await db.prepare(`SELECT dedupe_key FROM discord_announcement_posts
      WHERE event_type = 'central_site_update' AND status != 'sent' LIMIT 1`).bind().all<{ dedupe_key: string }>();
    if (!unresolved.success || !Array.isArray(unresolved.results)) return { status: "failed", reason: "storage_unavailable" } as const;
    if (unresolved.results.length) return { status: "failed", reason: "previous_delivery_unconfirmed" } as const;
    // Keep the read bounded even if the release feed grows over time.
    const keys = candidates.map(item => PREFIX + item.id);
    const rows = await db.prepare(`SELECT dedupe_key, status FROM discord_announcement_posts
      WHERE event_type = 'central_site_update' AND dedupe_key IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(keys)).all<{ dedupe_key: string; status: string }>();
    if (!rows.success || !Array.isArray(rows.results)) return { status: "failed", reason: "storage_unavailable" } as const;
    if (rows.results.some(row => row.status !== "sent")) return { status: "failed", reason: "previous_delivery_unconfirmed" } as const;
    const seen = new Set(rows.results.map(row => row.dedupe_key));
    const pending = candidates.filter(item => !seen.has(PREFIX + item.id)).slice(0, LIMIT);
    if (!pending.length) return { status: "no_op", reason: "already_handled" } as const;
    const channel = await (options.verify ?? verifyDiscordPostingChannel)(env, RELEASE_GUILD_ID, RELEASE_CHANNEL_ID);
    if (!channel || channel.channel_id !== RELEASE_CHANNEL_ID || channel.permission_source === "unknown" ||
      !channel.can_view || !channel.can_send || !channel.can_embed || !channel.can_read_history || !channel.can_post) {
      return { status: "failed", reason: "destination_not_verified" } as const;
    }
    const pingRole = env.DZN_DISCORD_OPT_IN_PINGS_ENABLED === "true"
      ? await verifiedOptInPing("updates", token, channel, options.request ?? fetch) : null;
    if (env.DZN_DISCORD_OPT_IN_PINGS_ENABLED === "true" && !pingRole) return { status: "failed", reason: "opt_in_ping_not_verified" } as const;
    const claimKeys = pending.map(item => PREFIX + item.id), json = JSON.stringify(claimKeys), time = now.toISOString();
    // One atomic statement claims the whole digest, or none of it. Concurrent
    // overlapping batches cannot both send the same update.
    const claim = await db.prepare(`INSERT INTO discord_announcement_posts
      (id, event_type, channel_id, dedupe_key, status, created_at, updated_at)
      SELECT value, 'central_site_update', ?, value, 'claimed', ?, ? FROM json_each(?)
      WHERE NOT EXISTS (SELECT 1 FROM discord_announcement_posts WHERE dedupe_key IN (SELECT value FROM json_each(?)))
        AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts WHERE event_type = 'central_site_update' AND status != 'sent')`)
      .bind(RELEASE_CHANNEL_ID, time, time, json, json).run();
    if (!claim.success || claim.meta.changes !== pending.length) return { status: "no_op", reason: "claim_conflict" } as const;
    const fields = pending.map(item => ({ name: safeText(item.title, 100),
      value: `${safeText(item.summary, 350)}\nhttps://dayz-network.com${item.href}` }));
    let result: "sent" | "failed" | "uncertain" = "uncertain", messageId: string | null = null;
    try {
      const response = await (options.request ?? fetch)(`https://discord.com/api/v10/channels/${RELEASE_CHANNEL_ID}/messages`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(3500),
        headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ ...(pingRole ? { content: `<@&${pingRole}>` } : {}),
          allowed_mentions: pingRole ? { parse: [], roles: [pingRole] } : { parse: [] }, embeds: [{ title: "DZN community updates", fields,
          color: 0x8b5cf6, footer: { text: "DZN Network • official website updates" } }] }),
      });
      if (response.ok) {
        const body = await response.json() as { id?: unknown; channel_id?: unknown };
        if (typeof body.id === "string" && /^[1-9]\d{16,19}$/.test(body.id) && body.channel_id === RELEASE_CHANNEL_ID) {
          result = "sent"; messageId = body.id;
        }
      } else if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) result = "failed";
    } catch { /* A timeout may mean Discord accepted the message. Do not auto-retry. */ }
    const receipt = await db.prepare(`UPDATE discord_announcement_posts SET status = ?, message_id = ?, failure_reason = ?, updated_at = ?
      WHERE event_type = 'central_site_update' AND status = 'claimed' AND dedupe_key IN (SELECT value FROM json_each(?))`)
      .bind(result, messageId, result === "sent" ? null : `delivery_${result}`, new Date().toISOString(), json).run();
    if (!receipt.success || receipt.meta.changes !== pending.length) return { status: "failed", reason: "receipt_unconfirmed" } as const;
    return result === "sent" ? { status: "sent", count: pending.length } as const : { status: "failed", reason: `delivery_${result}` } as const;
  } catch { return { status: "failed", reason: "delivery_or_storage_unavailable" } as const; }
}

function validUpdate(item: DznOfficialUpdate) {
  return Boolean(item && typeof item.id === "string" && /^[a-z0-9-]{1,100}$/.test(item.id) &&
    typeof item.publishedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.publishedAt) &&
    validDate(item.publishedAt) &&
    typeof item.title === "string" && safeText(item.title, 100).length > 0 && item.title.length <= 100 &&
    typeof item.summary === "string" && safeText(item.summary, 350).length > 0 && item.summary.length <= 350 &&
    typeof item.href === "string" && /^\/(?!\/)[A-Za-z0-9/#?=&._%-]*$/.test(item.href));
}

function validDate(value: string) {
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function safeText(value: string, limit: number) {
  return value.replace(/[@<>`*_~|\[\]\\]/g, "").replace(/\s+/g, " ").trim().slice(0, limit);
}
