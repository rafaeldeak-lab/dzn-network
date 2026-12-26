// Run after the static export with node scripts/qa-directory-flow.mjs.
// All requests stay inside the browser fixture. API authorization has separate runtime tests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = resolve("out");
const browser = await chromium.launch();
const mime = { html:"text/html", js:"text/javascript", css:"text/css", woff2:"font/woff2", webp:"image/webp", png:"image/png", svg:"image/svg+xml", txt:"text/x-component" };
const origin = "https://qa.example";
const ps = { id: "ps", slug: "red", name: "Red Forest", platform: "PlayStation", psn:true };
const xb = { id: "xb", slug: "pine", name: "Pine Coast", platform: "Xbox", psn:false };
const pc = { id: "pc", slug: "ice", name: "Ice Lake", platform: "PC", psn:false };
const unknown = { ...pc, id:"unknown", platform:"Unconfirmed" };
const pilot = {serverId:xb.id,server:xb.name,players:2,samples:8,failures:0};
const status = { tier:"Explorer", days:3 };
const fair = "/player/fair-play";
const profile = "/player/profile";
try {
  for (const [width,height] of [[320,568],[390,844],[768,1024],[1440,900]]) {
    const page = await browser.newPage({ viewport:{width,height}, isMobile:width<800, hasTouch:width<800 });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    let servers = [xb], access = true;
    await page.route("**/*",async route=>{
      const req=route.request();
      const {pathname,origin:target}=new URL(req.url());
      if(target!==origin)return route.abort();
      const json=data=>route.fulfill({json:{ok:true,...data}});
      if(req.method()==="HEAD")return route.fulfill({status:200,body:""});
      if(pathname==="/api/auth/me")return json({authenticated:true,user:{id:"member",username:"Alex"},linkedServers:servers??[]});
      if(pathname==="/api/player/fair-play")return json({servers,status,pilot:access?pilot:null,cases:[],awards:[]});
      if(pathname==="/api/player/game-identities")return json({servers,pilotId:access?xb.id:null,source:"player_game_identity_links",active_links:[],claims:[],boundary:""});
      if(pathname==="/api/player/main-account")return json({state:"exempt"});
      if(pathname==="/api/public/servers")return json({servers:[ps,xb,pc].map(s=>({...s,linked_server_id:s.id,public_slug:s.slug,server_name:s.name}))});
      if(pathname.startsWith("/api/dzn-pulse/"))return json({unreadCount:0,notifications:[],campaigns:[],items:[],popups:[]});
      if(pathname.startsWith("/api/"))return route.fulfill({status:503,json:{ok:false}});
      const file = resolve(root, "." + decodeURIComponent(pathname) + (req.isNavigationRequest() ? ".html" : ""));
      if (!file.startsWith(root + sep)) return route.abort();
      try { return route.fulfill({body:readFileSync(file),contentType:mime[file.split(".").at(-1)] ?? "application/octet-stream"}); }
      catch { return route.fulfill({status:404,body:""}); }
    });
    const go=path=>page.goto(origin+path,{waitUntil:"domcontentloaded"});
    const selector=page.getByRole("combobox",{name:"Choose linked server"});
    const psn=page.getByRole("link",{name:"Check PSN with Discord"});
    const xbox=page.getByRole("link",{name:"Check my Xbox connection"});
    const check=async tag=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=1,tag+" overflow at "+width);
      assert.deepEqual(errors,[]);
      if(process.env.PLATFORM_SCREEN && [390,1440].includes(width))await page.screenshot({path:"../platforms-"+tag+"-"+width+".png",fullPage:true,animations:"disabled"});
    };
    await go(fair+"?result=missing#psn");
    await xbox.waitFor();
    assert.equal(await selector.count(),0);
    assert.doesNotMatch(await page.locator("main").innerText(),/PSN|PlayStation|PC coming/i);
    await check("xbox");
    servers=[ps];access=false;
    await go(fair+"?serverId=xb&result=xbox_missing#xbox");
    await psn.waitFor();
    assert.equal(await selector.count(),0);
    assert.doesNotMatch(await page.locator("main").innerText(),/Xbox|PC coming/i);
    await check("ps");
    servers=[ps,xb,pc];access=true;
    await go(fair+"?serverId=xb");
    await xbox.waitFor();
    assert.equal(await selector.locator("option").count(),3);
    await selector.selectOption("ps");
    await psn.waitFor();
    assert.equal(await xbox.count(),0);
    await selector.selectOption("pc");
    await page.getByText(/PC tracking is coming soon/).waitFor();
    assert.equal(await psn.count()+await xbox.count(),0);
    await check("multi");
    servers=[ps];access=false;
    await page.getByRole("button",{name:"Refresh Fair Play"}).click();
    await psn.waitFor();
    assert.equal(await selector.count(),0);
    servers=[xb];await go(fair+"?result=xbox");
    await page.getByText(/no active test access/).waitFor();
    assert.equal(await xbox.count()+await psn.count(),0);
    servers=[unknown];await go(fair);
    await page.getByText("Platform unconfirmed").waitFor();
    assert.equal(await psn.count(),0);
    servers=null;await go(fair);
    await page.getByText(/check your linked servers/).waitFor();
    assert.equal(await psn.count(),0);
    servers=[];await go(fair);
    await psn.waitFor();
    assert.equal(await selector.count(),0);
    servers=[xb];access=true;
    await go(profile+"#game-account");
    const game=page.locator("#game-account");
    await game.getByText("Open Xbox check",{exact:false}).waitFor();
    assert.doesNotMatch(await game.innerText(),/PlayStation|PSN|Red Forest|Ice Lake/i);
    assert.equal(await game.getByPlaceholder("Search for your server").count(),0);
    await check("stats");
    servers=[ps,xb,pc];
    await go(profile+"?serverId=ps#game-account");
    await game.getByText(/Check your PSN in Fair Play/).waitFor();
    await game.getByRole("button",{name:/Pine Coast/i}).click();
    const open=game.getByRole("link",{name:/Open Xbox check/});
    await open.waitFor();
    assert.equal(await open.getAttribute("href"),fair+"?serverId=xb");
    await game.getByRole("button",{name:/Ice Lake/i}).click();
    await game.getByText("PC coming soon").waitFor();
    assert.equal(await game.getByPlaceholder("Your PSN online ID").count(),0);
    await check("stats-multi");
    await page.close();
    console.log(width,"PSN, Xbox pilot, Xbox paused, PC, mixed Pro, unknown, refresh, player and Game Stats OK");
  }
} finally {await browser.close()}
