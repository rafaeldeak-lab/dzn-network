import { verifyDiscordPostingChannel } from "./discord-posting";
import { publicApiSnapshotKey } from "./public-api-cache";
import type { Env } from "./types";

export const DZN_CENTRAL_STATS_GUILD_ID = "1504922257481531402";
const MAX_SNAPSHOT_AGE_MS = 60 * 60 * 1000;
const MAX_ADM_AGE_MS = 24 * 60 * 60 * 1000;
const DISCORD_REQUEST_TIMEOUT_MS = 3_000;
const PUBLIC_SITE = "https://www.dayz-network.com/";
const DISCORD_API_BASE = "https://discord.com/api/v10";

type DigestEnv = Env & {
  DZN_CENTRAL_STATS_WEEKLY_ENABLED?: string;
  DZN_CENTRAL_STATS_GUILD_ID?: string;
  DZN_CENTRAL_STATS_CHANNEL_ID?: string;
};
type WeeklySnapshot = {
  generatedAt: string;
  admSyncedAt: string;
  activeStatsServers: number;
  killsTracked: number;
  eventsTracked: number;
};
type SnapshotRow = { payload_json: string; generated_at: string };
type DigestOptions = {
  now?: Date;
  verifyChannel?: typeof verifyDiscordPostingChannel;
  request?: typeof fetch;
};
type DigestResult =
  | { status: "sent"; channelId: string; messageId: string }
  | { status: "no_op" | "failed"; reason: string };

export function isCentralDiscordStatsDigestWindow(now: Date) {
  return now.getUTCDay() === 1 && now.getUTCHours() === 18;
}

export async function publishCentralDiscordStatsDigest(env: DigestEnv, options: DigestOptions = {}): Promise<DigestResult> {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  if (env.DZN_CENTRAL_STATS_WEEKLY_ENABLED !== "true") return { status: "no_op", reason: "central_stats_disabled" };
  if (!isCentralDiscordStatsDigestWindow(now)) return { status: "no_op", reason: "central_stats_not_due" };

  const guildId = env.DZN_CENTRAL_STATS_GUILD_ID;
  const channelId = env.DZN_CENTRAL_STATS_CHANNEL_ID;
  const botToken = env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim();
  if (guildId !== DZN_CENTRAL_STATS_GUILD_ID || !isSnowflake(channelId) || !botToken || !env.DB) {
    return { status: "failed", reason: "central_stats_not_configured" };
  }
  const db = env.DB;
  const periodStart = now.toISOString().slice(0, 10);
  const startedAt = now.toISOString();

  let snapshot: WeeklySnapshot | null;
  try {
    const knownDelivery = await db.prepare(
      "SELECT status FROM central_discord_stats_deliveries WHERE guild_id = ? AND period_start_utc = ? LIMIT 1",
    ).bind(guildId, periodStart).first<{ status: string }>();
    if (knownDelivery) return { status: "no_op", reason: "central_stats_already_handled" };

    // Never use the logged-in snapshot, legacy fallback, or a fresh read of raw
    // events. This job only reads the site's verified public-preview aggregate.
    const row = await db.prepare(
      "SELECT payload_json, generated_at FROM public_api_snapshots WHERE snapshot_key = ? AND access_level = 'preview' LIMIT 1",
    ).bind(publicApiSnapshotKey("home-stats", "preview")).first<SnapshotRow>();
    snapshot = parseWeeklySnapshot(row, nowMs);
    if (snapshot) {
      const previous = await db.prepare(
        'SELECT snapshot_key FROM central_discord_stats_deliveries WHERE guild_id = ? AND period_start_utc < ? AND status IN (\'sent\', \'claimed\', \'uncertain\') ORDER BY period_start_utc DESC LIMIT 1',
      ).bind(guildId, periodStart).first<{ snapshot_key: string }>();
      if (previous?.snapshot_key === snapshotChangeKey(snapshot)) {
        return { status: "no_op", reason: "central_stats_unchanged" };
      }
    }
  } catch {
    return { status: "failed", reason: "central_stats_storage_unavailable" };
  }
  if (!snapshot) return { status: "no_op", reason: "central_stats_fresh_public_snapshot_unavailable" };

  try {
    const channel = await (options.verifyChannel ?? verifyDiscordPostingChannel)(env, guildId, channelId);
    if (!channel || channel.channel_id !== channelId || channel.channel_type !== "text" || channel.permission_source === "unknown"
      || !channel.can_view || !channel.can_send || !channel.can_embed || !channel.can_read_history || !channel.can_post) {
      return { status: "failed", reason: "central_stats_destination_not_verified" };
    }
  } catch {
    return { status: "failed", reason: "central_stats_destination_not_verified" };
  }

  let nonce: string;
  try {
    nonce = await stableNonce(guildId, channelId, periodStart);
    const claim = await db.prepare(
      `INSERT OR IGNORE INTO central_discord_stats_deliveries
         (guild_id, channel_id, period_start_utc, status, claimed_at, snapshot_key)
       VALUES (?, ?, ?, 'claimed', ?, ?)`,
    ).bind(guildId, channelId, periodStart, startedAt, snapshotChangeKey(snapshot)).run();
    if (claim.success !== true || (claim.meta.changes !== 0 && claim.meta.changes !== 1)) {
      return { status: "failed", reason: "central_stats_storage_unavailable" };
    }
    if (claim.meta.changes === 0) return { status: "no_op", reason: "central_stats_already_handled" };
  } catch {
    return { status: "failed", reason: "central_stats_storage_unavailable" };
  }

  const storeResult = async (status: "sent" | "failed" | "uncertain", messageId: string | null, reason: string | null) => {
    const saved = await db.prepare(
      `UPDATE central_discord_stats_deliveries
        SET status = ?, message_id = ?, reason = ?, completed_at = ?
        WHERE guild_id = ? AND channel_id = ? AND period_start_utc = ? AND status = 'claimed'`,
    ).bind(status, messageId, reason, (options.now ?? new Date()).toISOString(), guildId, channelId, periodStart).run();
    if (saved.success !== true || saved.meta.changes !== 1) throw new Error("receipt_not_saved");
  };

  let failure: "rejected" | "uncertain" = "uncertain";
  let redirectBlocked = false;
  let messageId: string | undefined;
  try {
    const response = await (options.request ?? fetch)(`${DISCORD_API_BASE}/channels/${channelId}/messages`, {
      method: "POST",
      headers: { authorization: `Bot ${botToken}`, "content-type": "application/json" },
      // Keep the bot token on the fixed Discord endpoint; manual mode works on our Pages compatibility date.
      redirect: "manual",
      signal: AbortSignal.timeout(DISCORD_REQUEST_TIMEOUT_MS),
      body: JSON.stringify(buildPayload(snapshot, nonce)),
    });
    if (response.status >= 300 && response.status < 400) {
      // Treat an unexpected response to a POST as uncertain and retain the no-replay receipt.
      redirectBlocked = true;
    } else if (response.ok) {
      const body = await response.json() as { id?: unknown; channel_id?: unknown } | null;
      if (body && isSnowflake(body.id) && body.channel_id === channelId) messageId = body.id;
    } else if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      failure = "rejected";
    }
  } catch {
    // A timed-out POST may have succeeded. Never send a replacement.
  }
  try {
    if (messageId) {
      await storeResult("sent", messageId, null);
      return { status: "sent", channelId, messageId };
    }
    const reason = redirectBlocked ? "central_stats_discord_redirect"
      : failure === "rejected" ? "central_stats_discord_rejected" : "central_stats_delivery_uncertain";
    await storeResult(failure === "rejected" ? "failed" : "uncertain", null, reason);
    return { status: "failed", reason };
  } catch {
    // The durable claim still prevents any subsequent create for this week.
    return { status: "failed", reason: "central_stats_receipt_unconfirmed" };
  }
}

