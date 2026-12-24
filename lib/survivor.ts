import type { VaultCatalogItem, VaultKind, VaultRarity } from "./vault";
import { editionArt } from "./crate-editions";
import { supplyCaseFor } from "./vault-supplies";

export const originalSlots = ["character", "helmet", "vest", "armband", "weapon", "attachment", "frame", "insignia", "relic"] as const;
export const stationSlots = [...originalSlots, "light", "eyes", "card"] as const;
export const gearSlots = [...stationSlots, "backdrop", "benchBackdrop", "benchFrame"] as const;
export type GearSlot = typeof gearSlots[number];
// Preserve the saved shape for older clients. The bench now always uses the
// studio lockers, so a retired backdrop must never count as equipped.
export const displayGearSlots = gearSlots.filter(key => key !== "benchBackdrop");
export type DisplayGearSlot = typeof displayGearSlots[number];
export const benchSlots: DisplayGearSlot[] = ["weapon", "attachment", "light", "benchFrame"];
export type Survivor<T> = { base: "ranger" | "scout" } & Record<GearSlot, T | null>;
export type LoginStreak = { day: string; streak: number; available: boolean; gift?: string };
export const rarityNames: VaultRarity[] = ["origin", "rare", "epic", "legendary", "mythic"];

export function starter<T = string>(): Survivor<T> {
  return { base: "ranger", character: null, helmet: null, vest: null, armband: null,
    weapon: null, attachment: null, frame: null, insignia: null, relic: null, light: null, eyes: null, card: null,
    backdrop: null, benchBackdrop: null, benchFrame: null };
}

export function gearFamily(item?: VaultCatalogItem | null) {
  return item && (editionArt(item.id)?.box ?? supplyCaseFor(item.id))?.id;
}

export function gearSlot(item: VaultCatalogItem): GearSlot | undefined {
  if (item.kind === "scene" && item.artUrl) return "backdrop";
  const family = gearFamily(item);
  if (!family && !item.id.startsWith("login-")) return;
  if (item.kind === "attachment") {
    return family === "ashfall" ? "light" : family === "quarantine" ? "eyes" : "attachment";
  }
  return gearSlots.find(key => key === item.kind);
}

export function fitsSlot(item: VaultCatalogItem, slot: GearSlot) {
  const key = gearSlot(item);
  if (slot === "backdrop" || slot === "benchBackdrop") return key === "backdrop" || key === "card";
  return key === (slot === "benchFrame" ? "frame" : slot);
}

// Cosmetic sockets follow the geometry of the DZN meshes.
const sockets = {
  whiteout: ["whiteout", "rescue", "ashfall"],
  quarantine: ["whiteout", "rescue"],
  ashfall: ["rescue", "ashfall"],
  rescue: [],
} as const;

export function hasMounts(weapon?: VaultCatalogItem | null) {
  const family = gearFamily(weapon);
  return weapon?.kind === "weapon" && !!family && sockets[family].length > 0;
}

export function fitsWeapon(weapon: VaultCatalogItem | null | undefined, part: VaultCatalogItem) {
  const body = gearFamily(weapon);
  const attachment = gearFamily(part);
  return weapon?.kind === "weapon" && !!body && part.kind === "attachment" && !!attachment &&
    sockets[body].some(family => family === attachment);
}

// Old saves put lights and goggles in the single attachment slot.
// Resolve them by trusted catalogue identity, never by client-supplied labels.
export function alignSlots(build: Survivor<string>, available: Map<string, VaultCatalogItem>) {
  const result = { ...starter(), ...build };
  const part = available.get(result.attachment ?? "");
  const target = part && gearSlot(part);
  if ((target === "light" || target === "eyes") && !result[target]) {
    result[target] = result.attachment;
    result.attachment = null;
  }
  return result;
}

export function projectSurvivor(build: Survivor<string>, available: Map<string, VaultCatalogItem>) {
  const projected = starter<VaultCatalogItem>();
  projected.base = build.base;
  const aligned = alignSlots(build, available);
  for (const slot of displayGearSlots) {
    const gear = available.get(aligned[slot] ?? "");
    if (gear && fitsSlot(gear, slot)) projected[slot] = gear;
  }
  for (const slot of ["attachment", "light"] as const) {
    if (projected[slot] && !fitsWeapon(projected.weapon, projected[slot])) projected[slot] = null;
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
