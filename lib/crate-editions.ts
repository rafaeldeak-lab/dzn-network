import { originals, supplyCaseFor } from "./vault-supplies";
import type { VaultCatalogItem } from "./vault";

export const crateTiers = [
  { id: "origin", name: "Origin", key: "dzn-case-origin-v1", price: 100, colour: "#bb99ff", art: "signal-cache", finishes: ["Cobalt", "Carbon", "Sunset"], cap: 24 },
  { id: "elite", name: "Elite", key: "dzn-case-elite-v1", price: 200, colour: "#ff9158", art: "cinder-reliquary", finishes: ["Aftershock", "Ultraviolet", "Ion"], cap: 24 },
  { id: "mythic", name: "Mythic", key: "dzn-case-mythic-v1", price: 300, colour: "#ffda84", art: "sovereign-vault", finishes: ["Solar", "Prism", "Eclipse"], cap: 18 },
] as const;
export type CrateTier = typeof crateTiers[number];
export const crateTerms = "case-drop-v1";
export const crateMarket = "international-adult-v2";
export const crateDeclaration = "I’m at least 18, can legally buy this crate where I live and where I am now, and am authorised to pay.";
export function tierFor(key: string) { return crateTiers.find(t => t.key === key); }
export const caseProducts = crateTiers.map(tier => ({
  key: tier.key, price: tier.price, type: "calling_card_pack" as const, kind: "cosmetic_entitlement" as const,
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

// Fixed packs use catalogue order and no random draw. Both sides derive the
// same preview from the player's history. Only the server allocates editions.
export function fixedContents(tier: CrateTier, remaining: string[], priorFixedMythics: number) {
  const extra = tier.id === "mythic" && priorFixedMythics % 2 === 1;
  return remaining.slice(0, extra ? 4 : 3);
}

// Bind checkout to the exact tier, price and pool or fixed list reviewed.
export function crateReview(tier: CrateTier, remaining: number, fixed?: string[]) {
  const bonus = tier.id === "mythic";
  if (!Number.isInteger(remaining) || remaining < (bonus ? 4 : 3) || remaining > tierPool(tier).length) return null;
  if (fixed && (!Array.isArray(fixed) || !(fixed.length === 3 || (bonus && fixed.length === 4))
    || new Set(fixed).size !== fixed.length || fixed.some(id => !index.has(id) || !id.startsWith(tier.key + "-")))) return null;
  const odds = ((bonus ? 350 : 300) / remaining).toFixed(2);
  const offer = fixed ? [
    `£${tier.price / 100} once for the ${fixed.length} ${tier.name} editions shown. The contents are fixed before payment.`,
    ...(bonus ? ["Every second fixed Mythic crate includes a fourth edition at no extra cost."] : []),
  ] : [
    `£${tier.price / 100} once for three random ${tier.name} editions.`,
    ...(bonus ? ["50% chance of a fourth at no extra cost."] : []),
    `${remaining} editions left. Each has a ${odds}% chance of appearing in this crate${bonus ? ", including the bonus chance" : ""}.`,
  ];
  const terms = [
    ...offer,
    "Different finishes of one design count separately. Delivered editions never repeat, even after refunds.",
    "For your DZN profile only. No trading, cash value or gameplay advantage.",
    `Series limit of ${tier.cap} crates (£${tier.cap * tier.price / 100}) for this tier per account.`,
    ...(bonus ? ["Reaching the limit does not guarantee all 72 editions."] : []),
  ].join(" ");
  return { odds: fixed ? null : odds, terms, consent: [crateTerms, fixed ? "fixed-v1" : "review-v1",
    tier.key, tier.price, tier.cap, remaining, fixed ? fixed.join(",") : odds].join(":") };
}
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
