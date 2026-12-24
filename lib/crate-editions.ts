import { originals, supplyCaseFor } from "./vault-supplies";
import type { VaultCatalogItem } from "./vault";

export const crateTiers = [
  { id: "origin", name: "Origin", key: "dzn-case-origin-v1", price: 100, colour: "#bb99ff", art: "signal-cache", finishes: ["Cobalt", "Carbon", "Sunset"], cap: 24 },
  { id: "elite", name: "Elite", key: "dzn-case-elite-v1", price: 200, colour: "#ff9158", art: "cinder-reliquary", finishes: ["Aftershock", "Ultraviolet", "Ion"], cap: 24 },
  { id: "mythic", name: "Mythic", key: "dzn-case-mythic-v1", price: 300, colour: "#ffda84", art: "sovereign-vault", finishes: ["Solar", "Prism", "Eclipse"], cap: 18 },
] as const;
export type CrateTier = typeof crateTiers[number];
export const crateTerms = "case-drop-v1";
export function tierFor(key: string) { return crateTiers.find(t => t.key === key); }
export const caseProducts = crateTiers.map(tier => ({
  key: tier.key, price: tier.price, type: "calling_card_pack", kind: "cosmetic_entitlement",
  name: tier.name + " supply crate", description: "Three random " + tier.name + " cosmetics from a set of 72, for your Player Vault." +
    (tier.id === "mythic" ? " A 50% chance of one extra Mythic cosmetic." : "") + " No duplicates within this series. No gameplay benefits.",
}));
export const editions: VaultCatalogItem[] = crateTiers.flatMap((tier, index) =>
  tier.finishes.flatMap((finish, version) => originals.map(item => ({
    ...item, id: tier.key + "-" + version + "-" + item.id, name: item.name + " · " + finish,
    edition: tier.name + " / " + item.edition,
    rarity: (["origin", "epic", "mythic"] as const)[index],
    availability: "legacy" as const, scopes: ["player"] as const,
  }))));
const index = new Map(editions.map(item => [item.id, item]));
export function editionFor(id: string) { return index.get(id); }
export function tierPool(tier: CrateTier) { return editions.filter(item => item.id.startsWith(tier.key + "-")); }
export function editionArt(id: string) {
  const item = index.get(id);
  if (!item) return;
  const tier = crateTiers.find(t => id.startsWith(t.key + "-"))!;
  const variant = Number(id.slice(tier.key.length + 1, tier.key.length + 2));
  const finish = crateTiers.indexOf(tier) * 3 + variant;
  const box = supplyCaseFor(id.slice(tier.key.length + 3))!;
  return { tier, finish, box };
}
export type CrateReceipt = { id: string; key: string; date: string; items: string[] };
