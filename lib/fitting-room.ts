import { editions } from "./crate-editions";
import { fieldSeries } from "./store-field-series";
import { gearSlot, starter, streakGear, type Survivor } from "./survivor";
import { legacySupporterCatalog, VAULT_CATALOG } from "./vault";
import { supplies, type SupplyCase } from "./vault-supplies";

// These IDs deliberately cannot pass the grant:/store: reference parser.
const sample = (id: string) => "fit:" + id;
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
