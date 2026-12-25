import type { Gameplay } from "../../lib/player-card";
import { availableGameSchemas } from "./games-hub";
import { readTrustedPlayerGameplayAggregate } from "./player-stat-bridge";

// Same optional schema gates and XP sources as readHub, without fetching private game
// boards, balances or activity history. All identifiers come from this fixed list.
export async function readCardXp(db: D1Database, userId: string): Promise<number | null> {
  try {
    const schemas = await availableGameSchemas(db);
    const ledgers = {
      trivia: "trivia", wordChain: "word_chain", hideSeek: "hide_seek", relayRush: "relay_rush",
      cipherGrid: "cipher_grid", echoArray: "echo_array", outpostRun: "outpost_run",
      signalShift: "signal_shift", circuitForge: "circuit_forge", rangerRange: "ranger_range", nightRun: "night_run",
    } satisfies Record<Exclude<keyof typeof schemas, "commandCentreSpending">, string>;
    const names = ["game", ...(Object.keys(ledgers) as (keyof typeof ledgers)[]).filter(k => schemas[k]).map(k => ledgers[k])];
    // Scalar sums fit D1's compound SELECT limit even with every game installed.
    const sql = names.map(name => "(SELECT COALESCE(SUM(xp),0) FROM dzn_" + name + "_reward_ledger WHERE user_id = ?)").join(" + ");
    const row = await db.prepare("SELECT " + sql + " AS total")
      .bind(...names.map(() => userId)).first<{ total: number }>();
    return row?.total ?? null;
  } catch { return null; }
}

export async function privateCardGameplay(db: D1Database, discordId: string): Promise<Gameplay | null> {
  const row = await readTrustedPlayerGameplayAggregate(db, discordId).catch(() => null);
  if (!row?.linked_public_servers) return null;
  return { kills: row.total_kills ?? 0, deaths: row.total_deaths ?? 0, ranked_deaths: row.ranked_deaths ?? 0,
    longest_kill_distance: row.longest_kill_distance ?? 0, linked_public_servers: row.linked_public_servers };
}

export async function showProgress(db: D1Database, userId: string) {
  const pref = await db.prepare("SELECT show_xp_progress FROM player_profile_privacy_preferences WHERE user_id = ? AND public_profile_enabled = 1")
    .bind(userId).first<{ show_xp_progress: number }>().catch(() => null);
  return pref?.show_xp_progress === 1;
}
