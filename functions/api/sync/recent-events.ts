import { ensureMockUser, getSessionUser, requireDb } from "../../_lib/db";
import { json, methodNotAllowed } from "../../_lib/http";
import { isMockAuth, isMockNitrado } from "../../_lib/mock";
import type { Env, PagesFunction, SessionUser } from "../../_lib/types";

export const onRequest: PagesFunction = async ({ request, env }) => {
  if (request.method !== "GET") return methodNotAllowed();

  const user = await resolveUser(env, request);
  if (!user) return json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  try {
    const events = await readRecentAdmSyncEvents(
      env,
      user.id,
      sanitizeLinkedServerId(url.searchParams.get("linked_server_id")),
      sanitizeLimit(url.searchParams.get("limit")),
    );
    return json({ ok: true, events }, { headers: privateRecentEventsHeaders() });
  } catch (error) {
    return json({
      ok: true,
      events: [],
      stale: true,
      warning: error instanceof Error ? error.message : "Recent sync events unavailable",
      reason: "recent_events_temporarily_unavailable",
    }, { headers: privateRecentEventsHeaders() });
  }
};

async function resolveUser(env: Env, request: Request): Promise<SessionUser | null> {
  const user = await getSessionUser(env, request);
  if (user || !isMockAuth(env.MOCK_AUTH)) return user;

  const mock = await ensureMockUser(env);
  return {
    id: mock.userId,
    discord_id: mock.user.id,
    username: mock.user.username,
    avatar: mock.user.avatar,
  };
}

function sanitizeLinkedServerId(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9-]{8,80}$/.test(value) ? value : null;
}

function sanitizeLimit(value: unknown) {
  const limit = typeof value === "string" ? Number(value) : 8;
  return Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 10) : 8;
}

