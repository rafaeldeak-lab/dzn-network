import { parseAdmLines } from "./adm-parser";
import { sha256 } from "./crypto";
import { requireDb } from "./db";
import type { Env, NitradoService } from "./types";

// Pseudonymous routing identifiers, never credentials. The first also blocks
// publication independently of changes to the owner, guild or game metadata.
const rental = "XWSagQiJuKl6FjBgpKuooYrjhtdPQ-OhQOs3ZZk4X_Y";
const ownerGuildRental = "QZoU2jAwstr668chqUkTiUqbzFT7Prpiy7DLiUOUpC0";

export async function isPrivateRental(id: string | null) {
  return !!id && await sha256(id) === rental;
}

export function isDayZXbox(service: Pick<NitradoService, "game" | "platform">) {
  const game = service.game.trim().toLowerCase();
  const platform = service.platform?.trim() ?? "";
  return (game === "dayzxb" && !platform) ||
    ((game === "dayzxb" || game === "dayz") && /^(?:xbox(?:[ _-]?one)?|xb|x1)$/i.test(platform));
}

// Called only after the exact pilot identity and current Discord ownership have been verified.
export function canRefreshXboxLink(existing: { guild_id: string | null; status: string | null }, guildId: string) {
  return existing.guild_id === guildId && (existing.status === "pending" || existing.status === "live");
}

export async function matchesXboxRentalScope(userId: string, guildId: string, serviceId: string) {
  return Boolean(userId && guildId && serviceId)
    && await sha256(JSON.stringify([userId, guildId, serviceId])) === ownerGuildRental;
}

export async function privateXboxOwner(env: Env, userId: string, guildId: string, serviceId: string) {
  if (!await matchesXboxRentalScope(userId, guildId, serviceId)) return false;
  return Boolean(await requireDb(env).prepare(
    "SELECT 1 FROM discord_guilds WHERE owner_user_id = ? AND guild_id = ? AND is_owner = 1 LIMIT 1",
  ).bind(userId, guildId).first());
}

// Never return log text, gamertags, player IDs or locations. Count complete
// sessions only when the same player joins and later leaves the same log.
export function xboxSessionSummary(lines: string[]) {
  const start = lines.findLastIndex(line => /^\s*AdminLog started on \d{4}-\d{2}-\d{2} at \d{2}:\d{2}:\d{2}/i.test(line));
  if (start < 0) return null;
  const summary = { joins: 0, leaves: 0, sessions: 0, snapshots: 0, lastSessionSeconds: null as number | null };
  const online = new Map<string, number>();
  for (const event of parseAdmLines(lines.slice(start))) {
    if (event.eventType === "playerlist_snapshot") summary.snapshots++;
    if (event.eventType !== "player_connected" && event.eventType !== "player_disconnected") continue;
    const key = event.playerId ? "id:" + event.playerId : event.playerName ? "name:" + event.playerName : null;
    const time = Date.parse(event.occurredAt ?? "");
    if (!key || !Number.isFinite(time)) continue;
    if (event.eventType === "player_connected") {
      if (!online.has(key)) {
        online.set(key, time);
        summary.joins++;
      }
    } else {
      summary.leaves++;
      const joined = online.get(key);
      if (joined !== undefined && time > joined) {
        summary.sessions++;
        summary.lastSessionSeconds = (time - joined) / 1000;
      }
      online.delete(key);
    }
  }
  return summary;
}
