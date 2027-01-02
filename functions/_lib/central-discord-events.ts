import { verifyDiscordPostingChannel } from "./discord-posting";
import { verifiedOptInPing } from "./central-discord-opt-in-pings";
import { discordPublicEventUrl } from "./discord-event-url";
import type { Env } from "./types";

// This destination is the official DZN community's season-events channel.
export const EVENT_GUILD_ID = "1504922257481531402";
export const EVENT_CHANNEL_ID = "1505516532799897650";
const EVENT_TYPE = "central_competitive_event_ready";
const PREFIX = "central-event-ready:";
const REMINDER_TYPE = "central_competitive_event_reminder";
const REMINDER_PREFIX = "central-event-reminder:";

type EventEnv = Env & { DZN_EVENT_ANNOUNCEMENTS_DISABLED?: string; DZN_EVENT_REMINDERS_DISABLED?: string; DZN_DISCORD_OPT_IN_PINGS_ENABLED?: string };
type ReadyEvent = { id: string; name: string; slug: string; starts_at: string; ends_at: string; mode: "announcement" | "reminder" };
type Options = { now?: Date; allowReminders?: boolean; verifyChannel?: typeof verifyDiscordPostingChannel; request?: typeof fetch };

// Require two distinct, approved, same-category competitors with a recent
// online status. Old, private and merged listings do not qualify. This does
// not change competition eligibility or automatically create events.
const READY = `e.visibility = 'public' AND e.status IN ('registration_open','upcoming','full','live')
  AND length(e.id) BETWEEN 1 AND 100 AND e.id NOT GLOB '*[^a-zA-Z0-9_-]*'
  AND length(e.slug) BETWEEN 1 AND 120 AND e.slug NOT GLOB '*[^a-z0-9-]*'
  AND length(e.name) BETWEEN 3 AND 90
  AND julianday(e.starts_at) IS NOT NULL AND julianday(e.ends_at) > julianday(e.starts_at)
  AND julianday(e.ends_at) > julianday(?)
  AND (SELECT COUNT(DISTINCT s.id) FROM competitive_event_servers es
    JOIN linked_servers s ON s.id = es.server_id
    JOIN dzn_server_status_evidence c ON c.server_id = s.id
    WHERE es.event_id = e.id AND es.approved = 1
      AND es.category = e.category AND s.server_category = e.category
      AND s.status = 'live' AND s.lifecycle_status = 'active_live'
      AND s.listing_visibility = 'public' AND s.merged_into_server_id IS NULL
      AND s.competitive_enabled = 1 AND s.is_online = 1
      AND julianday(c.server_status_confirmed_at) BETWEEN julianday(?) - (15.0 / 1440) AND julianday(?)
  ) >= 2`;

// Only remind for a previously confirmed announcement, between five and
// sixty minutes before the start. Suppress reminders immediately following
// the announcement to avoid back-to-back pings.
const REMINDER_READY = ` AND e.status IN ('registration_open','upcoming','full')
  AND datetime(e.starts_at) >= datetime(?, '+5 minutes')
  AND datetime(e.starts_at) <= datetime(?, '+60 minutes')
  AND EXISTS (SELECT 1 FROM discord_announcement_posts announced
    WHERE announced.dedupe_key = ? || e.id AND announced.event_type = 'central_competitive_event_ready'
      AND announced.channel_id = '${EVENT_CHANNEL_ID}' AND announced.status = 'sent'
      AND length(announced.message_id) BETWEEN 17 AND 20 AND announced.message_id NOT GLOB '*[^0-9]*'
      AND datetime(announced.updated_at) <= datetime(?, '-10 minutes'))`;

export function eventAnnouncementDue(now: Date) {
  return Number.isFinite(now.getTime()) && now.getUTCMinutes() < 5;
}

export async function verifyEventAnnouncementDestination(env: Env, verify: typeof verifyDiscordPostingChannel = verifyDiscordPostingChannel) {
  try {
    const channel = await verify(env, EVENT_GUILD_ID, EVENT_CHANNEL_ID);
    return Boolean(channel && channel.channel_id === EVENT_CHANNEL_ID && channel.channel_type === "text" && channel.permission_source !== "unknown"
      && channel.can_view && channel.can_send && channel.can_embed && channel.can_read_history && channel.can_post);
  } catch { return false; }
}

