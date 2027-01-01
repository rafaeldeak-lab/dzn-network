import { SERVER_LIFECYCLE_PUBLIC_HISTORICAL_STATUSES, serverLifecycleInSql, serverLifecycleSqlExpression } from "../../lib/server-lifecycle";
import { publicServerPlatform } from "../../lib/public-server-platform";
import { listingMode } from "../../lib/server-modes";
import { formatPublicServerName } from "../../lib/public-display-text";

const MAX_DIRECTORY_BYTES = 512 * 1024;
const UNAVAILABLE = "The server directory is temporarily unavailable. Try again or visit <https://dayz-network.com/servers>.";
const BUSY = "The server finder is busy right now. Please try again later or visit <https://dayz-network.com/servers>.";
const HOURLY_LIMIT = 60;
const DAILY_LIMIT = 600;
const MAX_SNAPSHOT_AGE_MS = 24 * 60 * 60 * 1000;

type Option = { name?: unknown; type?: unknown; value?: unknown };
type Filters = { platform?: string; mode?: string; region?: string };

/** Only fixed option names and bounded values are accepted from Discord. */
export function parseServerFinderOptions(value: unknown): Filters | null {
  if (value === undefined) return {};
  if (!Array.isArray(value) || value.length > 3) return null;
  const filters: Filters = {};
  for (const item of value as Option[]) {
    if (!item || typeof item !== "object" || item.type !== 3 || typeof item.name !== "string" || typeof item.value !== "string") return null;
    if (item.name !== "platform" && item.name !== "mode" && item.name !== "region") return null;
    if (Object.hasOwn(filters, item.name)) return null;
    const text = item.value.trim();
    if (!text || text.length > 32 || /[\u0000-\u001f\u007f]/.test(text)) return null;
    if (item.name === "platform" && !["Xbox", "PlayStation", "PC"].includes(text)) return null;
    if (item.name === "mode" && !["survival", "deathmatch"].includes(text)) return null;
    filters[item.name] = text;
  }
  return filters;
}

