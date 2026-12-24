import { award, decide, scanKills, standing } from "../../_lib/fair-play";
import { json, methodNotAllowed, readBoundedJson } from "../../_lib/http";
import { privateNoStoreHeaders } from "../../_lib/performance";
import { requirePlatformOwner } from "../../_lib/platform-owner";
import type { PagesFunction } from "../../_lib/types";

export const onRequest: PagesFunction = async ({request,env}) => {
  const auth=await requirePlatformOwner(env,request);
  const send=(data:unknown,status=200)=>json(data,{status,headers:privateNoStoreHeaders()});
  if (!auth.ok) return send({message:"Platform owner access required."},auth.response.status);
  const url=new URL(request.url);
  const db=env.DB;
  try {
    if (request.method==="POST") {
      if (request.headers.get("origin")!==url.origin) return send({message:"Open the Owner Console to continue."},403);
      const raw=await readBoundedJson<Record<string,unknown>>(request,4096);
      if (!raw.ok || !raw.value) return send({message:"Check the request."},400);
      const field=(key:string)=>{const v=raw.value[key];return typeof v==="string"?v.trim():""};
      const user=field("user"), action=field("action");
      if (action==="award") {
        const name=await award(db,auth.user.id,user,field("campaign").toLowerCase(),field("kind"),field("item"));
        return name ? send({message:name+" delivered to the Player Vault."})
         : send({message:"No award made. Check tier, unique round, duplicate item and available drops. Self-awards are blocked."},409);
      }
      const saved=await decide(db,auth.user.id,field("id"),user,action,field("note"));
      return saved ? send({message:"Decision recorded."}) : send({message:"No change. Check the case, independent reviewer and note. Recovery requires every active link and pending request to be closed."},409);
    }
    if (request.method!=="GET") return methodNotAllowed();
    const user=url.searchParams.get("user")?.slice(0,128);
    const query=url.searchParams.get("q")?.trim().slice(0,64)??"";
    const page=Math.max(0,Math.min(10000,Number.parseInt(url.searchParams.get("page")||"0",10)||0));
    await scanKills(db,user||undefined);
    if (user) {
      const profile=await db.prepare("SELECT id,username FROM users WHERE id=?").bind(user).first();
      if (!profile) return send({message:"Account unavailable."},404);
      const [status,history,evidence,awards]=await Promise.all([standing(db,user),
        db.prepare(`SELECT f.id,f.kind,f.user_id,f.created_at,f.detail,f.decision,f.response,f.reviewed_at,r.username reporter,o.username reviewer
          FROM dzn_fair_cases f LEFT JOIN users r ON r.id=f.reporter_id LEFT JOIN users o ON o.id=f.reviewer
          WHERE f.user_id=? ORDER BY f.decision IS NOT NULL,f.created_at DESC LIMIT 50`).bind(user).all(),
        db.prepare(`SELECT s.server_name server, count(*) matches, min(k.occurred_at) first_at, max(k.occurred_at) last_at
          FROM player_game_identity_links l JOIN kill_events k ON k.linked_server_id=l.linked_server_id AND k.killer_id=l.player_id
          JOIN linked_servers s ON s.id=l.linked_server_id WHERE l.user_id=? AND l.status='active' AND l.revoked_at IS NULL
          AND k.victim_id<>k.killer_id AND trim(k.victim_id)<>'' AND k.occurred_at>=strftime('%Y-%m-%dT%H:%M:%S','now','-24 hours')
          GROUP BY k.linked_server_id,k.victim_id HAVING count(*)>=5 ORDER BY matches DESC LIMIT 8`).bind(user).all(),
        db.prepare("SELECT kind,campaign,item,created_at FROM dzn_fair_awards WHERE user_id=? ORDER BY created_at DESC LIMIT 50").bind(user).all()]);
      return send({profile,status,evidence:evidence.results,cases:history.results,awards:awards.results});
    }
    const [queue,people,servers,counts]=await Promise.all([
      db.prepare(`SELECT f.id,f.user_id,u.username,f.kind,f.created_at,f.detail,f.decision,f.response,r.username reporter
        FROM dzn_fair_cases f JOIN users u ON u.id=f.user_id LEFT JOIN users r ON r.id=f.reporter_id
        WHERE instr(lower(u.username),lower(?))>0 OR instr(f.kind,lower(?))>0
        ORDER BY f.decision IS NOT NULL,f.created_at DESC,f.id LIMIT 26 OFFSET ?`).bind(query,query,page*25).all(),
      db.prepare(`SELECT u.id,u.username,a.handle,a.held,p.handle public_handle,m.main_name
        FROM users u LEFT JOIN dzn_fair_accounts a ON a.user_id=u.id LEFT JOIN player_public_profiles p ON p.user_id=u.id
        LEFT JOIN player_main_accounts m ON m.user_id=u.id WHERE instr(lower(u.username),lower(?))>0
        OR instr(lower(coalesce(a.handle,p.handle,'')),lower(?))>0 OR instr(lower(m.main_name),lower(?))>0
        OR instr(lower(p.handle),lower(?))>0 OR u.id=?
        ORDER BY a.held DESC,a.checked_at DESC,u.username,u.id LIMIT 26 OFFSET ?`).bind(query,query,query,query,query,page*25).all(),
      db.prepare(`SELECT coalesce(nullif(s.display_name,''),s.server_name,s.nitrado_service_name) name,s.game,s.platform,
        a.last_sync_at,a.last_sync_status,a.consecutive_failed_adm_reads failures,
        (SELECT max(e.occurred_at) FROM player_events e WHERE e.linked_server_id=s.id) last_event,
        (SELECT count(*) FROM kill_events k WHERE k.linked_server_id=s.id) kills
        FROM linked_servers s LEFT JOIN adm_sync_state a ON a.linked_server_id=s.id
        WHERE s.status='live' AND coalesce(s.merged_into_server_id,'')=''
          AND lower(coalesce(s.lifecycle_status,'active_live')) NOT IN ('legacy_offline','archived_hidden','final_sync_pending','final_sync_complete')
        ORDER BY a.last_sync_at DESC LIMIT 100`).all(),
      db.prepare(`SELECT count(*) total,sum(kind='report') reports,sum(kind='appeal') appeals,
        sum(kind='recovery') recoveries FROM dzn_fair_cases WHERE decision IS NULL`).first(),
    ]);
    return send({cases:(queue.results??[]).slice(0,25),people:(people.results??[]).slice(0,25),servers:servers.results,counts,
      more:(queue.results??[]).length>25||(people.results??[]).length>25});
  } catch { return send({message:"Could not complete that Fair Play check. Refresh before retrying."},503); }
};
