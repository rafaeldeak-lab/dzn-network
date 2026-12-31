import { reserveDiscordFinderRead } from "./discord-server-finder";

const unavailable = "Your DZN profile is temporarily unavailable. Open <https://dayz-network.com/player> to try again.";
const unpublished = "You do not have a published DZN profile yet. Sign in to <https://dayz-network.com/player> to manage your profile and privacy settings.";

/** Look up only the Discord-signed caller's published profile; never change its visibility. */
export async function getDiscordPlayerProfile(discordId: unknown, db?: D1Database, now = Date.now()): Promise<string> {
  if (typeof discordId !== "string" || !/^\d{17,20}$/.test(discordId) || !db || !Number.isFinite(now)) return unavailable;
  try {
    if (!await reserveDiscordFinderRead(db, now)) return "DZN profiles are busy right now. Please try again later.";
    const rows = await db.prepare(`SELECT p.handle FROM users u
      JOIN player_public_profiles p ON p.user_id = u.id
      JOIN player_profile_privacy_preferences privacy ON privacy.user_id = u.id
      WHERE u.discord_id = ? AND p.status = 'active' AND privacy.public_profile_enabled = 1 LIMIT 2`)
      .bind(discordId).all<{ handle: unknown }>();
    if (!rows.success || !Array.isArray(rows.results)) return unavailable;
    if (rows.results.length === 0) return unpublished;
    if (rows.results.length !== 1) return unavailable;
    const handle = rows.results[0]?.handle;
    if (typeof handle !== "string" || !/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(handle)) return unavailable;
    return `**Your DZN player profile**\n<https://dayz-network.com/players/${handle}>\nManage your profile and privacy: <https://dayz-network.com/player>`;
  } catch { return unavailable; }
}
