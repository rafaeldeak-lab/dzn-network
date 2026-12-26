import { formatPublicServerName } from "../../../lib/public-display-text";
import { publicServerPlatform } from "../../../lib/public-server-platform";
import { nitradoStatusLabel, publicServerStatusEvidence, SERVER_STATUS_EVIDENCE_MAX_AGE_MS } from "../../../lib/public-server-status";
import { currentServer, hostingLocation, type MapServer } from "../../../lib/server-map";
import { listingMode } from "../../../lib/server-modes";
import { publicMapLabel } from "../../../lib/showcase-labels";
import { json, methodNotAllowed } from "../../_lib/http";
import { publicCacheHeaders } from "../../_lib/performance";
import { directoryPage, summarize, type MapSummary } from "../../../lib/server-map-directory";
import { PUBLIC_PLAYER_COUNT_FRESHNESS_MS } from "../../_lib/player-counts";
import { readServerShowcaseAccess } from "../../_lib/server-showcase-access";
import type { Env, PagesFunction } from "../../_lib/types";
import { readMapListings } from "./server-rail";

type Listing = Awaited<ReturnType<typeof readMapListings>>[number];

// Both sessions use the same public projection. No provider IDs, raw geography,
// addresses, log names, private stats or plan details cross this boundary.
export function mapListing(row: Listing, pro: boolean, now: number): MapServer {
  const evidence = publicServerStatusEvidence(row.server_status_confirmed_at, now);
  const checked = Date.parse(row.player_count_last_checked_at ?? "");
  const platform = publicServerPlatform(row.platform, row.last_processed_file);
  const text = (label: string) => /(?:\d{1,3}\.){3}\d{1,3}|[a-f0-9]{0,4}::[a-f0-9:]+|(?:[a-f0-9]{1,4}:){3}/i.test(label) ? "" : label;
  return currentServer({
    slug: row.public_slug!,
    name: text(formatPublicServerName(row.server_name)) || "DZN server",
    platform: platform === "PlayStation" ? "PSN" : platform === "Xbox" ? "Xbox" : "Platform unconfirmed",
    mode: listingMode(row.server_type)?.label ?? "Mode unconfirmed",
    map: text(publicMapLabel(row.map_name)) || "Map unconfirmed",
    location: hostingLocation(row.geo_source, row.geo_country, row.geo_city),
    pro,
    state: evidence?.isFresh ? nitradoStatusLabel(row.server_status) ?? "Unconfirmed" : "Unconfirmed",
    statusUntil: evidence ? evidence.confirmedAt + SERVER_STATUS_EVIDENCE_MAX_AGE_MS : 0,
    players: row.player_count_status === "fresh" ? row.current_players : null,
    capacity: row.max_players,
    playersUntil: checked <= now ? checked + PUBLIC_PLAYER_COUNT_FRESHNESS_MS : 0,
  }, now);
}

const TTL = 15;
type Data = { now: number; servers: MapServer[] };

// Keep only the sanitized public projection, in a dedicated per-origin cache.
// No cookies, user requests, raw listing rows or arbitrary search keys are stored.
async function read<T extends { now: number }>(cache: Cache | undefined, key: string) {
  try {
    const hit = await cache?.match(key);
    if (!hit) return;
    const value = await hit.json() as T;
    const age = Date.now() - value.now;
    if (age >= 0 && age < TTL * 1000) return value;
  } catch { /* Cache misses and failures both fall back to the public read. */ }
}

async function store(cache: Cache | undefined, key: string, data: Data | MapSummary) {
  if (!cache) return;
  try {
    await cache.put(key, json(data, { headers: { "Cache-Control": "public, max-age=" + TTL } }));
  } catch { /* A cache outage must not hide public servers. */ }
}

async function publicRows(env: Env): Promise<Data> {
  const rows = await readMapListings(env);
  const now = Date.now();
  const servers = await Promise.all(rows.filter(row => /^[a-z0-9_-]+$/i.test(row.public_slug ?? "")).map(async row => {
    const access = await readServerShowcaseAccess(env, row.id, row);
    return mapListing(row, access.listing.listingPlanKey === "pro", now);
  }));
  return { now, servers };
}

export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "GET") return methodNotAllowed();
  const url = new URL(request.url);
  const params = url.searchParams;
  const ids = params.get("places") ?? "";
  if (ids.length > 64 || (ids && !/^-?\d{1,2}(,-?\d{1,2})*$/.test(ids)) || (params.get("q")?.length ?? 0) > 96) {
    return json({ ok: false }, { status: 400 });
  }
  try {
    const cache = typeof caches === "undefined" ? undefined : await caches.open("dzn-map-v2").catch(() => undefined);
    const key = url.origin + "/api/public/server-map/";
    const summaryOnly = params.get("view") === "summary";
    let summary = summaryOnly ? await read<MapSummary>(cache, key + "totals") : undefined;
    if (!summary) {
      let data = await read<Data>(cache, key + "rows");
      if (!data) {
        data = await publicRows(env);
        summary = summarize(data.servers, data.now);
        await Promise.all([store(cache, key + "rows", data), store(cache, key + "totals", summary)]);
      }
      if (!summaryOnly) {
        return json({ ok: true, ...directoryPage(data.servers, params, Date.now()) });
      }
      summary ??= summarize(data.servers, data.now);
    }
    const at = Date.now();
    const remaining = Math.max(0, TTL - Math.ceil((at - summary.now) / 1000));
    return json({ ok: true, ...summary, now: at }, { headers: publicCacheHeaders({ maxAge: remaining }) });
  } catch {
    return json({ ok: false, servers: [] }, { status: 503 });
  }
};
