// Run after the static export with node scripts/qa-directory-flow.mjs.
// All requests stay inside the browser fixture. API authorization has separate runtime tests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = resolve("out");
const browser = await chromium.launch();
const server = { id: "server-qa", public_slug: "frost", server_name: "Frost Coast - https://example.org", status: "live" };
const user = { id: "test-player", username: "Robin", avatar: null };
const privacy = {
  ok: true, settings: { public_profile_enabled: true }, public_profile_status: "published",
  public_profile_handle: "robin-qa", public_profile_href: "/players/robin-qa",
  sections: [{ key: "public_profile_enabled", label: "Public profile", enabled: true }], fairness_boundary: [],
};
const mime = { html:"text/html", js:"text/javascript", css:"text/css", woff2:"font/woff2", webp:"image/webp", png:"image/png", svg:"image/svg+xml", txt:"text/x-component" };
const origin = "https://qa.example";
const directory = "/servers/frost/community";

try {
  for (const [width, height] of [[320,568],[390,844],[768,1024],[1440,900]]) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 800, hasTouch: width < 800 });
    page.setDefaultTimeout(5000);
    const errors = [];
    let role = "visitor", member, copied;
    page.on("pageerror", error => errors.push(error.message));
    await page.exposeFunction("recordCopy", text => { copied = text; });
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: window.recordCopy } }));
    await page.route("**/*", async route => {
      const req = route.request();
      const { pathname, origin: target } = new URL(req.url());
      if (target !== origin) return route.abort();
      const json = data => route.fulfill({ json: { ok:true, ...data } });
      if (req.method() === "HEAD") return route.fulfill({ status:200, body:"" });
      if (pathname === "/api/auth/me") return json({ authenticated:role !== "visitor", user, linkedServers:role === "owner" ? [{ ...server, id:"other", public_slug:"other" },server] : [] });
      if (pathname === "/api/public/servers/frost/community-members") {
        return json({
          server:{ public_slug:"frost", name:server.server_name, href:"/servers/profile?slug=frost" },
          community:{ name:"Other Discord name", icon_url:null },
          members:member?.public_member_enabled && member.member_approved_at ? [{ ...member, display_name:"Robin", profile:{ handle:"robin-qa", href:"/players/robin-qa" } }] : [],
        });
      }
      if (pathname === "/api/servers/server-qa/community-members") {
        if (role !== "owner") return route.fulfill({ status:403, json:{ok:false} });
        const params = new URL(req.url()).searchParams;
        if (params.get("picker") === "1") {
          const query = params.get("q");
          const second = params.get("page") === "1";
          const robin = { handle:"robin-qa", gamertags:"CoastScout", display_name:"Robin", saved:!!member };
          const saved = { handle:"blue-qa", gamertags:"BlueJay", display_name:null, saved:true };
          if (query === "retry") return route.fulfill({status:503, json:{ok:false}});
          return json({players:query ? query === "coast" ? [robin] : [] : second ? [{ handle:"north-qa", display_name:"North", gamertags:null, saved:false }] : [robin, saved], more:!second && !query});
        }
        if (req.method() === "POST") {
          const body = req.postDataJSON();
          if (body.handle !== "robin-qa" || body.publish !== false) errors.push("Wrong handle or public default");
          member = { id:"member-qa", handle:body.handle, username:"Robin", role_label:body.role_label, public_member_enabled:0, member_approved_at:null };
        }
        if (req.method() === "PATCH") member.public_member_enabled = Number(req.postDataJSON().publish);
        return json({ members:member ? [member] : [] });
      }
      if (pathname.endsWith("/community-member-candidates")) return json({ candidates:[], audit:[] });
      if (pathname === "/api/public/players/robin-qa") return json({
        handle:"robin-qa", href:"/players/robin-qa", display_name:"Robin",
        discord_profile:{ visible:false, connected:false, avatar_url:null },
        sections:{ display_name:{visible:true,value:"Robin"}, gameplay_summary:{visible:false}, featured_server:{visible:false},
          ...Object.fromEntries(["xp_progress","challenge_progress","calling_cards","award_dates"].map(key => [key,{visible:false,status:"hidden"}])) },
        privacy:{ public_profile_enabled:true, visible_sections:["display_name"] }, fairness_boundary:[],
      });
      if (pathname === "/api/player/profile/privacy") return json(privacy);
      if (pathname === "/api/player/community-directory") {
        if (req.method() === "PATCH") member.member_approved_at = req.postDataJSON().approve ? "2026-12-25" : null;
        return json({ invitations:member ? [{...member, server_name:server.server_name, public_slug:"frost"}] : [] });
      }
      if (pathname === "/api/player/fair-play") return json({status:{tier:"Explorer",days:1},cases:[],awards:[]});
      if (pathname.startsWith("/api/dzn-pulse/")) return json({unreadCount:0,notifications:[],campaigns:[],items:[],popups:[]});
      if (pathname.startsWith("/api/")) return route.fulfill({status:503,json:{ok:false}});
      const path = pathname === directory ? "/servers/preview/community" : pathname;
      const file = resolve(root, "." + decodeURIComponent(path) + (req.isNavigationRequest() ? ".html" : ""));
      if (!file.startsWith(root + sep)) return route.abort();
      try { return route.fulfill({body:readFileSync(file),contentType:mime[file.split(".").at(-1)] ?? "application/octet-stream"}); }
      catch { return route.fulfill({status:404,body:""}); }
    });
    const go = path => page.goto(origin + path, {waitUntil:"domcontentloaded"});
    const button = name => page.getByRole("button",{name,exact:true});
    const link = name => page.getByRole("link",{name,exact:true});
    const check = async tag => {
      const excess = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(excess <= 1, tag + " overflow at " + width + ": " + excess);
      assert.equal(await page.getByRole("button",{name:/^(?:pause|resume) motion$/i}).count(),0);
      assert.deepEqual(errors, []);
      if (process.env.MEMBERS_SCREEN && [390,1440].includes(width)) await page.screenshot({path:"../directory-"+tag+"-"+width+".png",fullPage:true});
    };
    await go(directory);
    await page.getByRole("heading",{name:"Frost Coast",exact:true}).waitFor();
    assert.equal(await link("Manage members").count(),0);
    const approvals = await link("My handle & approvals").getAttribute("href");
    assert.equal(approvals,"/player/profile#profile-settings");
    await check("visitor");
    role = "owner";
    await go(directory);
    const owner = await link("Manage members").getAttribute("href");
    assert.equal(owner,"/dashboard/community?serverId=server-qa");
    await check("owner");
    await go(owner);
    await button("Enter handle").click();
    await page.getByLabel("Public profile handle").fill("@Robin-QA");
    await button("Choose from list").click();
    assert.equal(await button("Save member").isDisabled(),true);
    const picker = button("Player or gamertag");
    await picker.click();
    const search = page.getByRole("searchbox", {name:"Search players"});
    await page.getByText("CoastScout",{exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:/BlueJay/}).isDisabled(),true);
    await check("players");
    await button("Next").click();
    await page.getByText("North",{exact:true}).waitFor();
    await button("Prev").click();
    await search.fill("no-match");
    await page.getByText(/No matches/).waitFor();
    await search.fill("retry");
    await button("Try again").waitFor();
    await search.press("Escape");
    await picker.click();
    await search.fill("coast");
    await page.getByText("CoastScout",{exact:true}).waitFor();
    if (width < 800) await page.getByRole("button",{name:/CoastScout/}).click();
    else { await search.press("ArrowDown"); await page.keyboard.press("Enter"); }
    await search.waitFor({state:"hidden"});
    assert.equal(member,undefined);
    assert.match(await picker.innerText(), /@robin-qa/);
    await check("chosen");
    await page.getByLabel("Community role").fill("Scout");
    await button("Save member").click();
    await button("Publish").waitFor();
    await check("manage");
    await button("Publish").click();
    await page.getByText("Awaiting player",{exact:true}).waitFor();
    assert.equal(await link("View public directory").getAttribute("href"),directory);
    role = "player";
    await go(directory);
    await page.getByText("No public members yet.").waitFor();
    await go(approvals);
    await button("Copy handle").click();
    await page.getByText(/Handle copied/).waitFor();
    assert.equal(copied,"@robin-qa");
    await check("approvals");
    await button("Approve").click();
    await button("Revoke").waitFor();
    await go(directory);
    await page.getByRole("heading",{name:"Robin",exact:true}).waitFor();
    await check("listed");
    await go(approvals);
    await button("Revoke").click();
    await button("Approve").waitFor();
    await go(directory);
    await page.getByText("No public members yet.").waitFor();
    await go(owner);
    await page.getByText(/You need permission/).waitFor();
    assert.equal(await button("Save member").count(),0);
    await go("/player/fair-play");
    await button("Refresh Fair Play").click();
    await check("fair-play");
    await page.waitForFunction(() => document.querySelector("main").getAnimations({subtree:true}).some(a => a.playState === "running"));
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.waitForFunction(() => !document.querySelector("main").getAnimations({subtree:true}).some(a => a.playState === "running"));
    await page.close();
    console.log(width, "guest, owner, pending, approval, public listing, revoke, access denied, motion OK");
  }
} finally { await browser.close(); }