async function readRecentAdmSyncEvents(
  env: Env,
  userId: string,
  linkedServerId: string | null,
  limit: number,
) {
  const db = requireDb(env);
  const linkedServer = await db
    .prepare(
      `SELECT id
       FROM linked_servers
       WHERE user_id = ?
         AND (? IS NULL OR id = ?)
       ORDER BY COALESCE(updated_at, created_at) DESC
       LIMIT 1`,
    )
    .bind(userId, linkedServerId, linkedServerId)
    .first<{ id: string }>();
  if (!linkedServer) throw new Error("No linked server found");

  const includeMock = isMockNitrado(env.MOCK_NITRADO) ? 1 : 0;
  // Resolve evidence only for the owner's limited result. A stats row can precede
  // "bled out" in Xbox ADM. Require the same timestamp and entire player block.
  // No source text, player identifiers, positions or filenames leave this query.
  const result = await db
    .prepare(
      `WITH recent AS MATERIALIZED (
       SELECT source, event_type, player_name, killer_name, victim_name, weapon, distance, occurred_at, created_at, death_id, event_priority, sort_time
       FROM (
         SELECT
           'kill' AS source,
           'player_killed' AS event_type,
           NULL AS player_name,
           killer_name,
           victim_name,
           weapon,
           distance,
           occurred_at,
           created_at,
           NULL AS death_id,
           0 AS event_priority,
           COALESCE(occurred_at, created_at) AS sort_time
         FROM kill_events
         WHERE linked_server_id = ?
           AND (
             ? = 1
             OR (
               COALESCE(killer_name, '') NOT LIKE 'MockSurvivor%'
               AND COALESCE(killer_name, '') NOT LIKE 'MockBandit%'
               AND COALESCE(killer_name, '') NOT LIKE 'MockRunner%'
               AND COALESCE(victim_name, '') NOT LIKE 'MockSurvivor%'
               AND COALESCE(victim_name, '') NOT LIKE 'MockBandit%'
               AND COALESCE(victim_name, '') NOT LIKE 'MockRunner%'
             )
           )

         UNION ALL

         SELECT
           'player' AS source,
           event_type,
           player_name,
           NULL AS killer_name,
           NULL AS victim_name,
           NULL AS weapon,
           NULL AS distance,
           occurred_at,
           created_at,
           CASE WHEN event_type IN ('player_died_stats', 'player_killed_environment') THEN id END AS death_id,
           CASE
             WHEN event_type IN ('player_suicide', 'player_killed_environment', 'player_died_stats') THEN 1
             WHEN event_type IN ('player_connected', 'player_disconnected', 'playerlist_snapshot') THEN 2
             ELSE 3
           END AS event_priority,
           COALESCE(occurred_at, created_at) AS sort_time
         FROM player_events
         WHERE linked_server_id = ?
           AND event_type NOT LIKE 'player_hit%'
           AND (
             ? = 1
             OR (
               COALESCE(player_name, '') NOT LIKE 'MockSurvivor%'
               AND COALESCE(player_name, '') NOT LIKE 'MockBandit%'
               AND COALESCE(player_name, '') NOT LIKE 'MockRunner%'
             )
           )

         UNION ALL

         SELECT
           'build' AS source,
           event_type,
           player_name,
           NULL AS killer_name,
           NULL AS victim_name,
           COALESCE(tool, placed_class, build_part) AS weapon,
           NULL AS distance,
           occurred_at,
           created_at,
           NULL AS death_id,
           4 AS event_priority,
           COALESCE(occurred_at, created_at) AS sort_time
         FROM build_events
         WHERE linked_server_id = ?
           AND (
             ? = 1
             OR (
               COALESCE(player_name, '') NOT LIKE 'MockSurvivor%'
               AND COALESCE(player_name, '') NOT LIKE 'MockBandit%'
               AND COALESCE(player_name, '') NOT LIKE 'MockRunner%'
             )
           )
       )
       ORDER BY event_priority ASC, sort_time DESC, created_at DESC
       LIMIT ?
       )
       SELECT source, recent.event_type, recent.player_name, killer_name, victim_name, weapon, distance,
              recent.occurred_at, recent.created_at,
              CASE
                WHEN recent.event_type = 'player_suicide' THEN 'Suicide'
                WHEN recent.event_type = 'player_killed_environment' AND lower(rtrim(p.raw_line, ' .')) LIKE '%) bled out' THEN 'Blood loss'
                WHEN recent.event_type = 'player_killed_environment' AND lower(trim(p.raw_line)) LIKE '%) killed by infected' THEN 'Infected'
                WHEN recent.event_type = 'player_died_stats' AND instr(p.raw_line, ') died. Stats>') > 0 AND EXISTS (
                  SELECT 1 FROM adm_raw_events AS evidence
                  WHERE evidence.source_service_id = p.source_service_id
                    AND evidence.source_adm_file = p.source_adm_file
                    AND evidence.source_line_number = p.source_line_number + 1
                    AND evidence.linked_server_id = p.linked_server_id
                    AND rtrim(evidence.raw_line, ' .') = substr(p.raw_line, 1, instr(p.raw_line, ') died. Stats>')) || ' bled out'
                ) THEN 'Blood loss'
              END AS cause
       FROM recent
       LEFT JOIN player_events AS p ON p.id = recent.death_id
       ORDER BY recent.event_priority ASC, recent.sort_time DESC, recent.created_at DESC`,
    )
    .bind(
      linkedServer.id,
      includeMock,
      linkedServer.id,
      includeMock,
      linkedServer.id,
      includeMock,
      limit,
    )
    .all<{
      source: "kill" | "player" | "build";
      event_type: string;
      player_name: string | null;
      killer_name: string | null;
      victim_name: string | null;
      weapon: string | null;
      distance: number | null;
      occurred_at: string | null;
      created_at: string | null;
      cause: "Blood loss" | "Infected" | "Suicide" | null;
    }>();

  return (result.results ?? []).map(event => {
    if (event.cause === "Blood loss") return { ...event, event_label: "Bled out" };
    if (event.cause === "Infected") return { ...event, event_label: "Killed by infected" };
    if (event.cause === "Suicide") return { ...event, event_label: "Suicide" };
    return event;
  });
}

function privateRecentEventsHeaders() {
  return {
    "cache-control": "private, max-age=10",
  };
}
