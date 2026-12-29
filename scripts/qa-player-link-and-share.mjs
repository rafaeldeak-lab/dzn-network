// Run after static export. Synthetic sessions, Discord and API responses only.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

const root = resolve("out");
const origin = "https://qa.example";
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const game = "/player/profile#game-account";
const back = "/player/profile?gameServer=coast&psnResult=";
try {
  for (const [width,height] of [[320,568],[390,844],[667,375],[844,390],[768,1024],[1440,854]]) {
    const page = await browser.newPage({viewport:{width,height},isMobile:width<900,hasTouch:width<900,reducedMotion:"reduce"});
    page.setDefaultTimeout(6500);
    const errors = [];
    let verification="missing", sent=0, links=0, state="declared", guideRequests=0;
    let waiting=false, requests=0, notice=false;
    const wait={id:"11111111-1111-1111-1111-111111111111",public_slug:"coast",server_name:"Coast Survival",expires_at:"2027-01-20 18:00:00"};
    page.on("pageerror",e=>errors.push(e.message));
    const server = {server_name:"Coast Survival",public_slug:"coast",platform:"PlayStation",linked_server_id:"map-1"};
    await page.route("**/*",route=>{
      const request=route.request();
      const {origin:site,pathname}=new URL(request.url());
      if(site!==origin) return route.abort();
      if(pathname.startsWith("/guides/")) guideRequests++;
      const reply=data=>route.fulfill({json:{ok:true,...data}});
      if(pathname==="/api/auth/me") return reply({authenticated:true,user:{id:"test",username:"Robin"},linkedServers:[]});
      if(pathname==="/api/player/main-account") return reply({state,name:"Ranger",verification,waiting,next:"/player"});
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
          if(request.postDataJSON().action==="cancel_wait"){
            assert.equal(request.postDataJSON().wait_id,wait.id);
            waiting=false;
            return reply({message:"Automatic linking cancelled."});
          }
          if(request.postDataJSON().player_reference!=="Ranger"||request.postDataJSON().server_slug!=="coast") errors.push("Wrong player or server");
          requests++;
          waiting=true;
          return route.fulfill({status:202,json:{ok:true,waiting:true,message:"Waiting for server activity."}});
        }
        return reply({source:"player_game_identity_links",servers:[],waits:waiting?[wait]:[],console_name:verification==="missing"?null:"Ranger",
          active_links:links?[{...server,id:"link",player_id:"***",verified_source:"discord_psn",player_name:"Ranger"}]:[],claims:[],boundary:""});
      }
      if(pathname==="/api/dzn-pulse/config")return reply({dznPulseEnabled:true});
      if(pathname==="/api/dzn-pulse/notifications/auto-notice/read"){notice=false;return reply({})}
      if(pathname.startsWith("/api/dzn-pulse/")) return reply({unreadCount:notice?1:0,notifications:[],items:notice?[{
        id:"auto-notice",type:"player_link_approved",title:"Your DayZ stats are linked",body:"Your stats matched on Coast Survival.",
        action_url:"/player/profile?gameServer=coast#game-account"
      }]:[],popups:[]});
      if(pathname.startsWith("/api/")) return route.fulfill({status:503,json:{ok:false}});
      const file=resolve(root,"."+(pathname==="/"?"/index.html":pathname+(request.isNavigationRequest()?".html":"")));
      // A 200 response to a Range request makes the video unseekable in Chrome.
      if(file.startsWith(root+sep) && pathname.startsWith("/guides/") && pathname.endsWith(".mp4")) {
        const bytes=readFileSync(file);
        const range=/^bytes=(\d+)-(\d*)$/.exec(request.headers().range??"");
        const start=Number(range?.[1]??0);
        const end=Math.min(Number(range?.[2]||bytes.length-1),bytes.length-1);
        const headers={"accept-ranges":"bytes","content-length":String(end-start+1)};
        if(range) headers["content-range"]="bytes "+start+"-"+end+"/"+bytes.length;
        return route.fulfill({status:range?206:200,headers,contentType:"video/mp4",body:bytes.subarray(start,end+1)});
      }
      return file.startsWith(root+sep)&&existsSync(file)&&statSync(file).isFile()?route.fulfill({path:file}):route.fulfill({status:404});
    });
    const go=path=>page.goto(origin+path,{waitUntil:"domcontentloaded"});
    const button=name=>page.getByRole("button",{name});
    const region=page.getByRole("region",{name:"Your account status"});
    const check=async tag=>{
      assert.deepEqual(errors,[]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tag+" overflow "+width);
      if(process.env.DZN_LINK_QA_OUTPUT && [390,667,844,1440].includes(width)) await page.screenshot({path:resolve(process.env.DZN_LINK_QA_OUTPUT,tag+"-"+width+".png"),animations:"disabled"});
    };
    await go("/");
    await region.getByText(/DayZ name saved/).waitFor();
    await check("homepage");
    await go(game);
    const panel=page.locator("#game-account");
    const guide=button(/How to link your stats/);
    await guide.waitFor();
    assert.equal(guideRequests,0,"No tutorial media before opening the guide");
    await guide.click();
    const picker=panel.getByRole("group",{name:"Choose a guide"});
    const player=panel.locator("video[controls]");
    await player.waitFor();
    assert.equal(await player.getAttribute("src"),"/guides/link-psn.mp4");
    assert.ok(await player.evaluate(v=>v.paused && !v.autoplay));
    assert.equal(await panel.locator('input[type="password"],input[type="email"]').count(),0);
    await check("guide");
    for(const [label,file,start] of [["Xbox","xbox",24],["PC · Steam","steam",24],["PlayStation","psn",63]]){
      await picker.getByRole("button",{name:label}).click();
      assert.equal(await player.getAttribute("src"),"/guides/link-"+file+".mp4");
      if(file!=="psn") await panel.getByText(/Discord setup only/).waitFor();
      await panel.getByRole("button",{name:start===63?/Link your stats/:/Connect your account/}).click();
      await page.waitForFunction(({time,duration})=>{
        const v=document.querySelector("#game-account video[controls]");
        return v && !v.paused && v.currentTime>time+0.05 && v.currentTime<time+4 && Math.abs(v.duration-duration)<0.25;
      },{time:start,duration:file==="psn"?76:46},{timeout:8000});
      assert.ok(await player.evaluate(v=>{
        const rect=v.getBoundingClientRect(), x=rect.left+rect.width/2;
        return [rect.top+4,rect.bottom-4].every(y=>document.elementFromPoint(x,y)===v);
      }),"Navigation covers the tutorial at "+width+"x"+height);
      await check("guide-"+file);
    }
    await button(/Close guide and return to Game Stats/).click();
    assert.equal(await player.count(),0);
    assert.ok(await guide.evaluate(el=>el===document.activeElement));
    assert.equal(links+sent,0,"Watching never calls the claim or DM endpoint");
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
    await button(/How to link PlayStation stats/).click();
    await panel.getByText(/Start at step 4 to match/).waitFor();
    await button(/How to link PlayStation stats/).click();
    await button("Link my stats").click();
    const cancel=button("Cancel automatic link");
    await cancel.waitFor();
    await panel.getByText(/No kills needed/).waitFor();
    await region.getByText(/Waiting for server activity/).waitFor();
    const heading=panel.getByRole("heading",{name:"Waiting for server activity"});
    assert.ok(await heading.evaluate(h=>{
      const r=h.getBoundingClientRect();
      return h.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    }),"Waiting instructions covered by navigation at "+width);
    assert.equal(await button("Link my stats").count(),0);
    await check("waiting");
    await go(game);
    await cancel.waitFor();
    assert.equal(requests,1);
    await cancel.click();
    await panel.getByText("Automatic linking cancelled.").waitFor();
    await button("Link my stats").click();
    await cancel.waitFor();
    assert.equal(requests,2);
    waiting=false;links=1;state="linked";verification="verified";
    await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
    await panel.getByText(/Stats already linked/).waitFor();
    await region.getByText(/DayZ verified/).waitFor();
    assert.equal(requests,2,"Finishing a saved wait must never resubmit a claim");
    assert.equal(links,1);
    assert.equal(await button(/How to link PlayStation stats/).count(),0);
    assert.equal(await button("Link my stats").count(),0);
    await check("verified");
    notice=true;
    await go("/player/profile#profile-settings");
    await button(/View game account/).waitFor();
    await check("link-notice");
    await button(/View game account/).click();
    await page.waitForURL(origin+"/player/profile?gameServer=coast#game-account");
    await panel.getByText(/Stats already linked/).waitFor();
    assert.equal(notice,false,"Opening the confirmation must mark it read");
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
    console.log(width,"sign-in, server selection, missing PSN, fabricated result, wait, cancel, automatic match, preview, send, cooldown and privacy OK");
  }
} finally {await browser.close();}
