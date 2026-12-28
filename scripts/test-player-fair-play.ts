import {playerServers} from "../functions/_lib/player-server-options";
import {playerPlatform, serverForCheck} from "../lib/player-server-platform";
import {onRequest as identities} from "../functions/api/player/game-identities";
import {testXboxPilot} from "./test-fair-xbox";
import {Miniflare, Response as EdgeResponse} from "miniflare";
import {transpileModule,ModuleKind,ScriptTarget} from "typescript";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {identityTestUser,identityTransactionFixture} from "./test-player-game-identity-transactions";
import {checkConsole,loginSignal,recordSwitch,verifiedPSN,psnIssue} from "../functions/_lib/fair-binding";
import {award,decide,scanKills,standing,submitCase,verificationSummary} from "../functions/_lib/fair-play";
import {createPlayerGameIdentityClaim,readPlayerGameIdentityReadModel,reviewPlayerGameIdentityClaim} from "../functions/_lib/player-game-identities";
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

async function testAutomaticMatch(){
  const user=identityTestUser("player-a","discord-a");
  const observed="INSERT INTO player_events VALUES('server-a','game-a','playerlist_entry',CURRENT_TIMESTAMP)";
  const setup=()=>{
    const f=fairFixture();
    f.sqlite.exec("INSERT INTO dzn_fair_accounts(user_id,provider_key,handle,checked_at) VALUES ('player-a','one','survivor',CURRENT_TIMESTAMP)");
    const link=()=>createPlayerGameIdentityClaim(f.env,user,{server_slug:"server-a",player_reference:"Survivor"},true);
    return {...f,link,status:()=>standing(f.env.DB,user.id)};
  };
  const f=setup();
  try {
    f.sqlite.exec(observed);
    const linked=await f.link();
    assert.ok(linked.ok && linked.claim.status==="approved",JSON.stringify(linked));
    assert.equal((await f.status()).tier,"Verified");
    assert.equal((await verificationSummary(f.env.DB,user.id,null)).verification,"verified");
    assert.equal((await f.status()).previous,null);
    assert.equal((await f.status()).proofExpires,null);
    assert.equal(f.state().claim[0].reviewed_by_user_id,null);
    assert.equal(f.state().audit.length,3);
    assert.equal(f.state().notifications.length,0);
    assert.equal(f.sqlite.prepare("SELECT count(*) n FROM player_game_identity_proof_codes").get()?.n,0);
    assert.equal((await f.link()).status,200);
    assert.equal(f.state().links.length,1);
    const panel=await readPlayerGameIdentityReadModel(f.env,user);
    assert.equal(panel.active_links[0]?.verified_source,"discord_psn");
    assert.equal(panel.console_name,"survivor");
    // An older human-approved match also qualifies without a fabricated message.
    f.sqlite.exec("UPDATE player_game_identity_links SET verified_source='owner_approved',verified_by_user_id='owner-a'; UPDATE player_game_identity_claims SET reviewed_by_user_id='owner-a'");
    assert.equal((await f.status()).tier,"Verified");
    f.sqlite.exec("UPDATE dzn_fair_accounts SET checked_at=datetime('now','-31 days')");
    assert.equal((await f.status()).tier,"Explorer");
    f.sqlite.exec("UPDATE dzn_fair_accounts SET checked_at=CURRENT_TIMESTAMP; INSERT INTO player_profiles(id,linked_server_id,player_id,player_name) VALUES ('dup','server-a','game-b','Survivor')");
    assert.equal((await f.status()).tier,"Explorer");
    assert.equal((await f.status()).proofExpires,null);
    assert.equal((await f.status()).previous,linked.claim.id);
    const code=await issuePlayerGameIdentityProofCode(f.env,identityTestUser("owner-a","owner-discord"),linked.claim.id);
    assert.ok(code.ok);
    assert.ok((await f.status()).proofExpires);
    f.sqlite.exec("UPDATE player_game_identity_proof_codes SET expires_at=datetime('now','-1 minute')");
    assert.equal((await f.status()).proofExpires,null);
    f.sqlite.exec("DELETE FROM player_profiles WHERE id='dup'; UPDATE player_game_identity_links SET status='revoked',revoked_at=CURRENT_TIMESTAMP");
    assert.equal((await f.status()).tier,"Explorer");
    await f.link();
    assert.equal(f.state().links.length,1);
    assert.equal(f.state().links[0].status,"revoked");
  } finally {f.close()}
  const direct=setup();
  try {
    direct.sqlite.exec("UPDATE player_profiles SET discord_id='discord-a'");
    assert.equal((await direct.link()).status,200);
    assert.equal(direct.state().claim.length,0);
    direct.sqlite.exec(observed);
    assert.equal((await direct.link()).status,201);
    assert.equal((await direct.status()).tier,"Verified");
  } finally {direct.close()}
  const manual=setup();
  try {
    const request=await manual.link();
    assert.ok(request.ok && request.claim.status==="pending");
    assert.ok((await issuePlayerGameIdentityProofCode(manual.env,identityTestUser("owner-a","owner-discord"),request.claim.id)).ok);
    manual.sqlite.exec(observed);
    const retry=await manual.link();
    assert.ok(retry.ok && retry.claim.status==="pending");
    assert.equal(manual.state().links.length,0);
  } finally {manual.close()}
  const wait=setup();
  try {
    wait.sqlite.exec("INSERT INTO player_events VALUES('other','game-a','player_connected',CURRENT_TIMESTAMP),('server-a','game-a','playerlist_entry',datetime('now','-31 days'))");
    const first=await wait.link();
    assert.ok(first.ok && first.claim.status==="pending");
    assert.equal((await wait.status()).pending,1);
    wait.sqlite.exec(observed);
    const retry=await wait.link();
    assert.ok(retry.ok && retry.claim.status==="approved" && retry.claim.id===first.claim.id);
    assert.equal(wait.state().claim.length,1);
  } finally {wait.close()}
  for(const change of [
    "UPDATE dzn_fair_accounts SET held=1",
    "UPDATE dzn_fair_accounts SET checked_at=NULL",
    "UPDATE player_profiles SET discord_id='discord-b'",
    "INSERT INTO dzn_fair_cases(id,user_id,kind,detail) VALUES ('case','player-a','switch','Review')",
    "INSERT INTO player_profiles(id,linked_server_id,player_id,player_name) VALUES ('dup','server-a','game-b','SURVIVOR')",
    "UPDATE linked_servers SET listing_visibility='hidden'",
    "UPDATE linked_servers SET game='dayzxb'",
  ]){
    const race=setup();
    try {
      race.sqlite.exec(observed);
      race.setBeforeBatch(()=>race.sqlite.exec(change));
      await race.link();
      assert.equal(race.state().links.length,0,change);
      assert.equal((await race.status()).verified,0);
    } finally {race.close()}
  }
  const rollback=setup();
  try {
    rollback.sqlite.exec(observed);
    rollback.failAt(3);
    assert.equal((await rollback.link()).status,503);
    assert.equal(rollback.state().claim.length,0);
    assert.equal(rollback.state().links.length,0);
    assert.equal(rollback.sqlite.prepare("SELECT game_id FROM dzn_fair_accounts").get()?.game_id,null);
  } finally {rollback.close()}
}

