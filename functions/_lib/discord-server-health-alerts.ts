import { verifyDiscordPostingChannel } from "./discord-posting";
import type { Env } from "./types";

type HealthEnv = Env & { DZN_DISCORD_HEALTH_ALERTS_ENABLED?: string };
type Candidate = { server_id: string; owner_id: string; guild_id: string; channel_id: string; revision: string;
  name: string; raw_status: string; evidence_at: string; last_state: string | null; state_revision: string | null; delivery_state: string | null };
type Options = { now?: Date; verify?: typeof verifyDiscordPostingChannel; request?: typeof fetch };

const ONLINE = "'started','online','running','active'";
const OFFLINE = "'stopped','offline','suspended'";
const statusSql = `CASE WHEN lower(trim(s.server_status)) IN (${ONLINE}) THEN 'online'
  WHEN lower(trim(s.server_status)) IN (${OFFLINE}) THEN 'offline' ELSE NULL END`;

// At most one scheduled scan per 15-minute UTC slot and 2,976 per calendar
// month. This bounds scan starts, not Cloudflare rows read, CPU or charges.
export async function claimDiscordHealthAlertTick(env: HealthEnv, scheduled: Date): Promise<boolean> {
  if (env.DZN_DISCORD_HEALTH_ALERTS_ENABLED !== "true" || !env.DB || !Number.isFinite(scheduled.getTime())
    || scheduled.getUTCMinutes() % 15 !== 0 || scheduled.getUTCSeconds() !== 0 || scheduled.getUTCMilliseconds() !== 0) return false;
  const slot = scheduled.toISOString().slice(0, 16), month = slot.slice(0, 7);
  try {
    const result = await env.DB.prepare(`INSERT INTO discord_server_health_alert_budget (id, month, last_slot, checks)
      VALUES (1, ?, ?, 1)
      ON CONFLICT(id) DO UPDATE SET month=excluded.month, last_slot=excluded.last_slot,
        checks=CASE WHEN month=excluded.month THEN checks+1 ELSE 1 END
      WHERE excluded.last_slot > last_slot AND (month < excluded.month OR (month=excluded.month AND checks < 2976))`)
      .bind(month, slot).run();
    return result.success === true && result.meta.changes === 1;
  } catch { return false; }
}

