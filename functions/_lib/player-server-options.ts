import { playerPlatform, type PlayerServer } from "../../lib/player-server-platform";
import { SERVER_LIFECYCLE_PUBLIC_LIVE_STATUSES, serverLifecycleInSql } from "../../lib/server-lifecycle";
import { psServer } from "./fair-binding";
import { effectiveEntitlementPlan, getPlanConfig, normalizePlanKey } from "./plans";
import type { Env, SessionUser } from "./types";

type Row = Pick<PlayerServer, "id" | "name" | "slug"> & {
  platform: string | null;
  game: string | null;
  latest_adm_file: string | null;
  psn: number;
  plan_key: string | null;
  plan_status: string | null;
};

// One private read, using the signed-in owner and the same effective plan as
// navigation. A failed read must not turn an Xbox owner into a PSN player.
export async function playerServers(env: Env, user: SessionUser): Promise<PlayerServer[] | null> {
  try {
    const rows = await env.DB.prepare(`
      SELECT s.id, CASE WHEN lower(coalesce(s.listing_visibility,'public')) != 'hidden' THEN nullif(trim(s.public_slug),'') END AS slug,
        coalesce(nullif(trim(s.display_name),''), nullif(trim(s.hostname),''), nullif(trim(s.server_name),''), 'DayZ server') AS name,
        s.platform, s.game, a.latest_adm_file, ${psServer} AS psn, b.plan_key, b.plan_status
      FROM linked_servers s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN owner_billing_accounts b ON b.discord_user_id = u.discord_id
      LEFT JOIN adm_sync_state a ON a.linked_server_id = s.id
      WHERE u.id = ? AND u.discord_id = ?
        AND lower(s.status) IN ('live','active') AND coalesce(s.merged_into_server_id,'') = ''
        AND lower(coalesce(s.lifecycle_status,'active_live')) IN (${serverLifecycleInSql(SERVER_LIFECYCLE_PUBLIC_LIVE_STATUSES)})
        AND nullif(trim(s.nitrado_service_id),'') IS NOT NULL
      ORDER BY s.created_at ASC, s.id ASC
      LIMIT ?`).bind(user.id, user.discord_id, getPlanConfig("pro").max_linked_servers).all<Row>();
    const servers = rows.results ?? [];
    const account = servers[0];
    if (!account) return [];
    const plan = effectiveEntitlementPlan(normalizePlanKey(account.plan_key), account.plan_status);
    return servers.slice(0, getPlanConfig(plan).max_linked_servers).map(row => {
      const platform = playerPlatform(row.platform, row.game, row.latest_adm_file);
      return { id: row.id, slug: row.slug, name: row.name, platform, psn: platform === "PlayStation" && row.psn === 1 };
    });
  } catch {
    return null;
  }
}