function safeText(value: unknown, fallback: string, maxLength = 80) {
  if (typeof value !== "string") return fallback;
  const clean = value.replace(/[\u0000-\u001f\u007f\u0085\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/[@`*_~<>\[\]()|\\]/g, "").trim().slice(0, maxLength);
  return clean || fallback;
}

/** An atomic D1 update reserves one of the fixed, global hourly and daily slots. */
export async function reserveDiscordFinderRead(db: D1Database, now: number): Promise<boolean> {
  if (!Number.isFinite(now)) return false;
  const iso = new Date(now).toISOString();
  const day = iso.slice(0, 10);
  const hour = iso.slice(0, 13);
  const row = await db.prepare(`UPDATE discord_find_budget SET
    day_used = CASE WHEN day_key = ? THEN day_used + 1 ELSE 1 END,
    day_key = ?,
    hour_used = CASE WHEN hour_key = ? THEN hour_used + 1 ELSE 1 END,
    hour_key = ?
    WHERE id = 1 AND day_key <= ? AND hour_key <= ?
      AND (day_key <> ? OR day_used < ?)
      AND (hour_key <> ? OR hour_used < ?)
    RETURNING id`).bind(day, day, hour, hour, day, hour, day, DAILY_LIMIT, hour, HOURLY_LIMIT).first<{ id: number }>();
  return row?.id === 1;
}

type Snapshot = { servers: unknown[]; generatedAt: number };

export async function readPublicDiscordSnapshot(db: D1Database, now: number): Promise<Snapshot | null> {
  const row = await db.prepare("SELECT payload_json, generated_at FROM public_api_snapshots WHERE snapshot_key = ? AND access_level = ? LIMIT 1")
    .bind("servers:preview", "preview").first<{ payload_json: string; generated_at: string }>();
  if (!row || typeof row.payload_json !== "string" || typeof row.generated_at !== "string" || row.payload_json.length > MAX_DIRECTORY_BYTES ||
      new TextEncoder().encode(row.payload_json).length > MAX_DIRECTORY_BYTES) return null;
  const generatedAt = Date.parse(row.generated_at);
  if (!Number.isFinite(generatedAt) || generatedAt > now + 5 * 60 * 1000 || now - generatedAt > MAX_SNAPSHOT_AGE_MS) return null;
  const payload: unknown = JSON.parse(row.payload_json);
  if (!payload || typeof payload !== "object") return null;
  const data = payload as { ok?: unknown; access_level?: unknown; servers?: unknown; error?: unknown };
  if (data.ok !== true || data.access_level !== "preview" || data.error || !Array.isArray(data.servers)) return null;
  return { servers: data.servers, generatedAt };
}

/** Reads only the existing signed-out snapshot, after reserving a global budget slot. */
export async function findPublicDiscordServers(filters: Filters, db?: D1Database, now = Date.now()): Promise<string> {
  try {
    if (!db || !Number.isFinite(now)) return UNAVAILABLE;
    if (!await reserveDiscordFinderRead(db, now)) return BUSY;
    const snapshot = await readPublicDiscordSnapshot(db, now);
    if (!snapshot) return UNAVAILABLE;
    const normalize = (s: unknown) => typeof s === "string" ? s.trim().toLowerCase() : "";
    const candidates = snapshot.servers.filter((item: unknown) => {
      if (!item || typeof item !== "object") return false;
      const server = item as Record<string, unknown>;
      return (!filters.platform || normalize(server.platform) === normalize(filters.platform)) &&
        (!filters.mode || normalize(server.server_type) === normalize(filters.mode)) &&
        (!filters.region || normalize(server.public_region_label).includes(normalize(filters.region)));
    }).slice(0, 20) as Record<string, unknown>[];
    // A snapshot can outlive a change to a server's visibility. Re-read a
    // bounded set of current public rows and never display cached text for a
    // server that is now hidden, merged, or otherwise no longer public.
    const ids = [...new Set(candidates.map((row) => row.linked_server_id)
      .filter((id): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id)))];
    if (ids.length !== candidates.length) return UNAVAILABLE;
    const checked = ids.length ? await db.prepare(`SELECT linked_servers.id, linked_servers.public_slug,
      COALESCE(NULLIF(linked_servers.display_name, ''), NULLIF(linked_servers.hostname, ''), linked_servers.server_name, linked_servers.nitrado_service_name) AS server_name,
      COALESCE(NULLIF(linked_servers.server_category, ''), NULLIF(linked_servers.server_mode, ''), linked_servers.server_type) AS server_type,
      linked_servers.platform, linked_servers.public_region_label
      FROM linked_servers WHERE linked_servers.id IN (${ids.map(() => "?").join(",")})
      AND ${serverLifecycleSqlExpression("linked_servers")} IN (${serverLifecycleInSql(SERVER_LIFECYCLE_PUBLIC_HISTORICAL_STATUSES)})
      AND lower(COALESCE(linked_servers.listing_visibility, 'public')) != 'hidden'
      AND (linked_servers.merged_into_server_id IS NULL OR linked_servers.merged_into_server_id = '')`).bind(...ids).all<Record<string, unknown>>() : null;
    if (checked && (checked.success !== true || !Array.isArray(checked.results))) return UNAVAILABLE;
    const rows = checked?.results ?? [];
    const current = new Map(rows.map((row) => [row.id, row]));
    const matches = ids.flatMap<Record<string, unknown>>((id) => {
      const row = current.get(id);
      if (!row) return [];
      const platform = publicServerPlatform(typeof row.platform === "string" ? row.platform : null);
      const mode = listingMode(row.server_type)?.value ?? row.server_type;
      return (!filters.platform || normalize(platform) === normalize(filters.platform)) &&
        (!filters.mode || normalize(mode) === normalize(filters.mode)) &&
        (!filters.region || normalize(row.public_region_label).includes(normalize(filters.region))) ? [{ ...row, platform, server_type: mode }] : [];
    }).slice(0, 5);
    const lines = matches.map((server) => {
      const name = safeText(formatPublicServerName(typeof server.server_name === "string" ? server.server_name : null), "Unnamed server", 64);
      const platform = safeText(server.platform, "Not listed", 20);
      const mode = safeText(server.server_type, "Not listed", 20);
      const region = safeText(server.public_region_label, "Not listed", 32);
      // Only use the current visibility-checked row, never a cached slug or an
      // arbitrary URL. A missing or unsafe slug simply has no profile link.
      const slug = typeof server.public_slug === "string" && /^[a-z0-9-]{1,90}$/i.test(server.public_slug) ? server.public_slug : null;
      const profile = slug ? `\n  View profile: <https://dayz-network.com/servers/profile?slug=${encodeURIComponent(slug)}>` : "";
      // Inline code prevents untrusted listing text from becoming clickable links or formatting.
      return `• \`${name}\` — \`${platform}\` · \`${mode}\` · \`${region}\`${profile}`;
    });
    return ["**DZN server finder**", `Public directory snapshot from ${new Date(snapshot.generatedAt).toISOString().replace("T", " ").slice(0, 16)} UTC; it may be out of date.`,
      ...(lines.length ? lines : ["No public listings match those filters."]), "Browse and sign in for full details: <https://dayz-network.com/servers>"].join("\n");
  } catch { return UNAVAILABLE; }
}
