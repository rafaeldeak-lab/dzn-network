import { editions, tierPool, type CrateTier } from "./crate-editions";
import { fieldSeries } from "./store-field-series";
import { gearFamily, gearSlot, starter, streakGear, type Survivor } from "./survivor";
import { legacySupporterCatalog, VAULT_CATALOG, type VaultCatalogItem } from "./vault";
import { casePool, supplies, type SupplyCase } from "./vault-supplies";

// These IDs deliberately cannot pass the grant:/store: reference parser.
const sample = (id: string) => "fit:" + id;

// Only for a private visual preview. Each draw starts with a fresh pool and
// has no access to receipts, daily claims, checkout or persistence.
export function sampleCrate(box: SupplyCase | CrateTier, random = Math.random) {
  const pool = "key" in box ? [...tierPool(box)] : casePool(box);
  const count = box.id === "mythic" && random() < 0.5 ? 4 : 3;
  return Array.from({ length: count }, () => pool.splice(Math.floor(random() * pool.length), 1)[0]);
}

export function tryReward(item: VaultCatalogItem) {
  const family = gearFamily(item);
  const slot = gearSlot(item);
  if (!family || !slot) return starter();
  // The rescue crate's reflex sight needs a weapon with an optic socket.
  const kit = fittingKit(slot === "attachment" && family === "rescue" ? "ashfall" : family);
  kit[slot] = sample(item.id);
  if (slot === "frame") kit.benchFrame = kit.frame;
  if (slot === "card") kit.benchBackdrop = kit.backdrop = kit.card;
  return kit;
}
export function fittingSamples() {
  const scenes = fieldSeries.filter(design => design.type === "profile_theme")
    .map(design => legacySupporterCatalog(design.key, design.name));
  return [...VAULT_CATALOG, ...scenes, ...supplies, ...streakGear, ...editions]
    .filter(item => item.scopes.includes("player") && gearSlot(item))
    .map(catalog => ({ id: sample(catalog.id), catalog }));
}

export function fittingKit(id: SupplyCase["id"]): Survivor<string> {
  const piece = (kind: string) => sample("supply-" + id + "-" + kind);
  const scene = {
    whiteout: "supporter:dzn-field-sakhal-whiteout", quarantine: "supporter:dzn-field-livonia-ghost",
    rescue: "supporter:dzn-field-cherno-black-ice", ashfall: "nebula-chamber",
  }[id];
  return {
    ...starter(),
    base: id === "quarantine" ? "scout" : "ranger",
    character: id === "rescue" ? sample("login-3-character") : id === "ashfall" ? sample("login-7-character") : null,
    helmet: piece("helmet"), vest: piece("vest"), armband: piece("armband"),
    eyes: id === "quarantine" ? piece("attachment") : null,
    relic: piece("relic"), insignia: piece("insignia"), card: piece("card"),
    weapon: piece("weapon"),
    attachment: id === "rescue" ? null : sample(id === "whiteout" ? "supply-whiteout-attachment" : "supply-rescue-attachment"),
    light: id === "whiteout" || id === "ashfall" ? sample("supply-ashfall-attachment") : null,
    frame: piece("frame"), benchFrame: piece("frame"), backdrop: sample(scene), benchBackdrop: sample(scene),
  };
}