async function testPlatformOptions(){
  const f=fairFixture(), ownerUser=identityTestUser("owner-a","owner-discord");
  const read=()=>playerServers(f.env,ownerUser);
  const endpoint=(route: typeof player, signedIn=true)=>route({env:f.env,request:new Request("https://dzn.test/?serverId=other&platform=xbox",
    {headers:signedIn?{Cookie:"dzn_session=fixture"}:{}}),params:{},data:{},next:async()=>new Response(),waitUntil:()=>{}});
  try{
    assert.equal(await read(),null,"Missing storage is not a player-only account");
    f.sqlite.exec(`
      ALTER TABLE linked_servers ADD COLUMN created_at TEXT;
      ALTER TABLE adm_sync_state ADD COLUMN latest_adm_file TEXT;
      CREATE TABLE owner_billing_accounts(discord_user_id TEXT PRIMARY KEY,plan_key TEXT,plan_status TEXT);
      INSERT INTO owner_billing_accounts VALUES('owner-discord','starter','trialing'),('other-owner','pro','active');
      UPDATE linked_servers SET created_at='01', nitrado_service_id='private-rental', server_name='Xbox in name only';
      INSERT INTO linked_servers(id,user_id,status,game,platform,nitrado_service_id,public_slug,created_at) VALUES
        ('other','owner-b','live','dayzxb','Xbox','other-secret','other','00'),
        ('gone','owner-a','live','dayzxb','Xbox','expired','gone','00'),
        ('merged','owner-a','live','dayzxb','Xbox','merged','merged','00'),
        ('incomplete','owner-a','pending','dayzxb','Xbox','incomplete','incomplete','00'),
        ('empty','owner-a','active','dayzxb','Xbox',NULL,'empty','00');
      UPDATE linked_servers SET lifecycle_status='archived_hidden' WHERE id='gone';
      UPDATE linked_servers SET merged_into_server_id='server-a' WHERE id='merged';
    `);
    f.sqlite.prepare("INSERT INTO sessions VALUES(?,?,'2099-01-01')").run(ownerUser.id,await hmacSha256("fixture","local-test"));
    assert.deepEqual(await playerServers(f.env,identityTestUser("player-b","discord-b")),[]);
    assert.deepEqual(await playerServers(f.env,identityTestUser("owner-a","other-owner")),[]);
    const ps=await read();
    assert.equal(ps?.length,1);
    assert.equal(ps?.[0].platform,"PlayStation");
    assert.equal(ps?.[0].psn,true);
    for(const route of [player,identities]){
      assert.equal((await endpoint(route,false)).status,401);
      const reply=await endpoint(route);
      assert.equal(reply.status,200);
      assert.match(reply.headers.get("cache-control")??"",/no-store/);
      const data=await reply.json() as {servers:unknown;pilot?:unknown;pilotId?:unknown};
      assert.deepEqual(data.servers,ps);
      assert.ok(!data.pilot&&!data.pilotId);
      assert.doesNotMatch(JSON.stringify(data.servers),/private-rental|discord|other-secret|trialing/i);
    }
    f.sqlite.exec("UPDATE linked_servers SET game='dayzxb', platform='Xbox One' WHERE id='server-a'");
    assert.equal((await read())?.[0].platform,"Xbox");
    for(const route of [player,identities]){
      const data=await (await endpoint(route)).json() as {pilot?:unknown;pilotId?:unknown};
      assert.ok(!data.pilot&&!data.pilotId,"Xbox metadata alone must not grant pilot access");
    }
    f.sqlite.exec(`INSERT INTO linked_servers(id,user_id,status,game,platform,nitrado_service_id,public_slug,created_at) VALUES
      ('second','owner-a','live','dayz','PS5','second','slug-two','02'),
      ('third','owner-a','live','dayzstandalone','Steam','third','slug-three','03'),
      ('extra','owner-a','live','dayzps',null,'extra','extra','04');`);
    assert.equal((await read())?.length,1);
    f.sqlite.exec("UPDATE owner_billing_accounts SET plan_key='pro',plan_status='active' WHERE discord_user_id='owner-discord'");
    const multi=await read()??[];
    assert.deepEqual(multi.map(s=>[s.platform,s.psn]),[["Xbox",false],["PlayStation",true],["PC",false]]);
    assert.equal(serverForCheck(multi,"second")?.platform,"PlayStation");
    assert.equal(serverForCheck(multi,"other")?.id,"server-a");
    assert.equal(serverForCheck(multi,"third","Xbox")?.id,"server-a");
    assert.equal(serverForCheck(multi.slice(0,1),"second","PlayStation")?.platform,"Xbox");
    f.sqlite.exec("UPDATE linked_servers SET game='dayzps4', platform=NULL WHERE id='third'");
    assert.deepEqual((await read())?.map(s=>s.platform),["Xbox","PlayStation","PlayStation"]);
    Object.assign(f.env,{DISCORD_CLIENT_ID:"client",DISCORD_CLIENT_SECRET:"fixture",DISCORD_REDIRECT_URI:"https://dzn.test/api/auth/discord/callback"});
    const context=(path:string,cookie="")=>({env:f.env,params:{},data:{},next:async()=>new Response(),waitUntil:()=>{},
      request:new Request("https://dzn.test/api/auth/discord/"+path,{headers:{cookie:"dzn_session=fixture; "+cookie}})});
    const original=globalThis.fetch;
    let identity=ownerUser.discord_id;
    try{
      globalThis.fetch=async input=>{
        const url=String(input);
        if(url.endsWith("/oauth2/token"))return Response.json({access_token:"synthetic"});
        if(url.endsWith("/users/@me"))return Response.json({id:identity});
        if(url.endsWith("/users/@me/connections"))return Response.json([]);
        throw Error("Unexpected request");
      };
      async function prepare(id:string){
        const start=await authStart(context("start?returnTo=%2Fplayer%2Ffair-play%3Fconnect%3Dpsn&serverId="+encodeURIComponent(id)));
        const url=new URL(start.headers.get("location")!);
        assert.equal(url.searchParams.get("scope"),"identify connections");
        assert.ok(!url.searchParams.has("serverId"));
        const cookies=start.headers.getSetCookie().map(value=>value.split(";")[0]).join("; ");
        return async()=> (await authCallback(context("callback?code=local&state="+url.searchParams.get("state"),cookies))).headers.get("location");
      }
      const back=await prepare("third");
      assert.equal(await back(),"/player/fair-play?result=missing&serverId=third");
      for(const id of ["other","server-a","extra","third&next=bad","https://example.invalid"]){
        assert.equal(await (await prepare(id))(),"/player/fair-play?result=missing");
      }
      identity="elsewhere";
      assert.equal(await back(),"/player/fair-play?result=session");
      identity=ownerUser.discord_id;
      f.sqlite.exec("UPDATE linked_servers SET status='deleted' WHERE id='third'");
      assert.equal(await back(),"/player/fair-play?result=missing");
    }finally{globalThis.fetch=original}
    f.sqlite.exec("UPDATE owner_billing_accounts SET plan_status='cancelled'");
    assert.equal((await read())?.length,1);
    assert.equal(playerPlatform("Xbox","dayzps"),"Unconfirmed");
    assert.equal(playerPlatform(null,"DayZ"),"Unconfirmed");
    assert.equal(playerPlatform(null,"DayZ","DayZServer_PS4_x64_2026-12-20_01-00-01.adm"),"PlayStation");
    assert.equal(playerPlatform("PSN"),"PlayStation");
    assert.equal(playerPlatform("Xbox Series X"),"Xbox");
    assert.equal(playerPlatform(null,"DayZ PC"),"PC");
  }finally{f.close()}
}

