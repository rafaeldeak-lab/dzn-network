import { json, methodNotAllowed } from "../../_lib/http";
import { publicCacheHeaders } from "../../_lib/performance";
import type { Env, PagesFunction } from "../../_lib/types";
import { formatPublicServerName } from "../../../lib/public-display-text";
import { serverLifecycleSqlExpression } from "../../../lib/server-lifecycle";

type HistoricalServerRow = { public_slug: string; server_name: string | null };

/** Publicly listed, deliberately retired servers only; live directory counts are unchanged. */
export async function getPublicServerArchive(env: Env) {
  if (!env.DB) return [];
  const lifecycle = serverLifecycleSqlExpression("linked_servers");
  const result = await env.DB.prepare(`SELECT public_slug, server_name FROM linked_servers
    WHERE ${lifecycle} IN ('legacy_offline', 'final_sync_complete')
      AND lower(COALESCE(listing_visibility, 'public')) = 'public'
      AND COALESCE(merged_into_server_id, '') = ''
      AND public_slug IS NOT NULL AND trim(public_slug) != ''
    ORDER BY lower(server_name), id LIMIT 100`).all<HistoricalServerRow>();
  const seen = new Set<string>();
  return (result.results ?? []).flatMap((row) => {
    const slug = String(row.public_slug ?? "").trim();
    const key = slug.toLowerCase();
    if (!slug || seen.has(key)) return [];
    seen.add(key);
    return [{ slug, name: formatPublicServerName(row.server_name) }];
  });
}

export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "GET") return methodNotAllowed();
  try {
    return json({ ok: true, servers: await getPublicServerArchive(env) }, { headers: publicCacheHeaders({ maxAge: 30, staleWhileRevalidate: 60 }) });
  } catch {
    return json({ ok: false, servers: [] }, { status: 503 });
  }
};
