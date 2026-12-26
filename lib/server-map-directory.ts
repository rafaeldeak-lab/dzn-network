import { currentServer, locations, type MapServer } from "./server-map";

export const MAP_PAGE_SIZE = 20;
export const mapNumber = (n: number) => n.toLocaleString("en-GB");
export const emptyCounts = () => ({ total: 0, online: 0, offline: 0, pro: 0, players: 0, unknownPlayers: 0 });
export type Counts = ReturnType<typeof emptyCounts>;
export type MapFilter = "Online" | "Offline" | "Unconfirmed" | "";
export const statusGroup = (state: MapServer["state"]) =>
  state === "Online" || state === "Offline" ? state : "Unconfirmed";
export function combine(a: Counts, b: Counts): Counts {
  return { total: a.total + b.total, online: a.online + b.online, offline: a.offline + b.offline,
    pro: a.pro + b.pro, players: a.players + b.players, unknownPlayers: a.unknownPlayers + b.unknownPlayers };
}

type Expiry = [at: number, place: number, online: number, offline: number, players: number, unknownPlayers: number];
export type MapSummary = { now: number; places: [number, Counts][]; expiries: Expiry[] };
export type MapPage = { now: number; total: number; page: number; servers: MapServer[] };
const index = new Map<string, number>(locations.map((place, i) => [place.name, i]));
const placeOf = (row: MapServer) => index.get(row.location ?? "") ?? -1;

// Combine simultaneous expiries. Even a city with thousands of servers only
// needs one delta per second until the next poll, never one timer per listing.
export function summarize(servers: MapServer[], now: number): MapSummary {
  const places = new Map<number, Counts>();
  const changes = new Map<string, Expiry>();
  function change(at: number, place: number, online: number, offline: number, players: number, unknown: number) {
    if (at > now + 90000) return;
    const second = Math.floor(at / 1000) * 1000;
    const key = second + ":" + place;
    const delta: Expiry = changes.get(key) ?? [second, place, 0, 0, 0, 0];
    delta[2] += online;
    delta[3] += offline;
    delta[4] += players;
    delta[5] += unknown;
    changes.set(key, delta);
  }
  for (const row of servers) {
    const i = placeOf(row);
    const counts = places.get(i) ?? emptyCounts();
    places.set(i, counts);
    counts.total++;
    if (row.pro) counts.pro++;
    if (row.state === "Online") {
      counts.online++;
      counts.players += row.players ?? 0;
      if (row.players == null) counts.unknownPlayers++;
      const losesCount = row.players != null && row.playersUntil < row.statusUntil;
      if (losesCount) change(row.playersUntil, i, 0, 0, -row.players!, 1);
      change(row.statusUntil, i, -1, 0, losesCount ? 0 : -(row.players ?? 0), losesCount || row.players == null ? -1 : 0);
    } else if (row.state === "Offline") {
      counts.offline++;
      change(row.statusUntil, i, 0, -1, 0, 0);
    }
  }
  return { now, places: [...places], expiries: [...changes.values()].sort((a, b) => a[0] - b[0]) };
}

export function currentSummary(snapshot: MapSummary, now: number) {
  const groups = new Map(snapshot.places.map(([i, counts]) => [i, { ...counts }]));
  for (const [at, i, online, offline, players, unknown] of snapshot.expiries) {
    if (at > now) break;
    const group = groups.get(i)!;
    group.online += online;
    group.offline += offline;
    group.players += players;
    group.unknownPlayers += unknown;
  }
  return { groups, totals: [...groups.values()].reduce(combine, emptyCounts()) };
}

export function directoryPage(rows: MapServer[], params: URLSearchParams, now: number): MapPage {
  const ids = params.get("places");
  const places = ids ? new Set(ids.split(",").map(Number)) : null;
  const platform = params.get("platform"), mode = params.get("mode"), state = params.get("state");
  const pro = params.get("pro") === "1";
  const query = params.get("q")?.trim().toLowerCase();
  // Stable partitions retain the directory's existing priority within each tier.
  const tiers: MapServer[][] = [[], [], []];
  for (const row of rows) {
    if ((places && !places.has(placeOf(row))) || (pro && !row.pro) ||
      (platform && platform !== row.platform) || (mode && mode !== row.mode)) continue;
    const entry = row.statusUntil <= now || (row.players !== null && row.playersUntil <= now) ? currentServer(row, now) : row;
    if (state && statusGroup(entry.state) !== state) continue;
    if (query && ![row.name, row.location, row.platform, row.map, row.mode].some(v => v?.toLowerCase().includes(query))) continue;
    tiers[entry.state === "Online" ? entry.pro ? 0 : 1 : 2].push(entry);
  }
  const total = tiers.reduce((sum, rows) => sum + rows.length, 0);
  const page = Math.max(1, Math.min(Math.ceil(total / MAP_PAGE_SIZE), Math.trunc(Number(params.get("page"))) || 1));
  let skip = (page - 1) * MAP_PAGE_SIZE;
  const servers: MapServer[] = [];
  for (const tier of tiers) {
    if (skip >= tier.length) { skip -= tier.length; continue; }
    servers.push(...tier.slice(skip, skip + MAP_PAGE_SIZE - servers.length));
    if (servers.length === MAP_PAGE_SIZE) break;
    skip = 0;
  }
  return { now, total, page, servers };
}
