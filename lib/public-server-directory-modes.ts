export const PUBLIC_SERVER_DIRECTORY_MODES = ["PVP", "DEATHMATCH", "PVE", "PVP / PVE"] as const;
export type PublicServerDirectoryMode = (typeof PUBLIC_SERVER_DIRECTORY_MODES)[number];
export type PublicServerDirectoryFilter = "All" | PublicServerDirectoryMode;

/** Compatibility for legacy listing values, not a change to rules or stored server types. */
export function normalizePublicServerDirectoryMode(value: unknown): PublicServerDirectoryMode | null {
  if (typeof value !== "string") return null;
  switch (value.trim().toUpperCase().replace(/\s*\/\s*/g, " / ")) {
    case "PVP": return "PVP";
    case "DEATHMATCH": return "DEATHMATCH";
    case "PVE": return "PVE";
    case "PVP / PVE": return "PVP / PVE";
    default: return null;
  }
}

export function matchesPublicServerDirectoryMode(value: unknown, filter: PublicServerDirectoryFilter) {
  return filter === "All" || normalizePublicServerDirectoryMode(value) === filter;
}

export function countPublicServerDirectoryModes(servers: readonly { server_type: unknown }[]) {
  const counts = { pvpServers: 0, pveServers: 0, deathmatchServers: 0 };
  for (const server of servers) {
    switch (normalizePublicServerDirectoryMode(server.server_type)) {
      case "PVP": counts.pvpServers++; break;
      case "PVE": counts.pveServers++; break;
      case "DEATHMATCH": counts.deathmatchServers++; break;
    }
  }
  return counts;
}
