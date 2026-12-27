import { listingMode, SERVER_MODES, type ListingType } from "./server-modes";

export const PUBLIC_SERVER_DIRECTORY_MODES = SERVER_MODES.map((mode) => mode.type);
export type PublicServerDirectoryMode = ListingType;
export type PublicServerDirectoryFilter = "All" | PublicServerDirectoryMode;

export function normalizePublicServerDirectoryMode(value: unknown): PublicServerDirectoryMode | null {
  return listingMode(value)?.type ?? null;
}

export function matchesPublicServerDirectoryMode(value: unknown, filter: PublicServerDirectoryFilter) {
  return filter === "All" || normalizePublicServerDirectoryMode(value) === filter;
}

export function countPublicServerDirectoryModes(servers: readonly { server_type: unknown }[]) {
  const counts = { pvpServers: 0, pveServers: 0, deathmatchServers: 0, pvpPveServers: 0, survivalServers: 0 };
  for (const server of servers) {
    switch (normalizePublicServerDirectoryMode(server.server_type)) {
      case "PVP": counts.pvpServers++; break;
      case "PVE": counts.pveServers++; break;
      case "DEATHMATCH": counts.deathmatchServers++; break;
      case "PVP / PVE": counts.pvpPveServers++; break;
      case "SURVIVAL": counts.survivalServers++; break;
    }
  }
  return counts;
}
