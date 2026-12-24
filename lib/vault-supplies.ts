import type { VaultCatalogItem, VaultEffect, VaultKind, VaultRarity } from "./vault";

export const supplyCases = [
  { id: "whiteout", name: "Frostline", sector: "Sakhal", tone: "#82dfff", effect: "frost",
    story: "A distress beacon is still transmitting from the ice shelf.",
    card: "sakhal-whiteout", badge: "player-compass-cutout-2d", names: ["Permafrost", "Glacial Glass", "Last Frequency", "Polar Circuit", "Ice Watch", "Northbound"] },
  { id: "quarantine", name: "Quarantine", sector: "Rify", tone: "#c5f865", effect: "toxic",
    story: "Recovered from a sealed container in the wreck off Rify.",
    card: "rify-exclusion", badge: "loot-master-v2", names: ["Viper Coil", "Night Shift", "Dead Air", "Containment", "Green Lung", "Salvage Crew"] },
  { id: "rescue", name: "Code Red", sector: "Elektro", tone: "#ff746b", effect: "ember",
    story: "The last rescue crew left their kit on the fire station roof.",
    card: "red-extraction", badge: "team-player-v2", names: ["Fire Watch", "Redline", "Mayday", "Trauma Ring", "First Response", "Lifeline"] },
  { id: "ashfall", name: "Ashfall", sector: "Tisy", tone: "#ffb04f", effect: "gold",
    story: "Black steel and molten brass from the ruins of a northern convoy.",
    card: "emberwolf", badge: "warlord-medal-cutout-3d", names: ["Double Fault", "Wick", "True Bearing", "Cinder Crown", "Last Convoy", "Burnished Guard"] },
] as const;
export type SupplyCase = typeof supplyCases[number];
const categories: readonly [VaultKind, VaultRarity, string][] = [
  ["weapon", "mythic", "Weapon display"], ["attachment", "epic", "Attachment"],
  ["relic", "rare", "Survival relic"], ["frame", "legendary", "Showcase frame"],
  ["card", "epic", "Calling card"], ["insignia", "rare", "Insignia"],
];

export const originals: VaultCatalogItem[] = supplyCases.flatMap(box => box.names.map((name, slot) => {
  const [kind, rarity, label] = categories[slot];
  const description = kind === "frame"
    ? "Add this frame to your showcase to surround your Vault initials. The first displayed frame is used."
    : label + " from " + box.sector + ". Display it in your DZN showcase. Cosmetic only.";
  return { id: "supply-" + box.id + "-" + kind, name, edition: box.name + " · " + label, kind, rarity,
    artIndex: null, description, effect: box.effect as VaultEffect, availability: "earned" as const, scopes: ["player", "server"] as const };
}));

const wearableNames = [
  ["Sleet Visor", "Snowdrift", "Glacier Band"], ["Rify Filter", "Containment Rig", "Acid Band"],
  ["First Responder", "Triage Rig", "Trauma Band"], ["Iron Wolf", "Black Foundry", "Cinder Band"],
];
export const wearables = supplyCases.flatMap((box, artIndex) =>
  (["helmet", "vest", "armband"] as const).map((kind, i): VaultCatalogItem => ({
    id: "supply-" + box.id + "-" + kind, name: wearableNames[artIndex][i], kind, artIndex,
    edition: box.name + " · " + kind, effect: box.effect, availability: "earned", scopes: ["player"],
    rarity: i === 0 ? "legendary" : i === 1 ? "epic" : "rare",
    description: "Wear this " + kind + " from " + box.sector + " on your DZN survivor.",
  })));
export const supplies = [...originals, ...wearables];

export function supplyCaseFor(id: string) {
  return supplyCases.find(box => id.startsWith("supply-" + box.id + "-"));
}

export function casePool(box: SupplyCase) {
  return supplies.filter(item => supplyCaseFor(item.id) === box);
}

export type SupplyHistory = { day: string; items: string[] };
export type SupplyState = { day: string; serverTime?: number; history: SupplyHistory[]; collected: string[] };

// Anchor the server's UTC reset to the instant the Vault response arrived.
// Reopening the crate panel or switching tiers must never restart the clock.
export function supplyResetAt(state: SupplyState | undefined, receivedAt: number) {
  if (!state) return 0;
  const midnight = Date.parse(state.day + "T00:00:00Z") + 86_400_000;
  return receivedAt + midnight - (state.serverTime ?? receivedAt);
}
