import { hmacSha256 } from "./crypto";
import type { Env, SessionUser } from "./types";

export const consoleReturn = "/player/fair-play?connect=psn";
export const psServer = `(lower(s.status) IN ('live','active')
  AND lower(coalesce(s.lifecycle_status,'active_live')) NOT IN ('legacy_offline','archived_hidden','final_sync_pending','final_sync_complete')
  AND coalesce(s.merged_into_server_id,'')='' AND lower(coalesce(s.platform,'')) NOT IN ('xbox','pc','steam')
  AND (lower(replace(s.game,' ','')) IN ('dayzps','dayzps4','dayzps5','dayzplaystation','dayzplaystation4','dayzplaystation5')
  OR (lower(s.platform) IN ('playstation','playstation4','playstation5','ps','ps4','ps5') AND lower(s.game)='dayz')))`;
export const fresh = "datetime(a.checked_at) BETWEEN datetime('now','-30 days') AND CURRENT_TIMESTAMP AND trim(a.provider_key)<>''";

// p is the exact imported profile, a is the session's Discord-attested account.
// A typed game ID must never disambiguate two players with the same name.
export const uniqueConsoleProfile = `trim(p.player_id)<>'' AND trim(a.handle)<>''
  AND lower(trim(p.player_name))=lower(a.handle)
  AND NOT EXISTS (SELECT 1 FROM player_profiles other
    WHERE other.linked_server_id=p.linked_server_id AND other.id<>p.id
    AND (other.player_id=p.player_id OR lower(trim(other.player_name))=lower(a.handle)))`;
export const clearForVerification = `a.held=0 AND NOT EXISTS (
  SELECT 1 FROM dzn_fair_cases f WHERE f.user_id=a.user_id
  AND f.kind IN ('kills','switch') AND f.decision IS NULL)`;

// All caller-supplied identifiers come from the session and resolved import.
// Repeat inside the claim/approval transaction to close stale-tab races.
export function consoleGate(user: string, server: string, game: string, profile: string, claim?: string) {
  let sql = `EXISTS (SELECT 1 FROM dzn_fair_accounts a JOIN linked_servers s ON s.id=?
    JOIN player_profiles p ON p.linked_server_id=s.id AND p.id=? AND p.player_id=?
    WHERE a.user_id=? AND a.held=0 AND ${fresh} AND ${psServer}
    AND lower(trim(p.player_name))=lower(a.handle) AND (a.game_id IS NULL OR a.game_id=p.player_id)
    AND NOT EXISTS (SELECT 1 FROM dzn_fair_accounts b WHERE b.game_id=p.player_id AND b.user_id<>a.user_id))`;
  const args = [server,profile,game,user];
  if (claim) {
    sql += ` AND EXISTS (SELECT 1 FROM player_game_identity_proof_codes pc
      WHERE pc.claim_id=? AND pc.status='consumed' AND pc.linked_server_id=?
      AND pc.consumed_by_user_id=? AND pc.issued_by_user_id<>pc.consumed_by_user_id)`;
    args.push(claim,server,user);
  }
  return { sql, args };
}

type Connection = { type?: string; id?: string; name?: string; verified?: boolean; revoked?: boolean };
export function verifiedPSN(data: unknown) {
  if (!Array.isArray(data)) return null;
  const valid = data.filter((c: Connection) => c?.type === "playstation" && c.verified === true &&
    (c.revoked === undefined || c.revoked === false) && typeof c.id === "string" && c.id.trim() && c.id.length <= 128 &&
    typeof c.name === "string" && /^[a-zA-Z0-9_-]{1,32}$/.test(c.name));
  return valid.length === 1 ? valid[0] as Required<Connection> : null;
}

export function psnIssue(data: unknown) {
  if (!Array.isArray(data)) return "unavailable";
  const accounts = data.filter((c: Connection) => c?.type === "playstation");
  if (!accounts.length) return "missing";
  const current = accounts.filter(c => c.revoked !== true);
  if (!current.length) return "psn_revoked";
  const confirmed = current.filter(c => c.verified === true);
  if (!confirmed.length) return "psn_unverified";
  return confirmed.length > 1 ? "psn_multiple" : "psn_invalid";
}

