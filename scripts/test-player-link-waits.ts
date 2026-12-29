import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hmacSha256 } from "../functions/_lib/crypto";
import { cancelPlayerLinkWait, playerLinkWaits, processPlayerLinkWaits, waitForPlayerActivity } from "../functions/_lib/player-link-waits";
import { verificationSummary } from "../functions/_lib/fair-play";
import { onRequest as identities } from "../functions/api/player/game-identities";
import { onRequest as tick } from "../functions/api/sync/player-link-notifications/run";
import { fairFixture } from "./test-player-fair-play";
import { identityTestUser } from "./test-player-game-identity-transactions";

const user = identityTestUser("player-a","discord-a");
const request = {server_slug:"server-a",player_reference:"Survivor"};
const join = "INSERT INTO player_events VALUES('server-a','game-new','player_connected',CURRENT_TIMESTAMP)";
const profile = "INSERT INTO player_profiles(id,linked_server_id,player_id,player_name) VALUES('new','server-a','game-new','SuRVivor')";
const setup = () => {
  const f = fairFixture();
  f.sqlite.exec(readFileSync("migrations/0073_player_link_notification_delivery.sql","utf8"));
  f.sqlite.exec(readFileSync("migrations/0127_player_link_waits.sql","utf8"));
  f.sqlite.exec(`DELETE FROM player_profiles;
    INSERT INTO dzn_fair_accounts(user_id,provider_key,handle,checked_at) VALUES ('player-a','proof-a','Survivor',CURRENT_TIMESTAMP);`);
  f.env.DZN_CRON_SECRET="synthetic-cron";
  const ctx = (r:Request) => ({request:r,env:f.env,params:{},data:{},waitUntil(){},next:async()=>new Response()});
  const post = (body?:object, origin="https://dzn.test") => identities(ctx(new Request("https://dzn.test/api/player/game-identities",{
    method:body ? "POST" : "GET",headers:{Cookie:"dzn_session=test",Origin:origin,"Content-Type":"application/json"},body:JSON.stringify(body)
  })));
  const run = (secret="synthetic-cron") => tick(ctx(new Request("https://dzn.test/api/sync/player-link-notifications/run",{
    method:"POST",headers:{"x-dzn-cron-secret":secret}
  })));
  return {...f,post,run,wait:()=>waitForPlayerActivity(f.env,user,request),check:()=>processPlayerLinkWaits(f.env),
    waits:()=>playerLinkWaits(f.env.DB,user)};
};

