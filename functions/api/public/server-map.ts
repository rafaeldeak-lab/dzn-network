import { formatPublicServerName } from "../../../lib/public-display-text";
import { publicServerPlatform } from "../../../lib/public-server-platform";
import { nitradoStatusLabel, publicServerStatusEvidence, SERVER_STATUS_EVIDENCE_MAX_AGE_MS } from "../../../lib/public-server-status";
import { currentServer, hostingLocation, type MapServer } from "../../../lib/server-map";
import { listingMode } from "../../../lib/server-modes";
import { publicMapLabel } from "../../../lib/showcase-labels";
import { json, methodNotAllowed } from "../../_lib/http";
import { publicCacheHeaders } from "../../_lib/performance";
import { PUBLIC_PLAYER_COUNT_FRESHNESS_MS } from "../../_lib/player-counts";
import { readServerShowcaseAccess } from "../../_lib/server-showcase-access";
import type { PagesFunction } from "../../_lib/types";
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

export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "GET") return methodNotAllowed();
  try {
    const rows = await readMapListings(env);
    const now = Date.now();
    const servers = await Promise.all(rows.filter(row => /^[a-z0-9_-]+$/i.test(row.public_slug ?? "")).map(async row => {
      const access = await readServerShowcaseAccess(env, row.id, row);
      return mapListing(row, access.listing.listingPlanKey === "pro", now);
    }));
    return json({ ok: true, servers, now }, { headers: publicCacheHeaders({ maxAge: 15, staleWhileRevalidate: 15 }) });
  } catch {
    return json({ ok: false, servers: [] }, { status: 503 });
  }
};