export async function checkConsole(env: Env, user: SessionUser, token: string) {
  if (!env.SESSION_SECRET) return "unavailable";
  // Workers supports manual or follow. Never follow a redirect with this token.
  const response = await fetch("https://discord.com/api/v10/users/@me/connections", {
    headers: { Authorization: "Bearer " + token }, redirect: "manual", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return "unavailable";
  const connections = await response.json();
  if (!Array.isArray(connections)) return "unavailable";
  const c = verifiedPSN(connections);
  if (!c) {
    await env.DB.prepare("UPDATE dzn_fair_accounts SET checked_at=NULL, revision=revision+1 WHERE user_id=?").bind(user.id).run();
    return psnIssue(connections);
  }
  const key = await hmacSha256("dzn:fair:psn:" + c.id, env.SESSION_SECRET);
  const result = await env.DB.prepare(`INSERT INTO dzn_fair_accounts(user_id,provider_key,handle,checked_at)
    SELECT ?,?,?,CURRENT_TIMESTAMP WHERE NOT EXISTS
    (SELECT 1 FROM dzn_fair_accounts WHERE provider_key=? AND user_id<>?)
    ON CONFLICT(user_id) DO UPDATE SET provider_key=excluded.provider_key, handle=excluded.handle,
      checked_at=CURRENT_TIMESTAMP,revision=revision+1
    WHERE dzn_fair_accounts.provider_key IS NULL OR dzn_fair_accounts.provider_key=excluded.provider_key`)
    .bind(user.id,key,c.name,key,user.id).run();
  if (result.meta.changes) return "connected";
  await env.DB.prepare("UPDATE dzn_fair_accounts SET checked_at=NULL,revision=revision+1 WHERE user_id=?").bind(user.id).run();
  await recordSwitch(env.DB,user.id);
  return "conflict";
}

export function autoCase(db: D1Database, user: string, kind: string, detail: string, predicate: string, args: string[]) {
  return db.prepare(`INSERT OR IGNORE INTO dzn_fair_cases(id,user_id,kind,detail)
    SELECT ?,?,?,? WHERE (${predicate}) AND NOT EXISTS
    (SELECT 1 FROM dzn_fair_cases WHERE user_id=? AND kind=? AND reviewed_at>=datetime('now','-24 hours'))`)
    .bind(crypto.randomUUID(),user,kind,detail,...args,user,kind);
}
export async function recordSwitch(db: D1Database, user: string) {
  await db.batch([
    db.prepare(`INSERT INTO dzn_fair_signals(user_id,kind,stamp) VALUES (?,'switch','')
      ON CONFLICT(user_id,kind) DO UPDATE SET attempts=CASE WHEN seen_at>=datetime('now','-1 hour')
      THEN attempts+1 ELSE 1 END, seen_at=CURRENT_TIMESTAMP`).bind(user),
    autoCase(db,user,"switch","Three or more conflicting main account attempts less than an hour apart.",
      "EXISTS (SELECT 1 FROM dzn_fair_signals WHERE user_id=? AND kind='switch' AND attempts>=3)",[user]),
  ]);
}

export async function loginSignal(env: Env, request: Request, user: string) {
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip || !env.SESSION_SECRET || !("cf" in request)) return;
  const key = await hmacSha256("dzn:network:" + new Date().toISOString().slice(0,10) + ":" + ip,env.SESSION_SECRET);
  const db = env.DB;
  await db.batch([
    db.prepare("DELETE FROM dzn_fair_signals WHERE seen_at<datetime('now','-24 hours')"),
    db.prepare(`INSERT INTO dzn_fair_signals(user_id,kind,stamp) VALUES (?,'network',?)
      ON CONFLICT(user_id,kind) DO UPDATE SET stamp=excluded.stamp,seen_at=CURRENT_TIMESTAMP`).bind(user,key),
    autoCase(db,user,"network","Three or more recent registrations on one network. Shared households are possible. Information only.",
      `(SELECT count(*) FROM dzn_fair_signals z JOIN users u ON u.id=z.user_id
       WHERE z.kind='network' AND z.stamp=? AND u.created_at>=datetime('now','-7 days'))>=3
       AND EXISTS (SELECT 1 FROM users WHERE id=? AND created_at>=datetime('now','-7 days'))`,[key,user]),
  ]);
}
