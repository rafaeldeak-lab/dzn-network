import {testXboxPilot} from "./test-fair-xbox";
import {Miniflare, Response as EdgeResponse} from "miniflare";
import {transpileModule,ModuleKind,ScriptTarget} from "typescript";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {identityTestUser,identityTransactionFixture} from "./test-player-game-identity-transactions";
import {checkConsole,loginSignal,recordSwitch,verifiedPSN} from "../functions/_lib/fair-binding";
import {award,decide,scanKills,standing,submitCase} from "../functions/_lib/fair-play";
import {createPlayerGameIdentityClaim,reviewPlayerGameIdentityClaim} from "../functions/_lib/player-game-identities";
import {issuePlayerGameIdentityProofCode,redeemPlayerGameIdentityProofCode} from "../functions/_lib/player-game-identity-proof-codes";
import {trackingBlock} from "../functions/_lib/tracking-platform";
import {onRequest as authStart} from "../functions/api/auth/discord/start";
import {onRequest as authCallback} from "../functions/api/auth/discord/callback";
import {onRequest as owner} from "../functions/api/owner/fair-play";
import {onRequest as player} from "../functions/api/player/fair-play";
import {hmacSha256} from "../functions/_lib/crypto";

export function fairFixture(){
  const f=identityTransactionFixture();
  f.env.SESSION_SECRET="local-test";
  f.env.DZN_PLATFORM_OWNER_DISCORD_IDS="12345678";
  f.sqlite.exec(`ALTER TABLE users ADD COLUMN created_at TEXT;
    UPDATE users SET created_at=datetime('now','-8 days');
    UPDATE users SET discord_id='12345678' WHERE id='admin';
    ALTER TABLE linked_servers ADD COLUMN nitrado_service_id TEXT;
    ALTER TABLE linked_servers ADD COLUMN game TEXT DEFAULT 'dayzps';
    ALTER TABLE linked_servers ADD COLUMN platform TEXT;
    ALTER TABLE linked_servers ADD COLUMN lifecycle_status TEXT DEFAULT 'active_live';
    CREATE TABLE player_events(linked_server_id,player_id,event_type,occurred_at);
    CREATE TABLE kill_events(linked_server_id,killer_id,victim_id,occurred_at);
    CREATE TABLE dzn_vault_grants(id,scope_type,scope_id,item_id,source_type,source_key,UNIQUE(scope_id,item_id));
    CREATE TABLE player_public_profiles(user_id,handle,status);
    CREATE TABLE player_profile_privacy_preferences(user_id, public_profile_enabled);
    INSERT INTO player_public_profiles VALUES('player-a','ranger','active');
    INSERT INTO player_profile_privacy_preferences VALUES('player-a',1);
    CREATE TABLE adm_sync_state(linked_server_id,last_sync_at,last_sync_status,consecutive_failed_adm_reads);
    CREATE TABLE sessions(user_id,session_token_hash,expires_at);
    DELETE FROM player_game_identity_claims;`);
  for(const file of ["0077_player_game_identity_proof_codes","0121_player_fair_play"])f.sqlite.exec(readFileSync("migrations/"+file+".sql","utf8"));
  return f;
}

async function checkEdgeConsent() {
  // Run the actual connection request in workerd. The outbound service
  // intercepts every subrequest, including any unintended redirect.
  const source=(name:string)=>transpileModule(readFileSync("functions/_lib/"+name+".ts","utf8"),{
    compilerOptions:{module:ModuleKind.ESNext,target:ScriptTarget.ES2022},
  }).outputText;
  const calls:string[]=[];
  const runtime=new Miniflare({
    compatibilityDate:"2026-05-13", host:"127.0.0.1", port:0, d1Databases:["DB"],
    modules:[
      {type:"ESModule",path:"verify.js",contents:`import {checkConsole} from './fair-binding';
        export default {async fetch(request,env){
          return Response.json(await checkConsole({DB:env.DB,SESSION_SECRET:"fixture"},{id:"sample"},"synthetic"))
        }}`},
      {type:"ESModule",path:"fair-binding",contents:source("fair-binding")},
      {type:"ESModule",path:"crypto",contents:source("crypto")},
    ],
    outboundService:async (request:{url:string})=>{
      calls.push(request.url);
      if (calls.length===1) return new EdgeResponse(null,{status:302,headers:{Location:"https://example.invalid/ignored"}});
      return EdgeResponse.json([{type:"playstation",id:"sample",name:"Ranger",verified:true}]);
    },
  });
  try{
    const db=await runtime.getD1Database("DB");
    await db.exec("CREATE TABLE dzn_fair_accounts(user_id TEXT PRIMARY KEY,provider_key TEXT UNIQUE,handle TEXT,checked_at TEXT,revision INTEGER DEFAULT 0)");
    assert.equal(await (await runtime.dispatchFetch("https://local.test")).json(),"unavailable");
    assert.equal(calls.length,1,"Never follow a connection redirect");
    assert.equal(await (await runtime.dispatchFetch("https://local.test")).json(),"connected");
    assert.deepEqual(calls,Array(2).fill("https://discord.com/api/v10/users/@me/connections"));
    assert.equal((await db.prepare("SELECT handle FROM dzn_fair_accounts").first())?.handle,"Ranger");
  } finally {await runtime.dispose()}
}

