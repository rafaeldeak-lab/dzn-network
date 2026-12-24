import type { VaultCatalogItem, VaultKind, VaultRarity } from "./vault";

export const gearSlots = ["character", "helmet", "vest", "armband", "weapon", "attachment", "frame", "insignia", "relic"] as const;
export type GearSlot = typeof gearSlots[number];
export type Survivor<T> = { base: "ranger" | "scout" } & Record<GearSlot, T | null>;
export type LoginStreak = { day: string; streak: number; available: boolean; gift?: string };
export const rarityNames: VaultRarity[] = ["origin", "rare", "epic", "legendary", "mythic"];

export function starter<T = string>(): Survivor<T> {
  return { base: "ranger", character: null, helmet: null, vest: null, armband: null,
    weapon: null, attachment: null, frame: null, insignia: null, relic: null };
}

export function projectSurvivor(build: Survivor<string>, available: Map<string, VaultCatalogItem>) {
  const projected = starter<VaultCatalogItem>();
  projected.base = build.base;
  for (const slot of gearSlots) {
    const gear = available.get(build[slot] ?? "");
    if (gear?.kind === slot) projected[slot] = gear;
  }
  return projected;
}

const milestones: [string, VaultKind, number, VaultRarity][] = [
  ["Coast Guard", "armband", 0, "rare"], ["Red Dawn", "helmet", 2, "epic"],
  ["Sakhal Pathfinder", "character", 2, "legendary"], ["Night Medic", "vest", 2, "epic"],
  ["Fallout Watch", "frame", 1, "legendary"], ["Ashen Jackal", "helmet", 3, "legendary"],
  ["The Warden", "character", 3, "mythic"],
];
export const streakGear: VaultCatalogItem[] = milestones.map(([name, kind, artIndex, rarity], i) => ({
  id: "login-" + (i + 1) + "-" + kind, name, kind, rarity, artIndex, effect: "gold", edition: "Login streak · Day " + (i + 1),
  description: "Permanent cosmetic for your DZN survivor. Earn it once on day " + (i + 1) + " of a login streak.",
  availability: "earned", scopes: ["player"],
}));
