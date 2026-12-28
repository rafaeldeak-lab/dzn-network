// Run after static export. Synthetic sessions, Discord and API responses only.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

const root = resolve("out");
const origin = "https://qa.example";
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const game = "/player/profile#game-account";
const back = "/player/profile?gameServer=coast&psnResult=";
try {
  for (const [width,height] of [[320,568],[390,844],[768,1024],[1440,854]]) {
    const page = await browser.newPage({viewport:{width,height},isMobile:width<800,hasTouch:width<800,reducedMotion:"reduce"});
    page.setDefaultTimeout(6500);
    const errors = [];
    let verification="missing", sent=0, links=0, state="declared";
    page.on("pageerror",e=>errors.push(e.message));
    const server = {server_name:"Coast Survival",public_slug:"coast",platform:"PlayStation",linked_server_id:"map-1"};
    await page.route("**/*",route=>{
      const request=route.request();
      const {origin:site,pathname}=new URL(request.url());
      if(site!==origin) return route.abort();
      const reply=data=>route.fulfill({json:{ok:true,...data}});
      if(pathname==="/api/auth/me") return reply({authenticated:true,user:{id:"test",username:"Robin"},linkedServers:[]});
      if(pathname==="/api/player/main-account") return reply({state,name:"Ranger",verification,next:"/player"});
      if(pathname==="/api/player/profile/privacy") return reply({settings:{public_profile_enabled:true},public_profile_status:"published",
        public_profile_handle:"robin-qa",public_profile_href:"/players/robin-qa",
        sections:[{key:"public_profile_enabled",label:"Public profile",enabled:true}],fairness_boundary:[]});
      if(pathname==="/api/player/community-directory")return reply({invitations:[]});
      if(pathname==="/api/public/players/robin-qa")return reply({handle:"robin-qa",href:"/players/robin-qa",display_name:"Robin",
        discord_profile:{visible:false,connected:false,avatar_url:null},
        sections:{display_name:{visible:true,value:"Robin"},gameplay_summary:{visible:false},featured_server:{visible:false},
          ...Object.fromEntries(["xp_progress","challenge_progress","calling_cards","award_dates"].map(key=>[key,{visible:false,status:"hidden"}]))},
        privacy:{public_profile_enabled:true,visible_sections:["display_name"]},fairness_boundary:[]});
      if(pathname==="/api/player/share-handle"){
        if(request.method()==="POST"){
          if(JSON.stringify(request.postDataJSON())!==JSON.stringify({server:"map-1",preview:"fixture"})) errors.push("Unexpected DM fields");
          sent++;
          return reply({outcome:"sent",message:"Discord accepted your handle."});
        }
        return reply({handle:"robin-qa",servers:[{id:"map-1",name:server.server_name,preview:"fixture",wait:sent?86400:0}]});
      }
      if(pathname==="/api/public/servers")return reply({servers:[server]});
      if(pathname==="/api/player/game-identities"){
        if(request.method()==="POST"){
          if(request.postDataJSON().player_reference!=="Ranger"||request.postDataJSON().server_slug!=="coast") errors.push("Wrong player or server");
          links++;state="linked";verification="verified";
          return reply({message:"PSN matched. Your stats are linked."});
        }
        return reply({source:"player_game_identity_links",servers:[],console_name:verification==="missing"?null:"Ranger",
          active_links:links?[{...server,id:"link",player_id:"***",verified_source:"discord_psn",player_name:"Ranger"}]:[],claims:[],boundary:""});
      }
      if(pathname.startsWith("/api/dzn-pulse/")) return reply({unreadCount:0,notifications:[],items:[],popups:[]});
      if(pathname.startsWith("/api/")) return route.fulfill({status:503,json:{ok:false}});
      const file=resolve(root,"."+(pathname==="/"?"/index.html":pathname+(request.isNavigationRequest()?".html":"")));
      return file.startsWith(root+sep)&&existsSync(file)&&statSync(file).isFile()?route.fulfill({path:file}):route.fulfill({status:404});
    });
    const go=path=>page.goto(origin+path,{waitUntil:"domcontentloaded"});
    const button=name=>page.getByRole("button",{name});
    const region=page.getByRole("region",{name:"Your account status"});
    const check=async tag=>{
      assert.deepEqual(errors,[]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tag+" overflow "+width);
      if(process.env.DZN_LINK_QA_OUTPUT && [390,1440].includes(width)) await page.screenshot({path:resolve(process.env.DZN_LINK_QA_OUTPUT,tag+"-"+width+".png"),animations:"disabled"});
    };
    await go("/");
    await region.getByText(/DayZ name saved/).waitFor();
    await check("homepage");
    await go(game);
    const panel=page.locator("#game-account");
    await button(/Coast Survival/).click();
    const checkPSN=panel.getByRole("link",{name:"Check PlayStation with Discord"});
    const start=new URL(await checkPSN.getAttribute("href"),origin);
    assert.equal(start.searchParams.get("gameServer"),"coast");
    assert.equal(start.searchParams.get("returnTo"),"/player/fair-play?connect=psn");
    assert.equal(await button("Link my stats").count(),0);
    await check("start");
    await go(back+"missing#game-account");
    await panel.getByText(/Discord didn’t return a PlayStation/).waitFor();
    await panel.getByRole("button",{name:/Coast Survival/,pressed:true}).waitFor();
    await check("missing");
    await go(back+"connected#game-account");
    await checkPSN.waitFor();
    assert.equal(await button("Link my stats").count(),0,"Query string must never verify an account");
    verification="confirmed";
    await go(back+"connected#game-account");
    await button("Link my stats").click();
    await panel.getByText(/Stats already linked/).waitFor();
    await region.getByText(/DayZ verified/).waitFor();
    assert.equal(links,1);
    assert.equal(await button("Link my stats").count(),0);
    await check("verified");
    await go("/player");
    await button(/Share handle with/).click();
    await page.getByRole("combobox",{name:"Choose a server"}).selectOption("map-1");
    await page.getByText("@robin-qa",{exact:true}).waitFor();
    await check("picker");
    assert.equal(sent,0);
    await button("Send handle on Discord").click();
    await page.getByText(/Available again in/).waitFor();
    await check("sent");
    await go("/player/profile#profile-settings");
    await button(/Share handle with/).click();
    await page.getByRole("combobox",{name:"Choose a server"}).selectOption("map-1");
    await page.getByText(/Available again in/).waitFor();
    assert.equal(await button("Send handle on Discord").count(),0);
    assert.equal(sent,1);
    await check("privacy");
    await page.close();
    console.log(width,"sign-in, server selection, missing PSN, fabricated result, verified, preview, send, cooldown and privacy OK");
  }
} finally {await browser.close();}
