import type { Env } from "./types";

const ALL_TIME_LISTING_VIEWS_SQL = `WITH RECURSIVE lineage_seed(id, canonical_id) AS (
  SELECT roots.server_id, roots.server_id
  FROM json_each(?) AS requested
  JOIN listing_view_totals AS roots ON roots.server_id = requested.value

), view_lineage(id, canonical_id) AS (
  SELECT id, canonical_id FROM lineage_seed
  UNION
  SELECT legacy.server_id, view_lineage.canonical_id
  FROM listing_view_totals AS legacy
  JOIN view_lineage ON legacy.merged_into_server_id = view_lineage.id
  UNION
  SELECT sibling.server_id, view_lineage.canonical_id
  FROM view_lineage
  JOIN listing_view_totals AS member ON member.server_id = view_lineage.id
  JOIN listing_view_totals AS sibling ON sibling.service_key = member.service_key
)
SELECT view_lineage.canonical_id AS server_id, SUM(totals.views_all_time) AS view_count
FROM view_lineage
JOIN listing_view_totals AS totals ON totals.server_id = view_lineage.id
GROUP BY view_lineage.canonical_id`;

/** Request only IDs already authorized by the caller. Never turn a failed read into zero. */
export async function readLifetimeListingViews(env: Pick<Env, "DB">, serverIds: readonly string[]) {
  const totals = new Map<string, number>();
  if (!env.DB || serverIds.length === 0) return totals;
  const requested = JSON.stringify([...new Set(serverIds)]);
  try {
    const rows = await env.DB.prepare(ALL_TIME_LISTING_VIEWS_SQL).bind(requested)
      .all<{ server_id: string; view_count: number }>();
    for (const { server_id, view_count } of rows.results ?? []) {
      if (Number.isSafeInteger(view_count) && view_count >= 0) totals.set(server_id, view_count);
    }
  } catch {
    // Rollout or storage failures are unavailable, not zero views.
  }
  return totals;
}