function parseWeeklySnapshot(row: SnapshotRow | null, nowMs: number): WeeklySnapshot | null {
  if (!row || !isFresh(row.generated_at, nowMs, MAX_SNAPSHOT_AGE_MS)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(row.payload_json);
  } catch {
    return null;
  }
  if (!isRecord(payload) || payload.access_level !== "preview" || payload.loggedIn !== false || payload.previewMode !== true
    || payload.is_locked !== true || payload.stale === true || !isRecord(payload.totals)
    || !isFresh(payload.lastSuccessfulAdmImportAt, nowMs, MAX_ADM_AGE_MS)) return null;

  // The protected snapshot prewarmer writes the preview builder directly; only
  // the public GET wraps it in live evidence and sets hasAdmData.
  const verifiedProducer = (payload.source === "live" && payload.hasAdmData === true)
    || payload.source === "last_known_adm_preview";
  if (!verifiedProducer) return null;

  const activeStatsServers = payload.totals.statsActiveServers;
  const killsTracked = payload.totals.killsTracked;
  const eventsTracked = payload.totals.totalEventsTracked;
  if (!isCount(activeStatsServers) || activeStatsServers === 0 || !isCount(killsTracked) || !isCount(eventsTracked) || eventsTracked === 0 || eventsTracked < killsTracked) return null;
  return { generatedAt: row.generated_at, admSyncedAt: payload.lastSuccessfulAdmImportAt, activeStatsServers, killsTracked, eventsTracked };
}

function snapshotChangeKey(snapshot: WeeklySnapshot) {
  // A new poll or import timestamp alone is not new stats.
  return JSON.stringify([snapshot.activeStatsServers, snapshot.killsTracked, snapshot.eventsTracked]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isSnowflake(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{16,19}$/.test(value);
}

function isFresh(value: unknown, nowMs: number, maxAgeMs: number): value is string {
  if (typeof value !== "string") return false;
  const timeMs = Date.parse(value);
  return Number.isFinite(timeMs) && timeMs <= nowMs && nowMs - timeMs <= maxAgeMs;
}

async function stableNonce(guildId: string, channelId: string, periodStart: string) {
  const key = new TextEncoder().encode(`dzn-central-stats:weekly:${guildId}:${channelId}:${periodStart}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", key));
  return [...hash.slice(0, 12)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function buildPayload(snapshot: WeeklySnapshot, nonce: string) {
  const formatCount = (value: number) => value.toLocaleString("en-GB");
  return {
    nonce,
    enforce_nonce: true,
    allowed_mentions: { parse: [] },
    embeds: [{
      title: "DZN Network weekly stats snapshot",
      url: PUBLIC_SITE,
      description: "Current status and all-time totals from the public DZN stats. These are not activity totals for the last seven days.",
      color: 0x22d3ee,
      fields: [
        { name: "Active stats servers", value: formatCount(snapshot.activeStatsServers), inline: true },
        { name: "Kills tracked (all time)", value: formatCount(snapshot.killsTracked), inline: true },
        { name: "Events tracked (all time)", value: formatCount(snapshot.eventsTracked), inline: true },
        { name: "Latest ADM sync", value: `<t:${Math.floor(Date.parse(snapshot.admSyncedAt) / 1000)}:R>` },
      ],
      footer: { text: "DZN Network • public stats snapshot" },
      timestamp: new Date(snapshot.generatedAt).toISOString(),
    }],
  };
}
