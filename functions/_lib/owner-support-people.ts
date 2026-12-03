import { getOwnerPeopleBillingSummaries, unavailableOwnerPeopleBilling, type OwnerPeopleBillingSummary } from "./owner-people-billing";
import type { Env, SessionUser } from "./types";

const RESULT_LIMIT = 10;
const DISCORD_ID = /^[1-9][0-9]{16,19}$/;
const DISCORD_USERNAME = /^[a-zA-Z0-9_.-]{3,32}$/;

export type OwnerSupportPerson = {
  discordIdMasked: string;
  username: string | null;
  setupState: "linked" | "setup_incomplete" | "not_linked";
  linkedServerCount: number;
  verifiedServerCount: number;
  onboardingStep: number | null;
  completionPercent: number | null;
  lastSetupAt: string | null;
  billing: OwnerPeopleBillingSummary;
};

type PersonRow = {
  discord_id: string;
  username: string | null;
  linked_server_count: number;
  verified_server_count: number;
  current_step: number | null;
  completion_percent: number | null;
  draft_updated_at: string | null;
};

export function normalizeOwnerPeopleQuery(value: unknown): { mode: "id" | "username"; value: string } | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const query = value.trim().replace(/^@/, "");
  if (DISCORD_ID.test(query)) return { mode: "id", value: query };
  if (!DISCORD_USERNAME.test(query)) return null;
  return { mode: "username", value: query.toLowerCase() };
}

export async function searchOwnerSupportPeople(env: Env, query: NonNullable<ReturnType<typeof normalizeOwnerPeopleQuery>>) {
  // Select exact matches before joining; this is never a directory of all users.
  const predicate = query.mode === "id" ? "users.discord_id = ?" : "lower(users.username) = ?";
  const result = await env.DB.prepare(
    `WITH matches AS (
      SELECT users.id, users.discord_id, users.username
      FROM users
      WHERE ${predicate}
      ORDER BY users.discord_id
      LIMIT ?
    )
    SELECT matches.discord_id, matches.username, d.current_step, d.completion_percent, d.updated_at AS draft_updated_at,
      (SELECT COUNT(*) FROM linked_servers AS s WHERE s.user_id = matches.id
        AND lower(COALESCE(s.status, 'pending')) NOT IN ('deleted', 'merged')
        AND COALESCE(s.merged_into_server_id, '') = '') AS linked_server_count,
      (SELECT COUNT(*) FROM linked_servers AS s WHERE s.user_id = matches.id
        AND lower(COALESCE(s.status, 'pending')) NOT IN ('deleted', 'merged')
        AND COALESCE(s.merged_into_server_id, '') = ''
        AND s.verified_server = 1) AS verified_server_count
    FROM matches
    LEFT JOIN onboarding_drafts AS d ON d.user_id = matches.id
    ORDER BY matches.discord_id`,
  ).bind(query.value, RESULT_LIMIT + 1).all<PersonRow>();
  if (result.success !== true) throw new Error("owner_people_query_failed");
  const rows = result.results ?? [];
  const displayedRows = rows.slice(0, RESULT_LIMIT);
  const billingByUser = await getOwnerPeopleBillingSummaries(env, displayedRows.map((row) => row.discord_id));
  const people: OwnerSupportPerson[] = displayedRows.map((row) => ({
    discordIdMasked: DISCORD_ID.test(row.discord_id) ? row.discord_id.slice(0, 4) + "..." + row.discord_id.slice(-4) : "[redacted]",
    username: row.username,
    setupState: row.verified_server_count > 0 ? "linked"
      : row.linked_server_count > 0 || row.current_step !== null ? "setup_incomplete" : "not_linked",
    linkedServerCount: row.linked_server_count,
    verifiedServerCount: row.verified_server_count,
    onboardingStep: row.current_step,
    completionPercent: row.completion_percent,
    lastSetupAt: row.draft_updated_at,
    billing: billingByUser.get(row.discord_id) ?? unavailableOwnerPeopleBilling(),
  }));
  return { people, truncated: rows.length > RESULT_LIMIT };
}

export async function recordOwnerPeopleSearch(env: Env, user: SessionUser) {
  // 0055 already creates this table. Persist actor attribution but no query, matched
  // subject, result payload, Discord IDs, or request-supplied values in the receipt.
  const receipt = await env.DB.prepare(
    `INSERT INTO discord_owner_audit_log (id, actor_user_id, action, target_type, result)
     VALUES (?, ?, 'support_people_searched', 'site_account', 'success')`,
  ).bind(crypto.randomUUID(), user.id).run();
  if (receipt.success !== true || receipt.meta.changes !== 1) throw new Error("owner_people_audit_failed");
}
