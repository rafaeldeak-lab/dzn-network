import type { VaultOwnedItem } from "./vault";

export const trackers = {
  kills: "Kills", ratio: "K/D", distance: "Longest kill",
  xp: "Games XP", earned: "Earned items", elite: "Legendary+",
} as const;
export type Tracker = keyof typeof trackers;
export const finishes = {
  glacier: "Glacier", wildfire: "Wildfire", phantom: "Phantom", aurora: "Aurora",
} as const;
export type Finish = keyof typeof finishes;
export type CardStyle = { finish: Finish; tracker: Tracker };
export type CardPreferences = CardStyle & { share: boolean };
export const defaultCard: CardPreferences = { finish: "glacier", tracker: "kills", share: false };
export const foilTarget = 12;
export type CardProgress = { xp: number | null; earned: number; elite: number };
export type Gameplay = { kills: number; deaths: number; ranked_deaths?: number; longest_kill_distance: number; linked_public_servers: number };
export type CardRead = { gameplay: Gameplay | null; progress: CardProgress; xpVisible: boolean };
export type Scores = Record<Tracker, number | null>;

export function isTracker(value: unknown): value is Tracker {
  return typeof value === "string" && Object.hasOwn(trackers, value);
}

export function isCardPreference(value: unknown): value is CardPreferences {
  if (typeof value !== "object" || !value || Object.keys(value).length !== 3) return false;
  const v = value as Partial<CardPreferences>;
  return typeof v.finish === "string" && Object.hasOwn(finishes, v.finish)
    && isTracker(v.tracker) && typeof v.share === "boolean";
}

// Unique active daily and login grants only. Paid editions, gifts and concepts never score.
export function cardProgress(items: VaultOwnedItem[], xp: number | null): CardProgress {
  const earned = new Map(items.filter(item => item.source === "earned" && item.catalog.availability === "earned")
    .map(({ catalog }) => [catalog.id, catalog.rarity]));
  const elite = [...earned.values()].filter(rarity => rarity === "legendary" || rarity === "mythic").length;
  return { xp, earned: earned.size, elite };
}

// Only active native grants qualify. The welcome scene also unlocks its companion finish.
export const finishGoals = { glacier: 0, wildfire: 3, phantom: 6, aurora: foilTarget } as const;

export function finishRemaining(finish: Finish, earned: number, items: VaultOwnedItem[]) {
  if (finish === "phantom" && items.some(item => item.source === "welcome" && item.catalog.id === "nebula-chamber")) return 0;
  return Math.max(0, finishGoals[finish] - earned);
}

export function cardStyle(prefs: CardPreferences, earned: number, items: VaultOwnedItem[] = []): CardStyle {
  return { finish: finishRemaining(prefs.finish, earned, items) ? "glacier" : prefs.finish, tracker: prefs.tracker };
}

export function scores(gameplay: Gameplay | null, progress: CardProgress | null): Scores {
  const valid = gameplay && gameplay.linked_public_servers > 0 ? gameplay : null;
  const rankedDeaths = valid?.ranked_deaths ?? valid?.deaths ?? 0;
  return {
    kills: valid?.kills ?? null,
    ratio: valid && rankedDeaths > 0 ? Number((valid.kills / rankedDeaths).toFixed(2)) : null,
    distance: valid?.kills && valid.longest_kill_distance > 0 ? Math.round(valid.longest_kill_distance) : null,
    xp: progress?.xp ?? null, earned: progress?.earned ?? null, elite: progress?.elite ?? null,
  };
}

export function compareScores(left: Scores, right: Scores, stat: Tracker) {
  const a = left[stat], b = right[stat];
  if (a === null || b === null) return null;
  return { winner: a === b ? "draw" : a > b ? "left" : "right", gap: Number(Math.abs(a-b).toFixed(2)) };
}

export function displayScore(stat: Tracker, value: number | null) {
  return value === null ? "—" : stat === "ratio" ? value.toFixed(2) : value.toLocaleString("en-GB") + (stat === "distance" ? " m" : "");
}

export function parsePlayer(input: string): string | null {
  const raw = input.trim().toLowerCase();
  if (raw.length > 512) return null;
  const handle = raw.match(/^(?:(?:https:\/\/(?:www\.)?dayz-network\.com)?\/players\/)([a-z0-9-]+)\/?(?:[?#].*)?$/)?.[1] ?? raw.replace(/^@/, "");
  return handle.length >= 3 && handle.length <= 48 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle) ? handle : null;
}
