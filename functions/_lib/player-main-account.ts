import { isPlatformOwnerDiscordId } from "./platform-owner";
import { safeReturnTo } from "./oauth";
import type { Env, SessionUser } from "./types";

type Identity = Pick<SessionUser, "id" | "discord_id">;
type Detail = { state: "required" | "declared" | "linked" | "pending" | "exempt" | "unavailable"; name: string | null };

export function mainName(value: unknown) {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>]/.test(value)) return null;
  const name = value.trim();
  return name.length <= 64 && /[\p{L}\p{N}]/u.test(name) ? name : null;
}

// Use the existing account and ownership records, never form-supplied IDs.
const linked = `EXISTS (SELECT 1 FROM player_game_identity_links l WHERE l.discord_id=u.discord_id
    AND l.user_id=u.id AND l.status='active' AND l.revoked_at IS NULL)
    OR EXISTS (SELECT 1 FROM player_profiles p WHERE p.discord_id=u.discord_id AND trim(p.player_id)<>'')`;
const pending = `EXISTS (SELECT 1 FROM player_game_identity_claims c WHERE c.discord_id=u.discord_id
    AND c.user_id=u.id AND c.status='pending')`;
const owns = `EXISTS (SELECT 1 FROM linked_servers s WHERE s.user_id=u.id
    AND lower(coalesce(s.status,'')) NOT IN ('deleted','merged') AND coalesce(s.merged_into_server_id,'')='')`;

export async function readMainAccount(env: Env, user: Identity): Promise<Detail> {
  if (isPlatformOwnerDiscordId(env, user.discord_id)) return { state: "exempt", name: null };
  try {
    const row = await env.DB.prepare(`SELECT CASE
        WHEN ${owns} THEN 'exempt'
        WHEN ${linked} THEN 'linked'
        WHEN ${pending} THEN 'pending'
        WHEN m.main_name IS NOT NULL THEN 'declared'
        ELSE 'required' END AS state, m.main_name AS name
      FROM users u LEFT JOIN player_main_accounts m ON m.user_id=u.id AND m.discord_id=u.discord_id
      WHERE u.id=? AND u.discord_id=?`).bind(user.id, user.discord_id).first<Detail>();
    if (row) return row;
  } catch { /* An unapplied migration must never prevent Discord authentication. */ }
  return { state: "unavailable", name: null };
}

export async function declareMain(env: Env, user: Identity, name: string, previous: string | null) {
  if (isPlatformOwnerDiscordId(env, user.discord_id) || mainName(name) !== name) return false;
  // Recheck eligibility at write time. Allow a spelling correction until the
  // first request, with an optimistic comparison to protect concurrent tabs.
  const saved = await env.DB.prepare(`INSERT INTO player_main_accounts(user_id,discord_id,main_name)
      SELECT u.id,u.discord_id,? FROM users u WHERE u.id=? AND u.discord_id=?
      AND NOT (${owns}) AND NOT (${linked}) AND NOT (${pending})
      ON CONFLICT(user_id) DO UPDATE SET main_name=excluded.main_name, declared_at=CURRENT_TIMESTAMP
      WHERE player_main_accounts.discord_id=excluded.discord_id AND player_main_accounts.main_name=?`)
    .bind(name, user.id, user.discord_id, previous).run();
  return saved.meta.changes === 1;
}

export function mainDestination(next: string | null) {
  const path = safeReturnTo(next, "/player");
  if (path.startsWith("//") || /^\/(?:api|login|logout|player\/main-account)(?:[./?#]|$)/i.test(path)) return "/player";
  return path;
}

export async function mainSignInPath(env: Env, user: Identity, next: string) {
  const path = mainDestination(next);
  if (/^\/(?:setup|billing|privacy|account|support)(?:[/?#]|$)/.test(path)) return path;
  return (await readMainAccount(env, user)).state === "required"
    ? "/player/main-account?next=" + encodeURIComponent(path) : path;
}
