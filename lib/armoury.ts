import type { VaultCatalogItem } from "./vault";
import { editionArt } from "./crate-editions";

// Keep the permanent crate/edition IDs. These are finishes of owned items,
// never extra claims or another draw table.
const palettes = {
  origin: [
    ["Dazzle", "#2c88ff", "#e4f3ff"], ["Weave", "#47536a", "#d2d3cb"], ["Dunes", "#ee5633", "#ffce7d"],
    ["Ripples", "#21bba8", "#b5ffea"], ["Field camo", "#b48852", "#efedbb"], ["Glacier", "#a2c7ef", "#f6ffff"],
    ["Rescue", "#dc1e33", "#ffdfbf"], ["Oxide", "#35aa94", "#e8a45b"], ["Polaris", "#314681", "#f3f0da"],
  ],
  elite: [
    ["Fault line", "#ff601c", "#ffdfa1"], ["Death mask", "#ec21ff", "#faabea"], ["Dynamo", "#24ffcf", "#a6faff"],
    ["Quicksilver", "#ff1697", "#f9d5fc"], ["Copper fern", "#13dfbc", "#e89435"], ["Shatter", "#256fff", "#bfdfff"],
    ["Treeline", "#fc1738", "#ffe7ba"], ["Glow bug", "#cffa15", "#ffa337"], ["Last breath", "#ffb312", "#ffffdd"],
  ],
  mythic: [
    ["Phoenix", "#ff3b06", "#ffc344"], ["Opal wings", "#b053ff", "#65f8ff"], ["Moon wolf", "#ec1a34", "#c1d6fc"],
    ["Star tiger", "#ff1e97", "#fff0a4"], ["Abyss", "#10eeef", "#bcfdff"], ["Viper", "#ffaf10", "#fae2a7"],
    ["White stag", "#4bffc9", "#aa76ff"], ["Koi", "#1777ff", "#ffbf51"], ["Sun lion", "#ffae1b", "#ff2732"],
  ],
} as const;

export function weaponSkin(item?: VaultCatalogItem | null) {
  if (item?.kind !== "weapon") return;
  const edition = editionArt(item.id);
  if (!edition) return;
  const { variant, tier, box } = edition;
  const [motif, ink, foil] = palettes[tier.id][variant];
  return { motif, ink, foil, family: box.id, series: tier.id, variant,
    finish: tier.finishes[variant], texture: tier.id === "origin" ? null : "/vault/" + tier.id + "-enamel.webp" };
}
export type Skin = NonNullable<ReturnType<typeof weaponSkin>>;
