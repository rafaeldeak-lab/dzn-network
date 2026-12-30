import { clearForVerification, consoleGate, fresh, psServer, uniqueConsoleProfile } from "./fair-binding";
import {
  mainIdentityGate, matchVerifiedConsole, parsePlayerGameIdentityClaimInput,
  publicServerWhere, readPublicIdentityServer, recentConsoleActivity,
} from "./player-game-identities";
import { readMainAccount } from "./player-main-account";
import type { Env, SessionUser } from "./types";

type Player = Pick<SessionUser, "id" | "discord_id">;
type Wait = { id: string; public_slug: string; server_name: string; expires_at: string };
type Due = {
  wait_id: string; user_id: string; owner_discord: string; valid: number; active: number;
  id: string; player_id: string; player_name: string; linked_server_id: string;
  server_name: string; public_slug: string; discord_id: string | null;
};

const serverName = "coalesce(nullif(s.display_name,''),nullif(s.hostname,''),s.server_name,s.nitrado_service_name,'your server')";
const available = `${fresh} AND ${clearForVerification} AND ${psServer}
  AND s.id IN (SELECT id FROM linked_servers WHERE ${publicServerWhere})
  AND NOT EXISTS (SELECT 1 FROM player_main_accounts m WHERE m.user_id=a.user_id
    AND (m.discord_id<>u.discord_id OR lower(trim(m.main_name))<>lower(a.handle)))
  AND NOT EXISTS (SELECT 1 FROM player_game_identity_links l WHERE l.user_id=a.user_id AND l.linked_server_id=s.id)
  AND NOT EXISTS (SELECT 1 FROM player_game_identity_claims c WHERE c.user_id=a.user_id
    AND c.linked_server_id=s.id AND c.status IN ('pending','rejected'))`;
const stillValid = `w.expires_at>CURRENT_TIMESTAMP AND w.user_id=u.id AND w.discord_id=u.discord_id
  AND w.linked_server_id=s.id AND w.provider_key=a.provider_key AND w.handle=lower(a.handle)
  AND ${available}`;
const joins = `FROM player_link_waits w JOIN users u ON u.id=w.user_id
  JOIN dzn_fair_accounts a ON a.user_id=u.id JOIN linked_servers s ON s.id=w.linked_server_id`;

function notInstalled(error: unknown) {
  return /no such table: (?:main\.)?player_link_waits\b/i.test(String(error));
}

export async function playerLinkWaits(db: D1Database, user: Player) {
  try {
    return (await db.prepare(`SELECT w.id,s.public_slug,${serverName} AS server_name,w.expires_at
      ${joins} WHERE w.user_id=? AND w.discord_id=? AND ${stillValid} ORDER BY w.expires_at LIMIT 5`)
      .bind(user.id,user.discord_id).all<Wait>()).results ?? [];
  } catch (error) {
    if (notInstalled(error)) return [];
    throw error;
  }
}

