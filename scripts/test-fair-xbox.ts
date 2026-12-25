import { Miniflare, Response as EdgeResponse } from "miniflare";
import { transpileModule, ModuleKind, ScriptTarget } from "typescript";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sha256 } from "../functions/_lib/crypto";
import { xboxConnection, xboxGamertag } from "../functions/_lib/fair-xbox";

export async function testXboxPilot(){
  const connected={type:"xbox",id:"fixture",name:"Tester #321",verified:true};
  for(const bad of [[{...connected,verified:false}],[{...connected,revoked:true}],[connected,connected],
    [{...connected,type:"playstation"}],[{...connected,name:""}],[{...connected,id:null}],[]]) {
    assert.equal(xboxGamertag(bad),null);
  }
  assert.equal(xboxConnection([]).result,"xbox_missing");
  assert.equal(xboxConnection([{...connected,verified:false}]).result,"xbox_unverified");
  assert.equal(xboxConnection([{...connected,revoked:true}]).result,"xbox_revoked");
  assert.equal(xboxConnection([connected,connected]).result,"xbox_multiple");
  assert.equal(xboxConnection([{...connected,name:""}]).result,"xbox_name");
  assert.equal(xboxConnection(null).result,"xbox_retry");
  const rental=await sha256("fixture"),tuple=await sha256(JSON.stringify(["tester","guild","fixture"]));
  // Replace only the two routing identifiers in the disposable worker.
  const modules=["fair-xbox","private-xbox","crypto","http","ranked-deaths"].map(path=>{
    let source=readFileSync("functions/_lib/"+path+".ts","utf8");
    if(path==="private-xbox")source=source
      .replace(/^const rental = "[^"]+";/m,'const rental = "'+rental+'";')
      .replace(/^const ownerGuildRental = "[^"]+";/m,'const ownerGuildRental = "'+tuple+'";');
    return {type:"ESModule" as const,path,contents:transpileModule(source,{
      compilerOptions:{module:ModuleKind.ESNext,target:ScriptTarget.ES2022}
    }).outputText};
  });
  let calls=0;
  const runtime=new Miniflare({
    host:"127.0.0.1",port:0,compatibilityDate:"2026-05-13",d1Databases:["DB"],
    modules:[
      {type:"ESModule",path:"entry.js",contents:`import {compareXbox,xboxPanel} from './fair-xbox';
        export default {async fetch(request,env){
          if(new URL(request.url).pathname==="/expired"){
            const clock=Date.now;
            try {
              Date.now=()=>clock()+1801000;
              return Response.json(await xboxPanel({DB:env.DB,SESSION_SECRET:"fixture"},request,{id:"tester",discord_id:"discord"}));
            } finally {Date.now=clock}
          }
          const user={id:"tester",discord_id:"discord"},data={DB:env.DB,SESSION_SECRET:"fixture"};
          if(new URL(request.url).pathname==="/connect"){
            const result=await compareXbox(data,request,user,"synthetic");
            return new Response(result.result,{headers:{"set-cookie":result.cookie}});
          }
          return Response.json(await xboxPanel(data,request,user));
        }}`},
      {type:"ESModule",path:"adm-parser",contents:"export const parseAdmLines=()=>[];"},
      {type:"ESModule",path:"db",contents:"export const requireDb=env=>env.DB;export const SESSION_COOKIE='dzn_session';"},
      ...modules,
    ],
    outboundService:async (req:{url:string})=>{
      assert.equal(req.url,"https://discord.com/api/v10/users/@me/connections");
      calls++;
      if(calls===1)return new EdgeResponse(null,{status:302,headers:{Location:"https://example.invalid/ignored"}});
      return EdgeResponse.json(calls===2?[]:[connected]);
    }
  });
  try{
    const db=await runtime.getD1Database("DB");
    await db.exec(`CREATE TABLE users(id,discord_id);
      INSERT INTO users VALUES('tester','discord');
      CREATE TABLE discord_guilds(owner_user_id,guild_id,is_owner);
      INSERT INTO discord_guilds VALUES('tester','guild',1);
      CREATE TABLE linked_servers(id,user_id,guild_id,nitrado_service_id,display_name,server_name,status,lifecycle_status,game,platform,merged_into_server_id);
      INSERT INTO linked_servers VALUES('server','tester','guild','fixture','','DayZ test','live','active_live','dayzxb','Xbox',null);
      CREATE TABLE adm_sync_state(linked_server_id,last_sync_at,consecutive_failed_adm_reads);
      CREATE TABLE player_profiles(linked_server_id,player_id,player_name,discord_id,kills,deaths,last_seen_at);
      INSERT INTO player_profiles VALUES('server','game','tester #321',null,2,3,'2026-12-22');
      CREATE TABLE kill_events(linked_server_id,victim_id,victim_name);
      INSERT INTO kill_events VALUES('server','game','Tester'),('elsewhere','game','Tester');
      CREATE TABLE player_game_identity_links(player_id,user_id,status);
      INSERT INTO player_game_identity_links VALUES('original-main','tester','active');
      CREATE TABLE adm_raw_events(linked_server_id,source_service_id,source_adm_file,source_line_number,raw_line,event_type);
      CREATE TABLE player_events(linked_server_id,player_id,source_service_id,source_adm_file,source_line_number,event_type,occurred_at,raw_line);
      INSERT INTO player_events VALUES('server','game','fixture','file',1,'player_connected','2026-12-22 01:00:00','');
      INSERT INTO player_events VALUES('server','game','fixture','file',2,'playerlist_entry','2026-12-22 01:00:01','');
      INSERT INTO player_events VALUES('server','game','fixture','file',3,'player_suicide','2026-12-22 01:00:02','');
      INSERT INTO player_events VALUES('server','game','fixture','file',4,'player_connected','2026-12-22 01:00:03','');`);
    const request=(path:string,cookie="")=>runtime.dispatchFetch("https://local.test/"+path,{headers:{cookie:"dzn_session=test; "+cookie}});
    const panel=async(cookie="")=>(await request("",cookie)).json() as Promise<{players:number;match?:{joins:number;pvp:number;suicides:number;observations:number}}|null>;
    assert.deepEqual((await panel())?.players,1);
    assert.equal((await panel())?.match,undefined);
    assert.equal(await (await request("connect")).text(),"xbox_retry");
    assert.equal(calls,1);
    assert.equal(await (await request("connect")).text(),"xbox_missing");
    const grant=await request("connect");
    assert.equal(await grant.text(),"xbox");
    const cookie=grant.headers.get("set-cookie")!;
    for(const key of ["Path=/api/player/fair-play","Max-Age=1800","Secure","HttpOnly","SameSite=Lax"])assert.ok(cookie.includes(key));
    assert.doesNotMatch(cookie,/tester|synthetic/i);
    const ticket=cookie.split(";")[0];
    const matched=(await panel(ticket))?.match;
    assert.ok(matched);
    assert.deepEqual([matched.joins,matched.pvp,matched.suicides,matched.observations],[1,1,1,1]);
    const expired=await request("expired",ticket);
    assert.equal((await expired.json() as {match?:unknown}).match,undefined);
    const other=await runtime.dispatchFetch("https://local.test/",{headers:{cookie:"dzn_session=other; "+ticket}});
    assert.equal((await other.json() as {match?:unknown}).match,undefined);
    assert.equal((await panel(ticket+"bad"))?.match,undefined);
    await db.exec("INSERT INTO player_game_identity_links VALUES('game','other','active')");
    assert.equal((await panel(ticket))?.match,undefined);
    await db.exec("UPDATE player_game_identity_links SET status='revoked' WHERE user_id='other'");
    await db.exec("UPDATE player_profiles SET player_name='another'");
    assert.equal((await panel(ticket))?.match,undefined);
    await db.exec("UPDATE player_profiles SET player_name='Tester #321'");
    await db.exec("INSERT INTO player_profiles VALUES('server','other','Tester #321',null,1,0,null)");
    assert.equal((await panel(ticket))?.match,undefined);
    for(const [field,original] of [["guild_id","guild"],["nitrado_service_id","fixture"],["user_id","tester"],["lifecycle_status","active_live"],["platform","Xbox"]]){
      await db.prepare("UPDATE linked_servers SET "+field+"=?").bind("other").run();
      assert.equal(await panel(ticket),null);
      await db.prepare("UPDATE linked_servers SET "+field+"=?").bind(original).run();
    }
    await db.exec("UPDATE discord_guilds SET is_owner=0");
    assert.equal(await panel(ticket),null);
    assert.equal(await (await request("connect")).text(),"pilot");
    assert.equal(calls,3);
    assert.equal((await db.prepare("SELECT player_id FROM player_game_identity_links WHERE user_id='tester' AND status='active'").first())?.player_id,"original-main");
  }finally{await runtime.dispose()}
}