export async function publishReadyDiscordEvent(env: EventEnv, options: Options = {}) {
  return publishDiscordEvent(env, options, "announcement");
}

/** At most one reminder per event, only for members who opted into event pings. */
export async function publishDiscordEventReminder(env: EventEnv, options: Options = {}) {
  return publishDiscordEvent(env, options, "reminder");
}

async function publishDiscordEvent(env: EventEnv, options: Options, mode: "announcement" | "reminder") {
  const now = options.now ?? new Date();
  if (env.DZN_EVENT_ANNOUNCEMENTS_DISABLED === "true" || !eventAnnouncementDue(now) ||
      (mode === "reminder" && (env.DZN_EVENT_REMINDERS_DISABLED === "true" || env.DZN_DISCORD_OPT_IN_PINGS_ENABLED !== "true"))) {
    return { status: "no_op", reason: "not_due_or_disabled" } as const;
  }
  const token = env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim();
  if (!env.DB || !token) return { status: "failed", reason: "not_configured" } as const;
  const db = env.DB;
  const timestamp = now.toISOString();
  let event: ReadyEvent | null;
  try {
    const remindersAllowed = env.DZN_DISCORD_OPT_IN_PINGS_ENABLED === "true" && env.DZN_EVENT_REMINDERS_DISABLED !== "true";
    const announcementQuery = `SELECT e.id, e.name, e.slug, e.starts_at, e.ends_at, 'announcement' AS mode
      FROM competitive_events e WHERE ${READY}
      AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts p WHERE p.dedupe_key = ? || e.id)`;
    const reminderQuery = `SELECT e.id, e.name, e.slug, e.starts_at, e.ends_at, 'reminder' AS mode
      FROM competitive_events e WHERE ${READY} ${REMINDER_READY}
      AND NOT EXISTS (SELECT 1 FROM discord_announcement_posts p WHERE p.dedupe_key = ? || e.id)`;
    const includeAnnouncements = mode === "announcement";
    const includeReminders = remindersAllowed && (mode === "reminder" || options.allowReminders === true);
    const queries = [includeAnnouncements ? announcementQuery : "", includeReminders ? reminderQuery : ""].filter(Boolean);
    const bindings: string[] = [];
    if (includeAnnouncements) bindings.push(timestamp, timestamp, timestamp, PREFIX);
    if (includeReminders) bindings.push(timestamp, timestamp, timestamp, timestamp, timestamp, PREFIX, timestamp, REMINDER_PREFIX);
    event = await db.prepare(`SELECT * FROM (${queries.join(" UNION ALL ")})
      ORDER BY CASE mode WHEN 'announcement' THEN 0 ELSE 1 END, julianday(starts_at), id LIMIT 1`).bind(...bindings).first<ReadyEvent>();
  } catch {
    return { status: "failed", reason: "storage_unavailable" } as const;
  }
  if (!event) return { status: "no_op", reason: "no_ready_event" } as const;
  const selectedMode = event.mode;
  if (selectedMode !== "announcement" && selectedMode !== "reminder") return { status: "failed", reason: "invalid_event" } as const;
  const prefix = selectedMode === "reminder" ? REMINDER_PREFIX : PREFIX;
  const eventType = selectedMode === "reminder" ? REMINDER_TYPE : EVENT_TYPE;
  const reminderFilter = selectedMode === "reminder" ? REMINDER_READY : "";
  const claimReminderParams = selectedMode === "reminder" ? [timestamp, timestamp, PREFIX, timestamp] : [];
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(event.id) || !/^[a-z0-9-]{1,120}$/.test(event.slug)
    || typeof event.name !== "string" || event.name.length < 3 || event.name.length > 90) {
    return { status: "failed", reason: "invalid_event" } as const;
  }
  const eventUrl = discordPublicEventUrl(event.slug);
  if (!eventUrl) return { status: "failed", reason: "invalid_event" } as const;
  const name = event.name.replace(/[@<>`*_~|\[\]\\]/g, "").replace(/\s+/g, " ").trim() || "DZN event";
  let channel;
  try { channel = await (options.verifyChannel ?? verifyDiscordPostingChannel)(env, EVENT_GUILD_ID, EVENT_CHANNEL_ID); }
  catch { return { status: "failed", reason: "destination_not_verified" } as const; }
  if (!channel || !await verifyEventAnnouncementDestination(env, async () => channel)) return { status: "failed", reason: "destination_not_verified" } as const;
  const pingRole = env.DZN_DISCORD_OPT_IN_PINGS_ENABLED === "true"
    ? await verifiedOptInPing("events", token, channel, options.request ?? fetch) : null;
  if (env.DZN_DISCORD_OPT_IN_PINGS_ENABLED === "true" && !pingRole) return { status: "failed", reason: "opt_in_ping_not_verified" } as const;

  const key = prefix + event.id;
  try {
    // Atomic claim repeats readiness in the same database write. A crash or
    // ambiguous Discord response leaves a durable claim, never an auto-retry.
    const claim = await db.prepare(`INSERT OR IGNORE INTO discord_announcement_posts
      (id, event_type, channel_id, dedupe_key, status, created_at, updated_at)
      SELECT ?, ?, ?, ?, 'claimed', ?, ? FROM competitive_events e WHERE e.id = ?
        AND e.name = ? AND e.slug = ? AND e.starts_at = ? AND e.ends_at = ? AND ${READY} ${reminderFilter}`)
      .bind(key, eventType, EVENT_CHANNEL_ID, key, timestamp, timestamp, event.id, event.name, event.slug,
        event.starts_at, event.ends_at, timestamp, timestamp, timestamp, ...claimReminderParams).run();
    if (!claim.success || (claim.meta.changes !== 0 && claim.meta.changes !== 1)) return { status: "failed", reason: "claim_failed" } as const;
    if (claim.meta.changes === 0) return { status: "no_op", reason: "already_handled_or_not_ready" } as const;
  } catch { return { status: "failed", reason: "claim_failed" } as const; }

  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  const nonce = [...hash.slice(0, 12)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  let messageId: string | null = null;
  let status: "sent" | "failed" | "uncertain" = "uncertain";
  try {
    const response = await (options.request ?? fetch)(`https://discord.com/api/v10/channels/${EVENT_CHANNEL_ID}/messages`, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(3000),
      headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ nonce, enforce_nonce: true, ...(pingRole ? { content: `<@&${pingRole}>` } : {}),
        allowed_mentions: pingRole ? { parse: [], roles: [pingRole] } : { parse: [] }, embeds: [{
        // The tournament page supports dynamically created event slugs.
        title: name, url: eventUrl,
        description: selectedMode === "reminder"
          ? "This public DZN event starts soon. Sign in to see its details and participation information."
          : "A public DZN event is ready. Sign in to see its details and participation information.",
        fields: [{ name: "Starts", value: `<t:${Math.floor(Date.parse(event.starts_at) / 1000)}:F>` }],
        color: 0x22d3ee, footer: { text: "DZN Network • public event" },
      }] }),
    });
    if (response.ok) {
      const body = await response.json() as { id?: unknown; channel_id?: unknown };
      if (typeof body?.id === "string" && /^[1-9][0-9]{16,19}$/.test(body.id) && body.channel_id === EVENT_CHANNEL_ID) {
        messageId = body.id; status = "sent";
      }
    } else if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) status = "failed";
  } catch { /* A timeout may mean Discord accepted the post. Never retry it. */ }
  try {
    const result = await db.prepare(`UPDATE discord_announcement_posts SET status = ?, message_id = ?, failure_reason = ?, updated_at = ?
      WHERE dedupe_key = ? AND status = 'claimed'`).bind(status, messageId, status === "sent" ? null : "delivery_" + status, new Date().toISOString(), key).run();
    if (!result.success || result.meta.changes !== 1) return { status: "failed", reason: "receipt_unconfirmed" } as const;
  } catch { return { status: "failed", reason: "receipt_unconfirmed" } as const; }
  return status === "sent" ? { status: "sent" } as const : { status: "failed", reason: "delivery_" + status } as const;
}
