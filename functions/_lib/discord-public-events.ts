import { reserveDiscordFinderRead } from "./discord-server-finder";
import { discordPublicEventUrl } from "./discord-event-url";

const unavailable = "DZN events are temporarily unavailable. Visit <https://dayz-network.com/events> to check again.";
const labels: Record<string, string> = { live: "Live", registration_open: "Registration open", upcoming: "Upcoming", standby: "Standby", full: "Full" };
type EventRow = { name: unknown; slug: unknown; status: unknown; starts_at: unknown };

/** Read only explicitly public, current event information; never invent event data. */
export async function getDiscordPublicEvents(db?: D1Database, now = Date.now()): Promise<string> {
  if (!db || !Number.isFinite(now)) return unavailable;
  try {
    if (!await reserveDiscordFinderRead(db, now)) return "DZN events are busy right now. Please try again later.";
    const timestamp = new Date(now).toISOString();
    const result = await db.prepare(`SELECT name, slug, status, starts_at FROM competitive_events
      WHERE visibility = 'public' AND status IN ('live','registration_open','upcoming','standby','full')
        AND (ends_at IS NULL OR datetime(ends_at) > datetime(?))
        AND (status IN ('live','standby') OR starts_at IS NULL OR datetime(starts_at) >= datetime(?))
      ORDER BY CASE status WHEN 'live' THEN 0 WHEN 'registration_open' THEN 1 WHEN 'upcoming' THEN 2 WHEN 'standby' THEN 3 ELSE 4 END,
        datetime(starts_at) ASC, id ASC LIMIT 4`).bind(timestamp, timestamp).all<EventRow>();
    if (!result.success || !Array.isArray(result.results) || result.results.length > 4) return unavailable;
    const lines = result.results.map((row) => {
      if (typeof row.name !== "string" || typeof row.status !== "string" || !Object.hasOwn(labels, row.status)) return null;
      const title = row.name.replace(/[^\p{L}\p{N} '.,&()-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 70);
      if (!title) return null;
      const rawTime = typeof row.starts_at === "string" ? row.starts_at.trim() : "";
      const utcTime = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(rawTime) ? rawTime.replace(" ", "T") + "Z" : rawTime;
      const parsed = Date.parse(utcTime);
      const seconds = Math.floor(parsed / 1000);
      // Discord renders these timestamps in each member's local timezone. Keep
      // the UTC value too, and never emit markup for an invalid or unknown time.
      const time = Number.isFinite(parsed) && seconds >= 0 && seconds <= 253402300799
        ? `<t:${seconds}:F> (<t:${seconds}:R>; ${new Date(parsed).toISOString().replace("T", " ").slice(0, 16)} UTC)`
        : "Start time not listed";
      const url = discordPublicEventUrl(row.slug);
      return `• ${title} — ${labels[row.status]} · ${time}${url ? `\n  Details (sign in): <${url}>` : ""}`;
    });
    if (lines.some((line) => line === null)) return unavailable;
    return ["**DZN events**", ...(lines.length ? lines : ["No public live or upcoming events are currently listed."]),
      "View event details: <https://dayz-network.com/events>"].join("\n");
  } catch { return unavailable; }
}
