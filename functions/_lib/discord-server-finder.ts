const DIRECTORY_URL = "https://dayz-network.com/api/public/servers";
const MAX_DIRECTORY_BYTES = 512 * 1024;
const UNAVAILABLE = "The server directory is temporarily unavailable. Try again or visit <https://dayz-network.com/servers>.";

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

function safeText(value: unknown, fallback: string) {
  if (typeof value !== "string") return fallback;
  const clean = value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/[@`*_~<>\[\]()|\\]/g, "").trim().slice(0, 80);
  return clean || fallback;
}

async function readDirectory(response: Response) {
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > MAX_DIRECTORY_BYTES) throw new Error("directory unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > MAX_DIRECTORY_BYTES) { await reader.cancel(); throw new Error("directory too large"); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

/** Uses only the signed-out directory response; never requests a user's session. */
export async function findPublicDiscordServers(filters: Filters, request: typeof fetch = fetch): Promise<string> {
  try {
    // Pages supports manual redirects; rejecting non-2xx below prevents following one.
    const response = await request(DIRECTORY_URL, { method: "GET", headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(2000) });
    const payload = await readDirectory(response);
    if (!payload || typeof payload !== "object") return UNAVAILABLE;
    const data = payload as { ok?: unknown; access_level?: unknown; servers?: unknown; error?: unknown; stale?: unknown };
    if (data.ok !== true || data.access_level !== "preview" || data.error || !Array.isArray(data.servers)) return UNAVAILABLE;
    const normalize = (s: unknown) => typeof s === "string" ? s.trim().toLowerCase() : "";
    const rows = data.servers.filter((item: unknown) => {
      if (!item || typeof item !== "object") return false;
      const server = item as Record<string, unknown>;
      return (!filters.platform || normalize(server.platform) === normalize(filters.platform)) &&
        (!filters.mode || normalize(server.server_type) === normalize(filters.mode)) &&
        (!filters.region || normalize(server.public_region_label).includes(normalize(filters.region)));
    }).slice(0, 5) as Record<string, unknown>[];
    const lines = rows.map((server) => {
      const name = safeText(server.server_name, "Unnamed server");
      const platform = safeText(server.platform, "Platform not listed");
      const mode = safeText(server.server_type, "Mode not listed");
      const region = safeText(server.public_region_label, "Region not listed");
      // Inline code prevents untrusted listing text from becoming clickable links or formatting.
      return `• \`${name}\` — \`${platform}\` · \`${mode}\` · \`${region}\``;
    });
    return ["**DZN server finder**", data.stale !== false ? "The directory may be showing saved information that is out of date." : "From the public DZN directory.",
      ...(lines.length ? lines : ["No public listings match those filters."]), "Browse and sign in for full details: <https://dayz-network.com/servers>"].join("\n");
  } catch { return UNAVAILABLE; }
}