export async function testFairPlay(){
  await testPlatformOptions();
  await testAutomaticMatch();
  await checkEdgeConsent();
  await testXboxPilot();
  const f=fairFixture(),db=f.env.DB,pk="player-a",p=identityTestUser(pk,"discord-a"),a=identityTestUser("owner-a","owner-discord");
  const original=globalThis.fetch;
  try{
    for(const game of ["dayzxb","dayzstandalone","DayZ","DayZ PC"])assert.ok(trackingBlock({game}));
    assert.equal(trackingBlock({game:"dayzps"}),null);
    assert.ok(trackingBlock({game:"dayzps",platform:"PC"}));
    const record={type:"playstation",id:"fixture",name:"Survivor",verified:true};
    assert.equal(psnIssue([]),"missing");
    assert.equal(psnIssue([{...record,revoked:true}]),"psn_revoked");
    assert.equal(psnIssue([{...record,verified:false}]),"psn_unverified");
    assert.equal(psnIssue([record,record]),"psn_multiple");
    assert.equal(psnIssue([{...record,name:""}]),"psn_invalid");
    assert.equal((await verificationSummary(db,pk,"Survivor")).verification,"missing");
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
    assert.deepEqual(await verificationSummary(db,pk,"Different"),{verification:"confirmed",mismatch:true});
    const fromProfile=await authStart(oauth("start?returnTo=%2Fplayer%2Ffair-play%3Fconnect%3Dpsn&gameServer=server-a"));
    const state=new URL(fromProfile.headers.get("location")!).searchParams.get("state");
    const carry=fromProfile.headers.getSetCookie().map(v=>v.split(";")[0]).join("; ")+"; dzn_session=local";
    const after=await authCallback(oauth("callback?code=test&state="+state,carry));
    assert.equal(after.headers.get("location"),"/player/profile?gameServer=server-a&psnResult=connected#game-account");
    const bad=await authStart(oauth("start?returnTo=%2Fplayer%2Ffair-play%3Fconnect%3Dpsn&gameServer=%2F%2Fevil.invalid"));
    assert.doesNotMatch(bad.headers.getSetCookie().join(" "),/evil\.invalid/);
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