export async function testFairPlay(){
  await checkEdgeConsent();
  await testXboxPilot();
  const f=fairFixture(),db=f.env.DB,pk="player-a",p=identityTestUser(pk,"discord-a"),a=identityTestUser("owner-a","owner-discord");
  const original=globalThis.fetch;
  try{
    for(const game of ["dayzxb","dayzstandalone","DayZ","DayZ PC"])assert.ok(trackingBlock({game}));
    assert.equal(trackingBlock({game:"dayzps"}),null);
    assert.ok(trackingBlock({game:"dayzps",platform:"PC"}));
    const record={type:"playstation",id:"fixture",name:"Survivor",verified:true};
    for(const invalid of [[{...record,verified:false}],[{...record,revoked:true}],[record,record],[{...record,type:"xbox"}]])assert.equal(verifiedPSN(invalid),null);
    const claim=()=>createPlayerGameIdentityClaim(f.env,p,{server_slug:"server-a",player_reference:"Survivor"},true);
    assert.equal((await claim()).status,409);
    Object.assign(f.env,{DISCORD_CLIENT_ID:"local-client",DISCORD_CLIENT_SECRET:"synthetic",DISCORD_REDIRECT_URI:"https://dzn.test/api/auth/discord/callback"});
    const oauth=(path:string,cookie="")=>({env:f.env,params:{},data:{},next:async()=>new Response(),waitUntil:()=>{},
      request:new Request("https://dzn.test/api/auth/discord/"+path,{headers:{cookie}})});
    const normal=await authStart(oauth("start?returnTo=/player"));
    assert.equal(new URL(normal.headers.get("location")!).searchParams.get("scope"),"identify guilds");
    const start=await authStart(oauth("start?returnTo=%2Fplayer%2Ffair-play%3Fconnect%3Dpsn"));
    const authUrl=new URL(start.headers.get("location")!);
    assert.equal(authUrl.searchParams.get("scope"),"identify connections");
    const cookies=start.headers.getSetCookie().map(v=>v.split(";")[0]).join("; ")+"; dzn_session=local";
    f.sqlite.prepare("INSERT INTO sessions VALUES('player-a',?,'2099-01-01')").run(await hmacSha256("local","local-test"));
    const blocked=await authStart(oauth("start?returnTo=%2Fplayer%2Ffair-play%3Fconnect%3Dxbox","dzn_session=local"));
    assert.equal(blocked.headers.get("location"),"/player/fair-play?result=pilot");
    assert.equal(blocked.headers.get("set-cookie"),null);
    let identity="discord-b",checks=0;
    globalThis.fetch=async input=>{
      const url=String(input);
      if(url.endsWith("/oauth2/token"))return Response.json({access_token:"synthetic"});
      if(url.endsWith("/users/@me"))return Response.json({id:identity});
      if(url.endsWith("/users/@me/connections")){checks++;return Response.json([record])}
      throw Error("Unexpected additional OAuth request");
    };
    const callback=()=>authCallback(oauth("callback?code=local&state="+authUrl.searchParams.get("state"),cookies));
    assert.equal((await callback()).headers.get("location"),"/player/fair-play?result=session");
    assert.equal(checks,0);
    identity="discord-a";
    assert.equal((await callback()).headers.get("location"),"/player/fair-play?result=connected");
    assert.equal(checks,1);
    assert.equal(await checkConsole(f.env,identityTestUser("player-b","discord-b"),"fixture"),"conflict");
    globalThis.fetch=original;
    f.sqlite.exec("UPDATE linked_servers SET game='dayzxb'");
    assert.equal((await claim()).status,409);
    f.sqlite.exec("UPDATE linked_servers SET game='dayzps',lifecycle_status='legacy_offline'");
    assert.equal((await claim()).status,409,"A retired server must never grant a new verified main");
    f.sqlite.exec("UPDATE linked_servers SET lifecycle_status='active_live'");
    const c=await claim();
    assert.ok(c.ok,JSON.stringify(c));
    const id=c.claim.id;
    const approve=()=>reviewPlayerGameIdentityClaim(f.env,a,id,{action:"approve"},true);
    assert.equal((await approve()).status,409);
    const code=await issuePlayerGameIdentityProofCode(f.env,a,id);
    assert.ok(code.ok);
    assert.ok((await redeemPlayerGameIdentityProofCode(f.env,p,{claim_id:id,proof_code:code.code})).ok);
    f.setBeforeBatch(()=>f.sqlite.exec("UPDATE dzn_fair_accounts SET held=1"));
    assert.equal((await approve()).status,409);
    f.sqlite.exec("UPDATE dzn_fair_accounts SET held=0");
    assert.equal((await approve()).status,200);
    assert.equal((await standing(db,pk)).tier,"Verified");
    assert.equal(await award(db,pk,pk,"trusted-welcome","crate",""),null);
    assert.ok(await award(db,"admin",pk,"duel-1","reward","supply-whiteout-weapon"));
    assert.equal(await award(db,"admin",pk,"duel-1","reward","supply-ashfall-weapon"),null);
    f.sqlite.exec(`WITH RECURSIVE ticks(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM ticks WHERE i<61)
      INSERT INTO player_events SELECT 'server-a','game-a','playerlist_entry',datetime('now',('-'||(i*5)||' minutes')) FROM ticks;
      INSERT INTO player_events VALUES ('server-a','game-a','playerlist_entry',datetime('now','-5 days'));`);
    assert.equal((await standing(db,pk)).seconds,18300);
    assert.equal((await standing(db,pk)).tier,"Trusted");
    assert.ok(await award(db,pk,pk,"trusted-welcome","crate",""));
    assert.equal(await award(db,pk,pk,"trusted-welcome","crate",""),null);
    f.sqlite.exec("UPDATE users SET created_at=datetime('now')");
    assert.equal((await standing(db,pk)).tier,"Verified");
    const req=Object.assign(new Request("https://dzn.test",{headers:{"CF-Connecting-IP":"192.0.2.1"}}),{cf:{}});
    for(const u of ["owner-a","player-b",pk])await loginSignal(f.env,req,u);
    assert.equal((await standing(db,pk)).tier,"Verified");
    assert.equal(f.sqlite.prepare("SELECT count(*) n FROM dzn_fair_cases WHERE kind='network'").get()?.n,1);
    f.sqlite.exec(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM k WHERE i<5)
      INSERT INTO kill_events SELECT 'server-a','game-a','other',strftime('%Y-%m-%dT%H:%M:%SZ','now','-'||i||' minutes') FROM k;`);
    await scanKills(db);
    assert.equal((await standing(db,pk)).tier,"Review");
    assert.equal(await award(db,"admin",pk,"duel-2","reward","supply-ashfall-weapon"),null);
    assert.ok(await submitCase(db,"player-b","report","Evidence details","@ranger"));
    assert.ok(!await submitCase(db,pk,"report","Cannot report self","@ranger"));
    assert.ok(await submitCase(db,pk,"appeal","Please check the game.",""));
    const appeal=String(f.sqlite.prepare("SELECT id FROM dzn_fair_cases WHERE kind='appeal'").get()?.id);
    assert.ok(await decide(db,"admin",appeal,pk,"release","Checked event."));
    assert.ok(!await decide(db,"admin",appeal,pk,"hold","Stale page."));
    await scanKills(db);
    assert.equal((await standing(db,pk)).tier,"Verified");
    for(let i=0;i<3;i++)await recordSwitch(db,pk);
    assert.equal((await standing(db,pk)).tier,"Review");
    assert.ok(await submitCase(db,pk,"recovery","Change the account.",""));
    const recovery=String(f.sqlite.prepare("SELECT id FROM dzn_fair_cases WHERE kind='recovery'").get()?.id);
    assert.ok(!await decide(db,"admin",recovery,pk,"reset","Active game link."));
    for(const u of ["admin",pk])f.sqlite.prepare("INSERT INTO sessions VALUES(?,?,'2099-01-01')").run(u,await hmacSha256(u,"local-test"));
    const context=(id:string,path="",post=false)=>({env:f.env,request:new Request("https://dzn.test/"+path,
      {headers:{Cookie:"dzn_session="+id},method:post?"POST":"GET"}),params:{},data:{},next:async()=>new Response(),waitUntil:()=>{}});
    assert.equal((await owner(context(pk))).status,403);
    assert.equal((await owner(context("admin","",true))).status,403);
    assert.equal((await owner(context("admin"))).status,200);
    assert.equal((await owner(context("admin","?user="+pk))).status,200);
    const res=await player(context(pk));
    assert.equal(res.status,200);
    assert.match(res.headers.get("cache-control")||"",/no-store/);
    assert.doesNotMatch(await res.text(),/Evidence details|192\.0\.2\.1|provider_key|game-a/);
    f.sqlite.exec("DELETE FROM player_game_identity_links;UPDATE player_profiles SET discord_id=NULL");
    assert.ok(await decide(db,"admin",recovery,pk,"reset","Identity independently confirmed."));
    assert.equal(f.sqlite.prepare("SELECT count(*) n FROM dzn_vault_grants").get()?.n,2);
    assert.equal(f.sqlite.prepare("SELECT game_id FROM dzn_fair_accounts WHERE user_id='player-a'").get()?.game_id,null);
    console.log("Fair Play membership, verification, recovery, holds, reports, privacy and award tests passed.");
  } finally {globalThis.fetch=original;f.close()}
}