/** One owner-selected destination and at most one state change per invocation. */
export async function publishDiscordServerHealthAlert(env: HealthEnv, options: Options = {}) {
  if (env.DZN_DISCORD_HEALTH_ALERTS_ENABLED !== "true") return { status: "no_op", reason: "disabled" } as const;
  const db = env.DB, now = options.now ?? new Date();
  const token = env.DISCORD_BOT_TOKEN?.trim().replace(/^Bot\s+/i, "").trim();
  if (!db || !token || !Number.isFinite(now.getTime())) return { status: "failed", reason: "not_configured" } as const;
  const timestamp = now.toISOString();
  try {
    // The protected scheduler claim also owns a durable round-robin cursor.
    // Read at most 25 opted-in IDs per tick rather than scanning every server.
    const slot = timestamp.slice(0, 16);
    const budget = await db.prepare("SELECT last_slot, cursor_server_id FROM discord_server_health_alert_budget WHERE id = ?")
      .bind(1).first<{ last_slot: string; cursor_server_id: string }>();
    if (!budget || budget.last_slot !== slot || typeof budget.cursor_server_id !== "string") return { status: "no_op", reason: "budget_not_claimed" } as const;
    const fetchPage = (after: string) => db.prepare(`SELECT server_id FROM discord_server_health_alerts INDEXED BY idx_discord_server_health_alerts_enabled
      WHERE enabled=1 AND server_id>? ORDER BY server_id LIMIT 25`).bind(after).all<{ server_id: string }>();
    let page = await fetchPage(budget.cursor_server_id);
    if (!page.success || !Array.isArray(page.results)) return { status: "failed", reason: "page_unavailable" } as const;
    if (page.results.length === 0 && budget.cursor_server_id) page = await fetchPage("");
    if (!page.success || !Array.isArray(page.results)) return { status: "failed", reason: "page_unavailable" } as const;
    const ids = page.results.map(item => item.server_id);
    if (ids.length === 0) return { status: "no_op", reason: "no_confirmed_transition" } as const;
    if (ids.length > 25 || ids.some(id => typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id))) return { status: "failed", reason: "invalid_page" } as const;
    const placeholders = ids.map(() => "?").join(",");
    const row = await db.prepare(`SELECT s.id AS server_id, s.user_id AS owner_id, s.guild_id,
      c.channel_id, c.revision, s.server_name AS name, s.server_status AS raw_status,
      e.server_status_confirmed_at AS evidence_at, p.last_state, p.revision AS state_revision, p.delivery_state
      FROM discord_server_health_alerts c JOIN linked_servers s ON s.id = c.server_id
      JOIN discord_guilds g ON g.id = s.discord_guild_id AND g.guild_id = s.guild_id AND g.owner_user_id = s.user_id
      JOIN dzn_server_status_evidence e ON e.server_id = s.id
      LEFT JOIN discord_server_health_alert_state p ON p.server_id = s.id
      WHERE c.enabled = 1 AND c.server_id IN (${placeholders}) AND c.owner_user_id = s.user_id AND c.guild_id = s.guild_id
        AND lower(s.status) = 'live' AND s.lifecycle_status IN ('active_live','active_degraded','nitrado_upstream_down','stale_monitoring')
        AND COALESCE(s.merged_into_server_id,'') = '' AND ${statusSql} IS NOT NULL
        AND julianday(e.server_status_confirmed_at) BETWEEN julianday(?) - (15.0 / 1440) AND julianday(?)
        AND (p.server_id IS NULL OR (p.delivery_state IN ('baseline','sent') AND (p.revision != c.revision OR p.last_state != ${statusSql})))
      ORDER BY c.server_id LIMIT 1`).bind(...ids, timestamp, timestamp).first<Candidate>();
    // Advance to the selected server, or the end of an empty page. Other
    // servers get a turn even if a destination fails or a worker restarts.
    const nextCursor = row?.server_id ?? ids[ids.length - 1];
    const advance = await db.prepare(`UPDATE discord_server_health_alert_budget SET cursor_server_id=?
      WHERE id=1 AND last_slot=? AND cursor_server_id=?`).bind(nextCursor, slot, budget.cursor_server_id).run();
    if (!advance.success || advance.meta.changes !== 1) return { status: "no_op", reason: "cursor_changed" } as const;
    if (!row) return { status: "no_op", reason: "no_confirmed_transition" } as const;
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(row.server_id) || !/^\d{17,20}$/.test(row.guild_id) || !/^\d{17,20}$/.test(row.channel_id)
      || typeof row.revision !== "string" || row.revision.length > 100 || typeof row.name !== "string") return { status: "failed", reason: "invalid_configuration" } as const;
    const previous = row.state_revision === row.revision ? row.last_state : null;
    const state = ["started", "online", "running", "active"].includes(row.raw_status.trim().toLowerCase()) ? "online" : "offline";
    const baseline = previous === null && state === "online";
    if (!baseline) {
      const channel = await (options.verify ?? verifyDiscordPostingChannel)(env, row.guild_id, row.channel_id).catch(() => null);
      if (!channel || channel.channel_id !== row.channel_id || channel.channel_type !== "text" || channel.permission_source === "unknown"
        || !channel.can_view || !channel.can_send || !channel.can_embed || !channel.can_read_history || !channel.can_post) {
        return { status: "failed", reason: "destination_not_verified" } as const;
      }
    }
    // Recheck opt-in, owner, channel and exact evidence inside the atomic claim.
    const claim = await db.prepare(`INSERT INTO discord_server_health_alert_state
      (server_id, revision, last_state, evidence_at, delivery_state, updated_at)
      SELECT s.id, c.revision, ?, e.server_status_confirmed_at, ?, ? FROM linked_servers s
      JOIN discord_server_health_alerts c ON c.server_id = s.id
      JOIN discord_guilds g ON g.id = s.discord_guild_id AND g.guild_id = s.guild_id AND g.owner_user_id = s.user_id
      JOIN dzn_server_status_evidence e ON e.server_id = s.id
      WHERE s.id = ? AND s.user_id = ? AND s.guild_id = ? AND c.owner_user_id = s.user_id AND c.guild_id = s.guild_id
        AND c.enabled = 1 AND c.channel_id = ? AND c.revision = ? AND lower(s.status) = 'live'
        AND s.lifecycle_status IN ('active_live','active_degraded','nitrado_upstream_down','stale_monitoring')
        AND COALESCE(s.merged_into_server_id,'') = '' AND s.server_status = ? AND e.server_status_confirmed_at = ?
        AND julianday(e.server_status_confirmed_at) BETWEEN julianday(?) - (15.0 / 1440) AND julianday(?)
      ON CONFLICT(server_id) DO UPDATE SET revision=excluded.revision, last_state=excluded.last_state,
        evidence_at=excluded.evidence_at, delivery_state=excluded.delivery_state, updated_at=excluded.updated_at
      WHERE discord_server_health_alert_state.delivery_state IN ('baseline','sent')
        AND (discord_server_health_alert_state.revision != excluded.revision OR discord_server_health_alert_state.last_state != excluded.last_state)`)
      .bind(state, baseline ? "baseline" : "claimed", timestamp, row.server_id, row.owner_id, row.guild_id, row.channel_id,
        row.revision, row.raw_status, row.evidence_at, timestamp, timestamp).run();
    if (!claim.success) return { status: "failed", reason: "claim_failed" } as const;
    if (claim.meta.changes !== 1) return { status: "no_op", reason: "already_handled_or_changed" } as const;
    if (baseline) return { status: "no_op", reason: "online_baseline_recorded" } as const;
    // A change or opt-out while Discord permissions were checked blocks the post.
    const current = await db.prepare(`SELECT s.id FROM linked_servers s
      JOIN discord_server_health_alerts c ON c.server_id=s.id
      JOIN discord_guilds g ON g.id=s.discord_guild_id AND g.guild_id=s.guild_id AND g.owner_user_id=s.user_id
      JOIN dzn_server_status_evidence e ON e.server_id=s.id
      WHERE s.id=? AND s.user_id=? AND s.guild_id=? AND s.server_name=? AND lower(s.status)='live'
        AND s.lifecycle_status IN ('active_live','active_degraded','nitrado_upstream_down','stale_monitoring')
        AND COALESCE(s.merged_into_server_id,'')='' AND s.server_status=? AND e.server_status_confirmed_at=?
        AND c.enabled=1 AND c.owner_user_id=s.user_id AND c.guild_id=s.guild_id AND c.channel_id=? AND c.revision=?`)
      .bind(row.server_id, row.owner_id, row.guild_id, row.name, row.raw_status, row.evidence_at, row.channel_id, row.revision).first<{ id: string }>();
    if (!current) {
      await db.prepare(`UPDATE discord_server_health_alert_state SET delivery_state='failed', updated_at=?
        WHERE server_id=? AND revision=? AND delivery_state='claimed'`).bind(new Date().toISOString(), row.server_id, row.revision).run();
      return { status: "failed", reason: "configuration_or_evidence_changed" } as const;
    }
    // An ambiguous response stays blocked until reconciled: never duplicate on retry.
    let delivery = "uncertain";
    try {
      const name = row.name.replace(/[@<>`*_~|\[\]\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "DayZ server";
      const key = `${row.server_id}:${row.revision}:${row.evidence_at}:${state}`;
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
      const nonce = [...digest.slice(0, 12)].map(byte => byte.toString(16).padStart(2, "0")).join("");
      const response = await (options.request ?? fetch)(`https://discord.com/api/v10/channels/${row.channel_id}/messages`, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(3000),
        headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ nonce, enforce_nonce: true, allowed_mentions: { parse: [] }, embeds: [{
          title: state === "offline" ? "Server confirmed offline" : "Server confirmed back online",
          description: `${name}\nLast confirmed <t:${Math.floor(Date.parse(row.evidence_at) / 1000)}:R>.`,
          url: "https://dayz-network.com/dashboard", color: state === "offline" ? 0xf59e0b : 0x22c55e,
          footer: { text: "DZN Network • server health" },
        }] }),
      });
      if (response.ok) {
        const body = await response.json() as { id?: unknown; channel_id?: unknown };
        if (typeof body.id === "string" && /^\d{17,20}$/.test(body.id) && body.channel_id === row.channel_id) delivery = "sent";
      } else if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) delivery = "failed";
    } catch { /* The post may have reached Discord; never blindly retry. */ }
    const saved = await db.prepare(`UPDATE discord_server_health_alert_state SET delivery_state = ?, updated_at = ?
      WHERE server_id = ? AND revision = ? AND last_state = ? AND evidence_at = ? AND delivery_state = 'claimed'`)
      .bind(delivery, new Date().toISOString(), row.server_id, row.revision, state, row.evidence_at).run();
    if (!saved.success || saved.meta.changes !== 1) return { status: "failed", reason: "receipt_unconfirmed" } as const;
    return delivery === "sent" ? { status: "sent" } as const : { status: "failed", reason: `delivery_${delivery}` } as const;
  } catch { return { status: "failed", reason: "storage_unavailable" } as const; }
}
