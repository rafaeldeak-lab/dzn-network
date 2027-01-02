import { reserveDiscordFinderRead } from "./discord-server-finder";
import { effectiveEntitlementPlan, normalizePlanKey } from "./plans";
import { nitradoStatusLabel, publicServerStatusEvidence } from "../../lib/public-server-status";

const unavailable = "Pro server details are temporarily unavailable. Try again later or open <https://dayz-network.com/dashboard>.";
const denied = "This private tool is for server owners with an active DZN Pro plan. Manage your plan at <https://dayz-network.com/dashboard>.";

function confirmedStatus(row: { link_status: unknown; lifecycle_status: unknown; server_status: unknown; confirmed_at: unknown }, now: number): string {
  if (row.lifecycle_status === "legacy_offline" || row.lifecycle_status === "final_sync_complete" || row.link_status === "inactive") return "Legacy / offline (historical)";
  if (typeof row.link_status !== "string" || !row.link_status.trim()) return "Status unavailable";
  if (row.link_status.trim().toLowerCase() !== "live") return "Setup incomplete";
  if (typeof row.lifecycle_status !== "string" || !["active_live", "active_degraded", "nitrado_upstream_down", "stale_monitoring"].includes(row.lifecycle_status)) return "Status unavailable";
  const evidence = typeof row.confirmed_at === "string" ? publicServerStatusEvidence(row.confirmed_at, now) : null;
  const label = typeof row.server_status === "string" ? nitradoStatusLabel(row.server_status) : null;
  if (!evidence?.isFresh || !label) return "Status unavailable";
  return `Last confirmed ${label} <t:${Math.floor(evidence.confirmedAt / 1000)}:R>`;
}

/** Resolve both identity and guild from Discord's verified interaction, never a role or supplied server ID. */
export async function getDiscordProServers(discordId: unknown, guildId: unknown, permissions: unknown, db?: D1Database, now = Date.now()): Promise<string> {
  if (typeof discordId !== "string" || !/^\d{17,20}$/.test(discordId) || typeof guildId !== "string" || !/^\d{17,20}$/.test(guildId) || !db || !Number.isFinite(now)) return unavailable;
  try {
    // Discord signs the current member's permission bitfield with the interaction.
    // A saved guild link or a role by itself is never proof of present authority.
    if (typeof permissions !== "string" || !/^\d{1,20}$/.test(permissions)) return unavailable;
    const bits = BigInt(permissions);
    if ((bits & ((BigInt(1) << BigInt(3)) | (BigInt(1) << BigInt(5)))) === BigInt(0)) return "You need permission to manage this Discord server to use its Pro tools.";
    if (!await reserveDiscordFinderRead(db, now)) return "DZN server tools are busy right now. Please try again later.";
    const result = await db.prepare(`SELECT b.plan_key, b.plan_status, s.id AS server_id, s.server_name,
        s.status AS link_status, s.lifecycle_status, s.server_status, evidence.server_status_confirmed_at AS confirmed_at
      FROM users u JOIN owner_billing_accounts b ON b.discord_user_id = u.discord_id
      LEFT JOIN linked_servers s ON s.user_id = u.id AND s.guild_id = ?
        AND lower(COALESCE(s.status, 'pending')) NOT IN ('deleted', 'merged', 'suspended')
        AND COALESCE(s.merged_into_server_id, '') = ''
        AND EXISTS (SELECT 1 FROM discord_guilds g WHERE g.id = s.discord_guild_id
          AND g.guild_id = s.guild_id AND g.owner_user_id = u.id)
      LEFT JOIN dzn_server_status_evidence evidence ON evidence.server_id = s.id
      WHERE u.discord_id = ? ORDER BY s.id LIMIT 6`).bind(guildId, discordId).all<{
        plan_key: unknown; plan_status: unknown; server_id: unknown; server_name: unknown;
        link_status: unknown; lifecycle_status: unknown; server_status: unknown; confirmed_at: unknown;
      }>();
    if (!result.success || !Array.isArray(result.results) || result.results.length > 6) return unavailable;
    if (!result.results.length) return denied;
    const first = result.results[0];
    if (!first || typeof first.plan_key !== "string" || typeof first.plan_status !== "string") return unavailable;
    const rawPlan = first.plan_key.trim().toLowerCase(), rawStatus = first.plan_status.trim().toLowerCase();
    if (!["free", "starter", "pro", "premium", "network", "partner"].includes(rawPlan)) return unavailable;
    const plan = effectiveEntitlementPlan(normalizePlanKey(rawPlan), rawStatus);
    if (plan !== "pro" && plan !== "premium") return denied;
    if (result.results.some(row => row.plan_key !== first.plan_key || row.plan_status !== first.plan_status)) return unavailable;
    const servers = result.results.filter(row => row.server_id !== null);
    if (!servers.length) return "**Pro server tools**\nNo server owned by this Discord account is connected to this Discord server. Check your connections in <https://dayz-network.com/dashboard>.";
    const names = servers.slice(0, 5).map(row => typeof row.server_id === "string" && typeof row.server_name === "string"
      ? row.server_name.replace(/[^\p{L}\p{N} '.,&()-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 70) : "");
    if (names.some(name => !name)) return unavailable;
    return ["**Your Pro servers in this Discord**", ...names.map((name, index) => `• ${name} — ${confirmedStatus(servers[index], now)}`),
      ...(servers.length > 5 ? ["More servers are available in the dashboard."] : []),
      "Manage connections and tools: <https://dayz-network.com/dashboard>"].join("\n");
  } catch { return unavailable; }
}