export async function testPlayerLinkWaits() {
  const f=setup();
  try {
    assert.equal((await f.post(request)).status,401);
    f.sqlite.prepare("INSERT INTO sessions VALUES('player-a',?,'2099-01-01')").run(await hmacSha256("test",f.env.SESSION_SECRET!));
    assert.equal((await f.post(request,"https://other.test")).status,403);
    assert.deepEqual(await f.waits(),[]);
    assert.equal((await f.post({...request,user_id:"player-b",discord_id:"discord-b"})).status,202);
    const saved=await f.waits();
    assert.equal(saved.length,1);
    const view=await f.post();
    assert.match(view.headers.get("cache-control")??"",/no-store/);
    assert.deepEqual((await view.json()).waits,saved.map(row=>({...row})));
    assert.doesNotMatch(JSON.stringify(saved),/proof-a|discord-a|player-a/);
    assert.deepEqual(await playerLinkWaits(f.env.DB,identityTestUser("player-b","discord-b")),[]);
    assert.equal(await cancelPlayerLinkWait(f.env.DB,identityTestUser("player-b","discord-b"),saved[0].id),false);
    assert.equal((await f.post(request)).status,202);
    assert.deepEqual(await f.waits(),saved);
    assert.equal(f.state().claim.length+f.state().links.length+f.state().notifications.length,0);
    assert.equal((await f.run("wrong")).status,401);
    f.sqlite.exec(profile+";INSERT INTO player_events VALUES('other','game-new','player_connected',CURRENT_TIMESTAMP),('server-a','game-new','kill',CURRENT_TIMESTAMP),('server-a','game-new','playerlist_entry',datetime('now','-31 days'))");
    assert.equal((await f.check()).linked,0);
    f.sqlite.exec(join+";UPDATE player_link_waits SET next_check_at=CURRENT_TIMESTAMP");
    assert.equal((await f.run()).status,200);
    assert.equal(f.state().links.length,1);
    assert.equal((await verificationSummary(f.env.DB,user.id,null)).verification,"verified");
    assert.equal(f.state().claim[0].status,"approved");
    assert.equal(f.state().audit.length,3);
    assert.deepEqual(await f.waits(),[]);
    assert.equal((await f.check()).linked,0);
    assert.equal(f.state().notifications.length,1);
    const note=f.state().notifications[0];
    assert.equal(note.user_id,user.id);
    assert.equal(note.type,"player_link_approved");
    assert.equal(note.action_url,"/player/profile?gameServer=server-a#game-account");
    assert.match(String(note.body),/Server A/);
    assert.doesNotMatch(JSON.stringify(note),/game-new|proof-a|discord-a/);
    assert.equal(f.sqlite.prepare("SELECT count(*) n FROM player_game_identity_notification_deliveries").get()?.n,0);
  } finally {f.close()}

  const stale=setup();
  try {
    stale.sqlite.exec(profile);
    assert.equal((await stale.wait())?.status,202);
    stale.sqlite.exec(join.replace("player_connected","playerlist_entry"));
    assert.deepEqual((await Promise.all([stale.check(),stale.check()])).map(x=>x.linked).sort(),[0,1]);
    assert.equal(stale.state().notifications.length,1);
    assert.equal(stale.state().links.length,1);
  } finally {stale.close()}

  const current=setup();
  try {
    current.sqlite.exec(profile+";"+join);
    assert.equal(await current.wait(),null,"Immediate linking should use the ordinary handler");
    assert.equal(await waitForPlayerActivity(current.env,user,{...request,player_reference:"Another"}),null);
    assert.equal(await waitForPlayerActivity(current.env,user,{server_slug:"server-a",player_id:"Survivor"}),null);
    assert.equal((await current.waits()).length,0);
  } finally {current.close()}

  for(const mutation of [
    "DELETE FROM player_link_waits", "UPDATE player_link_waits SET expires_at=datetime('now','-1 minute')",
    "UPDATE dzn_fair_accounts SET held=1","UPDATE dzn_fair_accounts SET checked_at=NULL",
    "UPDATE dzn_fair_accounts SET provider_key='other'","UPDATE dzn_fair_accounts SET game_id='another'",
    "UPDATE linked_servers SET listing_visibility='hidden'", "UPDATE linked_servers SET game='dayzxb'",
    "UPDATE player_main_accounts SET main_name='another'", "UPDATE player_profiles SET discord_id='discord-b'",
    "INSERT INTO dzn_fair_cases(id,user_id,kind,detail) VALUES ('case','player-a','switch','Review')",
    "INSERT INTO player_profiles(id,linked_server_id,player_id,player_name) VALUES('dup','server-a','different','Survivor')",
    "INSERT INTO player_game_identity_claims(id,user_id,discord_id,linked_server_id,player_profile_id,player_id,player_name) VALUES('other','player-b','discord-b','server-a','new','game-new','Survivor')",
  ]){
    const race=setup();
    try {
      assert.equal((await race.wait())?.status,202);
      race.sqlite.exec(profile+";"+join);
      race.setBeforeBatch(()=>race.sqlite.exec(mutation));
      assert.equal((await race.check()).linked,0,mutation);
      assert.equal(race.state().links.length+race.state().notifications.length,0,mutation);
    } finally {race.close()}
  }
  const rollback=setup();
  try {
    await rollback.wait();
    rollback.sqlite.exec(profile+";"+join);
    rollback.failAt(6);
    assert.equal((await rollback.check()).failed,1);
    assert.equal(rollback.state().links.length+rollback.state().audit.length+rollback.state().claim.length,0);
    assert.equal((await rollback.waits()).length,1);
    rollback.failAt(-1);
    rollback.sqlite.exec("UPDATE player_link_waits SET next_check_at=CURRENT_TIMESTAMP");
    assert.equal((await rollback.check()).linked,1);
  } finally {rollback.close()}

  const cancelled=setup();
  try {
    await cancelled.wait();
    const [wait]=await cancelled.waits();
    assert.equal(await cancelPlayerLinkWait(cancelled.env.DB,user,wait.id),true);
    cancelled.sqlite.exec(profile+";"+join);
    assert.equal((await cancelled.check()).linked,0);
    assert.equal(cancelled.state().notifications.length,0);
  } finally {cancelled.close()}
  console.log("Private PSN wait, scheduled linking, review boundaries, cancellation and notification rollback passed.");
}
