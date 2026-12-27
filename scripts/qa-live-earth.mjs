// Run after the static export. All network requests are intercepted locally.
import { require as loadTS } from "tsx/cjs/api";
import { chromium } from "playwright";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const { summarize, directoryPage } = loadTS("../lib/server-map-directory.ts", import.meta.url);
const origin = "http://127.0.0.1:38658";
const browser = await chromium.launch({ headless: true, args: ["--enable-unsafe-swiftshader"] });
const root = resolve("out");
try {
  for (const width of (process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1440,390,320,768,1024,1920,375,412])) {
    const sharedCity = width === 390 || width === 768;
    const flat = width === 375, reduce = [320, 768].includes(width), member = [320, 768, 1024, 412].includes(width);
    const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 990 },
      hasTouch: width < 600, isMobile: width < 600, reducedMotion: reduce ? "reduce" : "no-preference" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    if (flat) await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (t,...args) { return t === "webgl2" ? null : original.call(this,t,...args); };
    });
    let calls = 0;
    const now = Date.now();
    const row = { slug: "arena", name: "NukeTown Deathmatch", platform: "PSN", mode: "Deathmatch", map: "Chernarus",
      pro:true, state:"Online", players:0, capacity:10, statusUntil: now+300000, playersUntil: now+300000, location:"London" };
    const xbox = { ...row, slug:"testing", name:"DZN Network Xbox Testing", pro:false, mode:"Official Survival", platform:"Xbox" };
    let rows = [row, { ...xbox, location:sharedCity ? "London" : "United Kingdom" },
      { ...row, slug:"waiting", name:"Awaiting location", players:null, location:null, pro:false, state:"Unconfirmed" },
      { ...row, slug:"offline", name:"Offline server", players:null, location:"Sydney", pro:false, state:"Offline" }];
    let largest = 0;
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const p = url.pathname;
      if (p === "/api/public/server-map") {
        calls++;
        const summary = url.searchParams.get("view") === "summary";
        const data = summary ? summarize(rows, Date.now()) : directoryPage(rows, url.searchParams, Date.now());
        if (!summary) largest = Math.max(largest, data.servers.length);
        return route.fulfill({ json: { ok:true, ...data } });
      }
      if (p.startsWith("/api/")) return route.fulfill({json:p==="/api/auth/me" ? { authenticated:member, user:member ? {id:"demo",username:"Test player"} : null } :
        {ok:true,enabled:false,items:[],servers:[],notifications:[],access_level:member?"full":"preview",loggedIn:member}});
      let f = resolve(root, "." + (p === "/" ? "/index.html" : p));
      if (existsSync(f) && statSync(f).isDirectory()) f += "/index.html";
      if (!f.startsWith(root) || !existsSync(f)) return route.fulfill({status:404, body:""});
      return route.fulfill({path:f});
    });
    page.setDefaultTimeout(8500);
    await page.goto(origin + "/#map", {waitUntil:"domcontentloaded"});
    const earth = page.locator(".discovery-earth");
    const picker = page.getByLabel("Find a server or location");
    const shots = async name => {
      if (process.env.DZN_MAP_QA_OUTPUT) await page.locator(".earth-network").screenshot({ path: resolve(process.env.DZN_MAP_QA_OUTPUT, width + "-" + name + ".png") });
    };
    await earth.scrollIntoViewIfNeeded();
    await picker.waitFor();
    await page.locator('.earth-counts').waitFor();
    await page.waitForTimeout(700);
    await shots("home");
    assert.equal(await page.locator(".dzn-game-modes-section, .dzn-game-mode-card").count(), 0);
    assert.equal(await page.getByText("Find your battleground", { exact: true }).count(), 0);
    await page.locator('#pricing').getByRole('heading', { name: 'Server owner plans' }).waitFor();
    await page.getByRole("link", { name: "Browse servers", exact: true }).and(page.locator('a[href="/servers"]')).waitFor();
    assert.ok((await earth.boundingBox()).width <= width, "Globe must fit narrow screens");
    assert.ok(await page.locator(".earth-tools").evaluate(el => el.getBoundingClientRect().right <= innerWidth));
    console.log(width,member,await earth.getAttribute("data-mode"),await page.locator(".earth-counts").innerText(),errors);
    assert.equal(await page.locator(".earth-member-map").count(), Number(member));
    assert.equal(await earth.getAttribute("data-mode"),flat?"flat":"globe");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    assert.equal(await picker.locator("optgroup option").count(), sharedCity ? 9 : 10);
    const cluster = page.locator('.earth-pin[data-kind=live]:visible').filter({hasText:"2"});
    await cluster.waitFor();
    assert.equal(await cluster.count(),1);
    if (width < 600) await cluster.tap();
    else await cluster.click();
    const panel = page.locator(".earth-results");
    const waitRows = n => page.waitForFunction(expected => document.querySelectorAll(".earth-results a").length === expected, n);
    await waitRows(2);
    await page.waitForTimeout(550);
    await shots("group");
    assert.match(await panel.innerText(), /0\/10/);
    if (sharedCity) assert.match(await panel.locator("header").innerText(), /London/);
    await panel.getByLabel("Platform").selectOption("Xbox");
    await waitRows(1);
    assert.equal(await panel.locator("a").getAttribute("href"),"/servers/profile?slug=testing");
    assert.match(await panel.innerText(),/Official Survival/);
    assert.equal((await panel.innerText()).includes("London"), sharedCity);
    await picker.selectOption("7");
    await page.locator('.earth-pin[data-kind="offline"]:visible').waitFor();
    await panel.getByText("Offline server").waitFor();
    await page.getByRole("button",{name:"Reset map"}).click();
    assert.equal(await panel.count(),0);
    await page.getByRole("button",{name:"Zoom in"}).click();
    await page.getByRole("button",{name:"Zoom out"}).click();
    await page.getByRole("button",{name:/4 servers/i}).click();
    await waitRows(4);
    assert.match(await panel.innerText(),/Location unconfirmed/);
    assert.ok(calls <= 8);
    rows = [row, xbox, ...Array.from({length:9998},(_,i) => ({...row, slug:"item-"+i, name:"Northstar Survival "+i,
      mode:i%2 ? "PvE" : "PvP", platform:i%2 ? "Xbox" : "PSN", pro:i>=8300 && i<10099,
      state:i<8198 ? "Online" : i<9498 ? "Offline" : "Unconfirmed",players:i<8198 ? 1 : null}))];
    await page.reload({waitUntil:"domcontentloaded"});
    await earth.scrollIntoViewIfNeeded();
    await picker.waitFor();
    await waitRows(20);
    await page.locator(".earth-pin[data-kind=live]:visible b").waitFor();
    assert.equal(await page.locator(".earth-pin[data-kind=live]:visible b").innerText(),"10,000");
    assert.equal(await page.locator(".earth-pin[data-kind=live]:visible small").innerText(),"8,200 online");
    await page.locator(".earth-pin[data-kind=live][data-label=yes]").waitFor();
    await shots("tenk");
    const checkFit = () => page.evaluate(() => Array.from(document.querySelectorAll(".earth-network,.earth-results,.earth-results-list,.earth-pages,.earth-legend"))
      .filter(el => el.scrollWidth > el.clientWidth+1).map(el=>[el.className,el.clientWidth,el.scrollWidth]));
    assert.deepEqual(await checkFit(), []);
    const jump = panel.getByLabel("Jump to page");
    await jump.fill("500");
    await jump.press("Enter");
    await panel.getByText("9,981–10,000 of 10,000").waitFor();
    assert.ok(await panel.getByLabel("Next page").isDisabled());
    await panel.getByLabel("Previous page").click();
    await panel.getByText("9,961–9,980 of 10,000").waitFor();
    await panel.getByLabel("Next page").click();
    await panel.getByText("9,981–10,000 of 10,000").waitFor();
    const legend = page.locator(".earth-legend");
    await legend.getByRole("button",{name:/Offline/}).click();
    await panel.getByText("1–20 of 1,300").waitFor();
    await legend.getByRole("button",{name:/Pro/}).click();
    await panel.getByText("1–20 of 1,198").waitFor();
    await shots("filtered");
    await waitRows(20);
    assert.equal(await panel.locator(".earth-info b").count(),20);
    await legend.getByRole("button",{name:/Unconfirmed/}).click();
    await panel.getByText("1–20 of 500").waitFor();
    await legend.getByRole("button",{name:/Online/}).click();
    await waitRows(1);
    await panel.getByText("NukeTown Deathmatch").waitFor();
    await panel.getByLabel("Platform").selectOption("Xbox");
    await panel.getByText("Clear filters").click();
    await waitRows(20);
    await panel.getByRole("searchbox").fill("northstar");
    await panel.getByRole("searchbox").fill("testing");
    await panel.getByLabel("Game mode").selectOption("Official Survival");
    await waitRows(1);
    await panel.getByText("DZN Network Xbox Testing").waitFor();
    await panel.getByRole("searchbox").fill("");
    await panel.getByLabel("Game mode").selectOption("");
    await waitRows(20);
    await panel.getByRole("searchbox").fill("Northstar Survival 9997");
    await waitRows(1);
    assert.equal(await panel.locator("a").getAttribute("href"),"/servers/profile?slug=item-9997");
    assert.deepEqual(await checkFit(), []);
    assert.equal(largest,20);
    assert.deepEqual(errors,[]);
    console.log("PASS",width,member ? "member" : "guest",flat ? "flat" : "globe","10,000 in London, max rows",largest);
    await context.close();
  }
} finally {
  await browser.close();
}
