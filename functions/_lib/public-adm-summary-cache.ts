import { requireDb } from "./db";
import { readPublicApiCache, writePublicApiCache } from "./public-api-cache";
import { getPublicAdmStatsSummary, type PublicAdmStatsSummary } from "./server-stats";
import type { Env } from "./types";

// Shared public aggregates only. Live player counts are refreshed separately.
// A short TTL avoids recalculating the entire ADM history for each visitor;
// this is a freshness tradeoff, not a limit on Cloudflare usage or charges.
const SUMMARY_KEY = "home-adm-summary:canonical";
const SUMMARY_TTL_MS = 60_000;

type Dependencies = {
  now?: () => number;
  calculate?: typeof getPublicAdmStatsSummary;
};

function isSummary(value: unknown): value is PublicAdmStatsSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return ["killsTracked", "deathsTracked", "joinsTracked", "disconnectsTracked", "uniquePlayersTracked", "longestKill", "totalEventsTracked"]
    .every((key) => typeof row[key] === "number" && Number.isFinite(row[key]) && (row[key] as number) >= 0)
    && (row.latestEventAt === null || (typeof row.latestEventAt === "string" && Number.isFinite(Date.parse(row.latestEventAt))));
}

export async function getCachedPublicAdmStatsSummary(env: Env, dependencies: Dependencies = {}): Promise<PublicAdmStatsSummary> {
  const db = requireDb(env);
  const startedAt = (dependencies.now ?? Date.now)();
  const cached = await readPublicApiCache<unknown>(env, SUMMARY_KEY, { schemaProvisioned: true }).catch(() => null);
  const generatedAt = Date.parse(cached?.generated_at ?? "");
  const age = startedAt - generatedAt;
  if (Number.isFinite(startedAt) && Number.isFinite(age) && age >= 0 && age < SUMMARY_TTL_MS && isSummary(cached?.payload)) {
    return cached.payload;
  }

  const summary = await (dependencies.calculate ?? getPublicAdmStatsSummary)(db);
  // Keep the existing live-query behaviour if an upstream value is unusual;
  // never persist an incomplete or invalid summary for another request.
  if (isSummary(summary) && Number.isFinite(startedAt)) {
    await writePublicApiCache(env, SUMMARY_KEY, summary, new Date(startedAt).toISOString(), "preview", { schemaProvisioned: true }).catch(() => undefined);
  }
  return summary;
}
