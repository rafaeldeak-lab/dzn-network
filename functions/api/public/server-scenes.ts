import { getAvailableThemeBannerVisuals } from "../../../lib/badges/visuals";
import { isModeScene, sceneBanner, sceneBatchSize, sceneMode, type PublicServerScene } from "../../../lib/server-scenes";
import { json } from "../../_lib/http";
import { noStoreForErrorHeaders } from "../../_lib/performance";
import { readServerShowcaseAccess } from "../../_lib/server-showcase-access";
import type { Env, PagesFunction } from "../../_lib/types";
import { PUBLIC_SERVER_SQL, vaultEnabled } from "../../_lib/vault";

type SceneRow = {
  id: string; slug: string; mode: string; plan_key: string | null; subscription_status: string | null;
  advert_banner_url: string | null; theme_banner_key: string | null;
  scene: string | null; hero: string | null; backdrop: string | null;
};

// One consistent read for the visible cards. No Vault inventory, grant IDs, billing
// fields or unpublished selections leave the worker. Never cache a publication.
export async function readServerScenes(env: Env, slugs: string[]): Promise<PublicServerScene[]> {
  const vault = vaultEnabled(env);
  const slot = (key: string) => "json_extract(CASE WHEN json_valid(v.slots_json) THEN v.slots_json ELSE '{}' END, '$." + key + "')";
  const grant = (key: "scene" | "hero") => `LEFT JOIN dzn_vault_grants AS ${key}
    ON ${key}.scope_type = 'server' AND ${key}.scope_id = linked_servers.id
    AND ${key}.status = 'active' AND ${key}.reversed_at IS NULL
    AND ${key}.id = substr(${slot(key)}, 7) AND substr(${slot(key)}, 1, 6) = 'grant:'`;
  const result = await env.DB.prepare(`SELECT linked_servers.id, linked_servers.public_slug AS slug,
    COALESCE(NULLIF(linked_servers.server_category, ''), NULLIF(linked_servers.server_mode, ''), linked_servers.server_type) AS mode,
    linked_servers.advert_banner_url, sub.plan_key, sub.status AS subscription_status, visual.theme_banner_key,
    ${vault ? `scene.item_id AS scene, hero.item_id AS hero,
      CASE WHEN ${slot("scene")} IS NULL THEN ${slot("serverBackdrop")} END AS backdrop` : "NULL AS scene, NULL AS hero, NULL AS backdrop"}
    FROM linked_servers
    LEFT JOIN server_subscriptions sub ON sub.guild_id = linked_servers.guild_id
    LEFT JOIN server_visual_loadouts visual ON visual.server_id = linked_servers.id
    ${vault ? `LEFT JOIN dzn_vault_showcases v ON v.scope_type = 'server' AND v.scope_id = linked_servers.id AND v.published = 1
      ${grant("scene")} ${grant("hero")}` : ""}
    WHERE linked_servers.public_slug IN (SELECT value FROM json_each(?)) AND ${PUBLIC_SERVER_SQL}
    LIMIT ${sceneBatchSize}`).bind(JSON.stringify(slugs)).all<SceneRow>();

  const themes = getAvailableThemeBannerVisuals();
  return Promise.all((result.results ?? []).map(async row => {
    const access = await readServerShowcaseAccess(env, row.id, row);
    const pro = access.listing.listingPlanKey === "pro";
    const key = row.theme_banner_key?.trim().toLowerCase();
    const theme = key && (pro || key === "apocalypse") && Object.hasOwn(themes, key) ? themes[key].backgroundUrl : null;
    return {
      slug: row.slug, mode: sceneMode(row.mode),
      choice: row.scene === "nebula-chamber" ? "nebula" : isModeScene(row.backdrop) ? row.backdrop : undefined,
      featured: row.hero === "citadel-core-foundation" ? "citadel" : undefined,
      banner: pro ? sceneBanner(row.advert_banner_url) : undefined, theme: theme ?? undefined,
    } satisfies PublicServerScene;
  }));
}

export const onRequest: PagesFunction = async ({ request, env }) => {
  const reply = (data: unknown, status: number) => json(data, { status, headers: noStoreForErrorHeaders() });
  if (request.method !== "GET") return reply({ ok: false }, 405);
  const slugs = [...new Set(new URL(request.url).searchParams.getAll("slug"))];
  if (!slugs.length || slugs.length > sceneBatchSize || slugs.some(s => !/^[a-zA-Z0-9_-]{1,160}$/.test(s))) return reply({ ok: false }, 400);
  try {
    return reply({ ok: true, scenes: await readServerScenes(env, slugs) }, 200);
  } catch {
    return reply({ ok: false }, 503);
  }
};
