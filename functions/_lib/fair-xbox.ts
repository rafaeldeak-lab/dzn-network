import { decryptToken, encryptToken } from "./crypto";
import { SESSION_COOKIE } from "./db";
import { readCookie, setCookie } from "./http";
import { isDayZXbox, isPrivateRental, privateXboxOwner } from "./private-xbox";
import { NOT_RESPAWN_SQL } from "./ranked-deaths";
import type { Env, SessionUser } from "./types";

// This is an expiring comparison against one rental, never a second main.
export const xboxReturn = "/player/fair-play?connect=xbox";
const receipt = "__Secure-dzn_xbox_check";
const lifetime = 30 * 60;
type Rental = { id:string; guild_id:string; nitrado_service_id:string; game:string; platform:string; name:string };
type Proof = { name:string; expires:number };
const cookie = (value:string) => setCookie(receipt,value,{path:"/api/player/fair-play",maxAge:value?lifetime:0});

export async function xboxRental(env:Env, user:SessionUser) {
  const rows = await env.DB.prepare(`SELECT s.id,s.guild_id,s.nitrado_service_id,s.game,s.platform,
      coalesce(nullif(s.display_name,''),s.server_name,'DayZ Xbox') name
    FROM linked_servers s JOIN users u ON u.id=s.user_id
    WHERE u.id=? AND u.discord_id=? AND s.status='live' AND s.lifecycle_status='active_live'
      AND coalesce(s.merged_into_server_id,'')='' AND lower(s.game) IN ('dayzxb','dayz')
      AND s.nitrado_service_id IS NOT NULL LIMIT 20`).bind(user.id,user.discord_id).all<Rental>();
  for (const server of rows.results ?? []) {
    if (isDayZXbox(server) && await isPrivateRental(server.nitrado_service_id)
        && await privateXboxOwner(env,user.id,server.guild_id,server.nitrado_service_id)) return server;
  }
  return null;
}

