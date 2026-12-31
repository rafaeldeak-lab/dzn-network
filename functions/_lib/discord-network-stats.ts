import { reserveDiscordFinderRead } from "./discord-server-finder";

const UNAVAILABLE = "Network statistics are temporarily unavailable. Visit <https://dayz-network.com/leaderboards> for the latest information.";
const BUSY = "DZN statistics are busy right now. Please try again later.";
const MAX_BYTES = 512 * 1024;
const MAX_AGE = 24 * 60 * 60 * 1000;

type SnapshotRow = { payload_json: unknown; generated_at: unknown };
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const fresh = (v: unknown, now: number): v is string => {
  if (typeof v !== "string") return false;
  const date = Date.parse(v);
  return Number.isFinite(date) && date <= now && now - date <= MAX_AGE;
};

/** Only public aggregate statistics are used; no player or server identities. */
export function parseDiscordNetworkStats(row: SnapshotRow | null, now: number) {
  if (!row || !Number.isFinite(now) || !fresh(row.generated_at, now) || typeof row.payload_json !== "string" ||
      row.payload_json.length > MAX_BYTES || new TextEncoder().encode(row.payload_json).byteLength > MAX_BYTES) return null;
  let data: unknown;
  try { data = JSON.parse(row.payload_json); } catch { return null; }
  if (!isRecord(data) || data.access_level !== "preview" || data.loggedIn !== false || data.previewMode !== true ||
      data.is_locked !== true || data.stale === true || data.error || !fresh(data.lastSuccessfulAdmImportAt, now) || !isRecord(data.totals) ||
      !((data.source === "live" && data.hasAdmData === true) || data.source === "last_known_adm_preview")) return null;
  const { statsActiveServers, killsTracked, totalEventsTracked } = data.totals;
  if (!count(statsActiveServers) || statsActiveServers === 0 || !count(killsTracked) || !count(totalEventsTracked) ||
      totalEventsTracked === 0 || totalEventsTracked < killsTracked) return null;
  return { generatedAt: row.generated_at, admAt: data.lastSuccessfulAdmImportAt, servers: statsActiveServers,
    kills: killsTracked, events: totalEventsTracked };
}

export async function getDiscordNetworkStats(db?: D1Database, now = Date.now()): Promise<string> {
  try {
    if (!db || !Number.isFinite(now)) return UNAVAILABLE;
    // Shared with /dzn-find, so adding this command does not increase the fixed reservation ceiling.
    if (!await reserveDiscordFinderRead(db, now)) return BUSY;
    const row = await db.prepare("SELECT payload_json, generated_at FROM public_api_snapshots WHERE snapshot_key = ? AND access_level = ? LIMIT 1")
      .bind("home-stats:preview", "preview").first<SnapshotRow>();
    const stats = parseDiscordNetworkStats(row, now);
    if (!stats) return UNAVAILABLE;
    const time = (value: string) => new Date(value).toISOString().replace("T", " ").slice(0, 16) + " UTC";
    return ["**DZN network statistics**", `Public snapshot: ${time(stats.generatedAt)}; latest ADM import: ${time(stats.admAt)}.`,
      `Stats-enabled servers: ${stats.servers.toLocaleString("en-GB")}`,
      `Kills tracked (all time): ${stats.kills.toLocaleString("en-GB")}`,
      `Events tracked (all time): ${stats.events.toLocaleString("en-GB")}`,
      "These are network totals, not personal statistics or recent activity.",
      "View leaderboards: <https://dayz-network.com/leaderboards>"].join("\n");
  } catch { return UNAVAILABLE; }
}
