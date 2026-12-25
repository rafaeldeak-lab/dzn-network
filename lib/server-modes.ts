/** The five selectable listing modes. Event-only categories remain separate. */
export const SERVER_MODES = [
  { type: "PVP", value: "pvp", label: "PvP", description: "Player versus player combat is the main focus." },
  { type: "DEATHMATCH", value: "deathmatch", label: "Deathmatch", description: "Fast respawns and continuous arena combat." },
  { type: "PVE", value: "pve", label: "PvE", description: "Co-operative play against infected and the environment." },
  { type: "PVP / PVE", value: "pvp_pve", label: "PvP / PvE", description: "Mixed rules, such as safe zones and scheduled raids." },
  { type: "SURVIVAL", value: "survival", label: "Official Survival", description: "Official-style DayZ rules. Scavenge, build and survive encounters with other players on a community server." },
] as const;

export type ListingMode = typeof SERVER_MODES[number];
export type ListingType = ListingMode["type"];
export type ListingCategory = ListingMode["value"];

export const LISTING_ALIASES: Readonly<Record<string, ListingCategory>> = {
  official: "survival", official_survival: "survival", survival_official: "survival", survival_server: "survival",
  mixed: "pvp_pve", hybrid: "pvp_pve", pvpve: "pvp_pve", pve_pvp: "pvp_pve",
  dm: "deathmatch", death_match: "deathmatch", pvp_only: "pvp", pve_only: "pve",
};

export function listingMode(value: unknown): ListingMode | undefined {
  if (typeof value !== "string") return undefined;
  const key = value.trim().toLowerCase().replace(/[\s/_-]+/g, "_");
  const category = LISTING_ALIASES[key] ?? key;
  return SERVER_MODES.find((mode) => mode.value === category);
}

export function serverModeLabel(value: string | null | undefined, fallback = "Unknown") {
  return listingMode(value)?.label ?? (value?.trim().replace(/_/g, " ") || fallback);
}

export function formatAliveTime(value?: number) {
  const seconds = Math.max(0, Math.trunc(value ?? 0));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, "0")).join(":");
}