export function xboxConnection(data: unknown) {
  if (!Array.isArray(data)) return { result:"xbox_retry" };
  const accounts=data.filter(c=>c?.type==="xbox");
  if (!accounts.length) return {result:"xbox_missing"};
  const current=accounts.filter(c=>c.revoked===false || c.revoked===undefined);
  if (!current.length) return {result:"xbox_revoked"};
  const verified=current.filter(c=>c.verified===true);
  if (!verified.length) return {result:"xbox_unverified"};
  if (verified.length!==1) return {result:"xbox_multiple"};
  const c=verified[0];
  if (typeof c.id!=="string" || !c.id.trim() || typeof c.name!=="string"
    || c.name!==c.name.trim() || !/^[\p{L}\p{M}\p{N} _-]{1,32}(?:#\d{1,8})?$/u.test(c.name)) return {result:"xbox_name"};
  return {result:"xbox",name:String(c.name)};
}

export function xboxGamertag(data: unknown) {
  return xboxConnection(data).name ?? null;
}

function binding(env:Env,request:Request,user:SessionUser,server:Rental) {
  const session=readCookie(request,SESSION_COOKIE);
  if (!env.SESSION_SECRET || !session) throw new Error("Session required");
  return JSON.stringify(["xbox-test-v1",env.SESSION_SECRET,user.id,user.discord_id,session,server.id,server.guild_id,server.nitrado_service_id]);
}

export const clearXboxCheck=()=>cookie("");

export async function compareXbox(env:Env,request:Request,user:SessionUser,token:string) {
  const server=await xboxRental(env,user);
  if (!server) return {result:"pilot",cookie:cookie("")};
  const response=await fetch("https://discord.com/api/v10/users/@me/connections",{
    headers:{Authorization:"Bearer "+token},redirect:"manual",signal:AbortSignal.timeout(8000),
  });
  if(!response.ok)return {result:"xbox_retry",cookie:cookie("")};
  const {name,result}=xboxConnection(await response.json());
  if (!name) return {result,cookie:cookie("")};
  const proof:Proof={name,expires:Date.now()+lifetime*1000};
  const sealed=await encryptToken(JSON.stringify(proof),binding(env,request,user,server));
  return {result:"xbox",cookie:cookie([sealed.encryptedToken,sealed.iv,sealed.authTag].join("."))};
}

async function readProof(env:Env,request:Request,user:SessionUser,server:Rental):Promise<Proof|null> {
  try {
    const value=readCookie(request,receipt);
    if (!value || value.length>1024) return null;
    const parts=value.split(".");
    if(parts.length!==3) return null;
    const proof:Proof=JSON.parse(await decryptToken(parts[0],parts[1],parts[2],binding(env,request,user,server)));
    return typeof proof.name==="string" && proof.expires>Date.now()?proof:null;
  } catch {return null}
}

export async function xboxPanel(env:Env,request:Request,user:SessionUser) {
  const server=await xboxRental(env,user);
  if(!server)return null;
  const proof=await readProof(env,request,user,server);
  const db=env.DB;
  const summary=await db.prepare(`SELECT
    (SELECT count(*) FROM player_profiles WHERE linked_server_id=s.id AND trim(player_id)<>'') players,
    (SELECT count(*) FROM player_events WHERE linked_server_id=s.id AND event_type='playerlist_entry') samples,
    (SELECT max(occurred_at) FROM player_events WHERE linked_server_id=s.id) latest,
    a.last_sync_at synced, a.consecutive_failed_adm_reads failures
    FROM linked_servers s LEFT JOIN adm_sync_state a ON s.id=a.linked_server_id
    WHERE s.id=? AND s.user_id=? AND s.guild_id=? AND s.nitrado_service_id=? AND s.status='live' AND s.lifecycle_status='active_live'`)
    .bind(server.id,user.id,server.guild_id,server.nitrado_service_id).first();
  if(!summary)return null;
  const panel={...summary,serverId:server.id,server:server.name,expires:proof?.expires??null};
  if(!proof)return panel;

  // An exact display-name match is useful as a test only. Never infer an
  // ADM ID from a Discord ID or count pilot activity towards Trusted.
  const matches=await db.prepare(`SELECT player_id,discord_id FROM player_profiles
    WHERE linked_server_id=? AND lower(trim(player_name))=lower(?) AND trim(player_id)<>'' LIMIT 2`)
    .bind(server.id,proof.name).all<{player_id:string;discord_id:string|null}>();
  const rows=matches.results??[];
  if(rows.length!==1 || (rows[0].discord_id && rows[0].discord_id!==user.discord_id))return panel;
  const game=rows[0].player_id;
  const activity=await db.prepare(`SELECT p.kills, p.deaths,
      (SELECT count(*) FROM kill_events k WHERE k.linked_server_id=p.linked_server_id AND k.victim_id=p.player_id AND k.victim_name IS NOT NULL) pvp,
      (SELECT count(*) FROM player_events e WHERE e.linked_server_id=p.linked_server_id AND e.player_id=p.player_id AND e.event_type='player_suicide') suicides,
      (SELECT count(*) FROM player_events WHERE linked_server_id=p.linked_server_id AND player_id=p.player_id AND event_type='player_connected' AND ${NOT_RESPAWN_SQL}) joins,
      (SELECT count(*) FROM player_events WHERE linked_server_id=p.linked_server_id AND player_id=p.player_id AND event_type='playerlist_entry') observations,
      p.last_seen_at lastSeen FROM player_profiles p JOIN linked_servers s ON s.id=p.linked_server_id
      WHERE s.id=? AND s.user_id=? AND s.guild_id=? AND s.nitrado_service_id=? AND s.status='live' AND s.lifecycle_status='active_live'
        AND p.player_id=? AND lower(trim(p.player_name))=lower(?) AND (coalesce(p.discord_id,'')='' OR p.discord_id=?)
        AND NOT EXISTS (SELECT 1 FROM player_game_identity_links l WHERE l.player_id=p.player_id AND l.status='active' AND l.user_id<>?)`)
    .bind(server.id,user.id,server.guild_id,server.nitrado_service_id,game,proof.name,user.discord_id,user.id).first();
  return activity ? {...panel,match:{...activity,name:proof.name}} : panel;
}
