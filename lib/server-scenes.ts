import { listingMode, type ListingCategory } from "./server-modes";

// These choices follow the connected server if its listing category changes.
// Neither a URL nor a different server's mode is accepted from a Vault save.
export type ModeScene = "action" | "landscape";
export type SceneMode = ListingCategory | "community";
export type PublicServerScene = {
  slug: string;
  mode: SceneMode;
  choice?: ModeScene | "nebula";
  featured?: "citadel";
  banner?: string;
  theme?: string;
};

export const sceneNames: Record<SceneMode, Record<ModeScene, string>> = {
  deathmatch: { action: "Smoke rush", landscape: "Arena breach" },
  survival: { action: "Storm coast", landscape: "Forest refuge" },
  pvp: { action: "In the crosshairs", landscape: "Contact line" },
  pve: { action: "Bear country", landscape: "Wild frontier" },
  pvp_pve: { action: "The exchange", landscape: "Borderlands" },
  community: { action: "Supply run", landscape: "Relay station" },
};

export function sceneMode(mode: unknown): SceneMode {
  return listingMode(mode)?.value ?? "community";
}

export function isModeScene(choice: unknown): choice is ModeScene {
  return choice === "action" || choice === "landscape";
}

export function sceneImage(mode: SceneMode, choice: ModeScene | "nebula") {
  if (choice === "nebula") return "/vault/scenes/nebula-chamber-v1.png";
  if (choice === "landscape") {
    const scene = mode === "pvp_pve" ? "mixed" : mode === "community" ? "relay" : mode;
    return "/media/server-directory/" + scene + ".webp";
  }
  return "/media/server-scenes/" + mode + ".webp";
}

export function sceneBanner(url: unknown) {
  if (typeof url !== "string" || url.length > 2048) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password) return parsed.href;
  } catch { /* An invalid advert falls through to the next available scene. */ }
}

export const sceneBatchSize = 24;
