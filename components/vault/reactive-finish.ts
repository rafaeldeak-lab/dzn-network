import { gearFamily } from "@/lib/survivor";
import type { VaultCatalogItem } from "@/lib/vault";
import type { WeaponModel } from "@/lib/weapon-models";

const palettes = {
  rescue: ["#ff4109", "Firebrand"],
  whiteout: ["#16cdff", "Polar ray"],
  ashfall: ["#ff5a13", "Solar discharge"],
  quarantine: ["#8fff12", "Arc venom"],
} as const;

// Every part reads its own projected catalogue entry. A socket never inherits
// the host's grade, and changing the silhouette cannot promote an unlock.
export function reactiveFinish(item?: VaultCatalogItem | null) {
  if (!item || item.rarity === "origin" || item.rarity === "rare") return;
  const family = gearFamily(item);
  if (!family && !item.id.startsWith("login-")) return;
  const signature = item.kind === "weapon" && item.rarity === "mythic" && family ? family : undefined;
  return {
    core: family ? palettes[family][0] : undefined,
    power: item.rarity === "mythic" ? 1 : item.rarity === "legendary" ? 0.68 : 0.32,
    signature,
    name: signature && palettes[signature][1],
  };
}

// Unit-width master space, matching the replacement collars and bow cams in weapon-sculpt.
export type Point = [number, number, number];
export function emitters(family: "ashfall" | "whiteout", model?: WeaponModel): Point[] {
  if (model === "sunspike") return [[-.501,.085,0]];
  if (model === "hydra") return [[-.532,.142,0],[-.532,.052,.04],[-.532,.052,-.04]];
  if (model === "harrier") return [[-.413,.056,0]];
  if (model === "furnace")
    return [
      [-0.517, 0.128, 0],
      [-0.517, 0.066, 0],
    ];
  const x =
    model === "vortex"
      ? -0.539
      : model === "lancer"
        ? -0.576
        : model === "sentinel"
          ? -0.537
          : model === "kestrel" || model === "wraith"
            ? -0.431
            : model
              ? -0.519
              : -0.5;
  return [[x, family === "ashfall" ? 0.097 : 0.056, 0]];
}
export function cam(model?: WeaponModel): Point {
  switch (model) {
    case "kite":
      return [-.322,.138,.272];
    case "mantis":
      return [-0.334, -0.115, 0.326];
    case "trident":
      return [-0.405, 0.061, 0.251];
    case "widow":
      return [-0.287, 0.088, 0.196];
    case "osprey":
      return [-0.334, 0.014, 0.294];
    default:
      return [-0.224, 0.042, 0.237];
  }
}