// The player must press Link my stats. Never create an instruction from a profile
// view, a name lookup, a previous failed attempt or an unverified form value.
export async function waitForPlayerActivity(env: Env, user: Player, input: Parameters<typeof parsePlayerGameIdentityClaimInput>[0]) {
  const parsed = parsePlayerGameIdentityClaimInput(input);
  if (!parsed.ok || parsed.requestSource !== "gamertag_lookup") return null;
  const db = env.DB;
  const server = await readPublicIdentityServer(db, parsed.serverRef);
  if (!server) return null;
  const account = await readMainAccount(env,user);
  if (account.state === "required" || account.state === "unavailable") return null;
  const ref = server.linked_server_id;
  const name = parsed.playerReference.toLowerCase();
  const existing = `w.user_id=? AND w.linked_server_id=? AND w.handle=? AND w.discord_id=? AND ${stillValid}`;
  try {
    // Repeated clicks do not extend the deadline, notify owners or reserve a profile.
    const result = await db.batch([
      db.prepare(`DELETE FROM player_link_waits WHERE user_id=? AND linked_server_id=? AND
        id NOT IN (SELECT w.id ${joins} WHERE w.user_id=? AND ${stillValid})`).bind(user.id,ref,user.id),
      db.prepare(`INSERT INTO player_link_waits(id,user_id,discord_id,linked_server_id,provider_key,handle,expires_at)
        SELECT ?,u.id,u.discord_id,s.id,a.provider_key,lower(a.handle),datetime(a.checked_at,'+30 days')
        FROM users u JOIN dzn_fair_accounts a ON a.user_id=u.id JOIN linked_servers s ON s.id=?
        LEFT JOIN player_profiles p ON p.linked_server_id=s.id AND lower(trim(p.player_name))=lower(a.handle)
        WHERE u.id=? AND u.discord_id=? AND lower(a.handle)=? AND trim(a.handle)<>'' AND ${available}
        AND (SELECT count(*) FROM player_link_waits WHERE user_id=u.id AND expires_at>CURRENT_TIMESTAMP)<5
        AND (p.id IS NULL OR (${uniqueConsoleProfile} AND NOT (${recentConsoleActivity})
          AND coalesce(trim(p.discord_id),'')='' AND (a.game_id IS NULL OR a.game_id=p.player_id)
          AND NOT EXISTS (SELECT 1 FROM player_game_identity_links l WHERE l.linked_server_id=s.id AND l.player_id=p.player_id)
          AND NOT EXISTS (SELECT 1 FROM player_game_identity_claims c WHERE c.linked_server_id=s.id
            AND c.player_id=p.player_id AND c.status IN ('pending','rejected'))))
        ON CONFLICT(user_id,linked_server_id) DO NOTHING`)
        .bind(crypto.randomUUID(),ref,user.id,user.discord_id,name),
      db.prepare(`SELECT w.id ${joins} WHERE ${existing}`).bind(user.id,ref,name,user.discord_id),
    ]);
    if (result[2].results?.length) return {ok:true, status:202, waiting:true,
      message:"Waiting for server activity. Play on this server with your confirmed PSN. We'll link your stats and notify you in DZN when the server syncs a unique match."};
    if ((await playerLinkWaits(db,user)).length >= 5) {
      const missing = await db.prepare(`SELECT 1 FROM dzn_fair_accounts a JOIN linked_servers s ON s.id=?
        WHERE a.user_id=? AND lower(a.handle)=? AND NOT EXISTS (SELECT 1 FROM player_profiles p
          WHERE p.linked_server_id=s.id AND lower(trim(p.player_name))=lower(a.handle) AND ${recentConsoleActivity})`)
        .bind(ref,user.id,name).first();
      if (missing) return {ok:false,status:429,message:"You can wait for up to five servers. Cancel a wait before adding another."};
    }
  } catch (error) {
    if (!notInstalled(error)) throw error;
  }
  return null;
}

export async function cancelPlayerLinkWait(db: D1Database, user: Player, id: string) {
  const result = await db.prepare("DELETE FROM player_link_waits WHERE id=? AND user_id=? AND discord_id=?")
    .bind(id,user.id,user.discord_id).run();
  return result.meta.changes === 1;
}

