import type { SupplyCase } from "./vault-supplies";

// Extra cosmetic silhouettes travel with the underlying unlock. No extra grants or pool entries.
export const weaponModels = {
  whiteout: { kestrel: "Kestrel", sentinel: "Sentinel", tundra: "Tundra", vortex: "Vortex", harrier: "Harrier", sunspike: "Sunspike" },
  quarantine: { osprey: "Osprey", trident: "Trident", widow: "Widow", mantis: "Mantis", kite: "Kite" },
  rescue: { breaker: "Breaker", raven: "Raven", glacier: "Ice pick", butcher: "Cleaver", eclipse: "Eclipse", nightfall: "Nightfall" },
  ashfall: { furnace: "Furnace", bison: "Bison", lancer: "Lancer", wraith: "Wraith", hydra: "Hydra" },
} as const satisfies Record<SupplyCase["id"], Record<string, string>>;

type Models = typeof weaponModels;
export type WeaponModel = { [K in keyof Models]: keyof Models[K] }[keyof Models];
export const modelNames = { ...weaponModels.whiteout, ...weaponModels.quarantine, ...weaponModels.rescue, ...weaponModels.ashfall };

export function isModel(value: unknown): value is WeaponModel {
  return typeof value === "string" && Object.hasOwn(modelNames, value);
}
export function fitsModel(family: SupplyCase["id"] | undefined | null, model: WeaponModel) {
  return !!family && Object.hasOwn(weaponModels[family], model);
}