async function completeWait(env: Env, row: Due) {
  const db = env.DB;
  const player = { id:row.user_id, discord_id:row.owner_discord };
  const account = await readMainAccount(env,player);
  if (account.state === "unavailable") throw new Error("Main account unavailable");
  if (account.state === "required") return null;
  const gate = consoleGate(player.id,row.linked_server_id,row.player_id,row.id);
  const main = mainIdentityGate(player.discord_id,row.player_id,true);
  main.sql += ` AND ${gate.sql} AND EXISTS (SELECT 1 FROM player_link_waits w WHERE w.id=? AND ${stillValid})`;
  main.args.push(...gate.args,row.wait_id);
  if (account.state === "declared") {
    main.sql += " AND EXISTS (SELECT 1 FROM player_main_accounts WHERE user_id=? AND discord_id=? AND main_name=?)";
    main.args.push(player.id,player.discord_id,account.name ?? "");
  }
  // The wait must still exist when the claim is written. A cancellation, competing
  // runner or changed proof cannot win a stale read. Notify only on a committed link.
  return matchVerifiedConsole(db,player,row,main,undefined,linkId => [
    db.prepare(`INSERT INTO user_notifications
      (id,user_id,type,title,body,action_url,priority,dedupe_key,created_at,expires_at)
      SELECT ?,l.user_id,'player_link_approved','Your DayZ stats are linked',
        'We matched your PlayStation account on ' || ${serverName} || '. Open Game Stats to see your link.',
        '/player/profile?gameServer=' || s.public_slug || '#game-account',700,?,CURRENT_TIMESTAMP,datetime('now','+90 days')
      FROM player_game_identity_links l JOIN linked_servers s ON s.id=l.linked_server_id
      WHERE l.id=? AND l.user_id=? AND l.status='active'`)
      .bind(crypto.randomUUID(),"player-link-wait:"+row.wait_id,linkId,player.id),
    db.prepare(`DELETE FROM player_link_waits WHERE id=? AND EXISTS
      (SELECT 1 FROM player_game_identity_links WHERE id=? AND user_id=?)`).bind(row.wait_id,linkId,player.id),
  ]);
}

// Existing authenticated minute job. Rotate a bounded page, even when no one
// has played, so a busy server or a failed match cannot starve another player.
export async function processPlayerLinkWaits(env: Env) {
  const db = env.DB;
  let rows: Due[];
  try {
    rows = (await db.prepare(`SELECT w.id AS wait_id,w.user_id,w.discord_id AS owner_discord,
        (${stillValid}) AS valid, (p.id IS NOT NULL AND ${recentConsoleActivity}) AS active,
        w.linked_server_id,p.id,p.player_id,p.player_name,p.discord_id,
        ${serverName} AS server_name,s.public_slug
      FROM (SELECT * FROM player_link_waits WHERE next_check_at<=CURRENT_TIMESTAMP
        ORDER BY next_check_at,id LIMIT 32) w
      JOIN users u ON u.id=w.user_id JOIN dzn_fair_accounts a ON a.user_id=u.id
      JOIN linked_servers s ON s.id=w.linked_server_id
      LEFT JOIN player_profiles p ON p.id=(SELECT pp.id FROM player_profiles pp
        WHERE pp.linked_server_id=w.linked_server_id AND lower(trim(pp.player_name))=w.handle
        AND trim(pp.player_id)<>'' LIMIT 1)
      ORDER BY w.next_check_at,w.id`).all<Due>()).results ?? [];
  } catch (error) {
    if (notInstalled(error)) return {linked:0,failed:0};
    throw error;
  }
  let linked=0, failed=0, attempted=0;
  const expired:string[] = [], idle:string[] = [], retry:string[] = [];
  for (const row of rows) {
    if (!row.valid) { expired.push(row.wait_id); continue; }
    if (!row.active) { idle.push(row.wait_id); continue; }
    if (attempted >= 3) continue;
    attempted++;
    try {
      if (await completeWait(env,row)) linked++;
      else retry.push(row.wait_id);
    } catch {
      failed++;
      retry.push(row.wait_id);
    }
  }
  const updates:D1PreparedStatement[] = [];
  function rotate(sql:string, ids:string[]) {
    if (ids.length) updates.push(db.prepare(sql+" WHERE id IN ("+ids.map(()=>"?").join(",")+")").bind(...ids));
  }
  rotate("DELETE FROM player_link_waits",expired);
  rotate("UPDATE player_link_waits SET next_check_at=datetime('now','+55 seconds')",idle);
  rotate("UPDATE player_link_waits SET next_check_at=datetime('now','+5 minutes')",retry);
  if (updates.length) await db.batch(updates);
  return {linked,failed};
}
