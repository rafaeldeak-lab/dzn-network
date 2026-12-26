// Run after the static export. All network requests are intercepted locally.
import { chromium } from "playwright";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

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
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const p = url.pathname;
      if (p === "/api/public/server-map") {
        calls++;
        const now = Date.now();
        const row = { slug: "arena", name: "NukeTown Deathmatch", platform: "PSN", mode: "Deathmatch", map: "Chernarus",
          pro:true, state:"Online", players:2, capacity:10, statusUntil: now+300000, playersUntil: now+300000, location:"London" };
        return route.fulfill({ json: { ok:true, now, servers:[
          row, { ...row, slug:"testing", name:"DZN Network Xbox Testing", pro:false, mode:"Official Survival", platform:"Xbox", players:0, location:sharedCity ? "London" : "United Kingdom" },
          { ...row, slug:"waiting", name:"Awaiting location", location:null, pro:false, state:"Unconfirmed" },
          { ...row, slug:"offline", name:"Offline server", location:"Sydney", pro:false, state:"Offline" },
        ] } });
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
    const picker = earth.locator("select");
    const shots = async name => {
      if (process.env.DZN_MAP_QA_OUTPUT) await page.locator(".earth-network").screenshot({ path: resolve(process.env.DZN_MAP_QA_OUTPUT, width + "-" + name + ".png") });
    };
    await earth.scrollIntoViewIfNeeded();
    await picker.waitFor();
    await page.locator('.earth-counts').waitFor();
    await page.waitForTimeout(700);
    await shots("home");
    assert.ok((await earth.boundingBox()).width <= width, "Globe must fit narrow screens");
    assert.ok(await earth.locator(".earth-tools").evaluate(el => el.getBoundingClientRect().right <= innerWidth));
    console.log(width,member,await earth.getAttribute("data-mode"),await page.locator(".earth-counts").innerText(),errors);
    assert.equal(await page.locator(".earth-member-map").count(), Number(member));
    assert.equal(await earth.getAttribute("data-mode"),flat?"flat":"globe");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    assert.equal(await picker.locator('optgroup[label="Nitrado hosting locations"] option').count(),9);
    await page.locator('.earth-pin[data-pro="yes"]:visible').waitFor();
    if (width === 1440 || width === 390) {
      await page.locator('.earth-results[data-auto="true"]').waitFor({timeout:12000});
      await shots("spotlight");
      assert.match(await page.locator(".earth-results").innerText(), /Online/);
    }
    const cluster = page.locator('.earth-pin:visible').filter({hasText:"2"});
    assert.equal(await cluster.count(),1);
    const box = await cluster.boundingBox();
    if (width < 600) await page.touchscreen.tap(box.x+22,box.y+22);
    else await page.mouse.click(box.x+22,box.y+22);
    await page.locator(".earth-results").waitFor();
    await page.waitForTimeout(550);
    await shots("group");
    assert.equal(await page.locator(".earth-results a").count(),2);
    assert.ok((await page.locator(".earth-results").innerText()).includes("0/10"));
    if (sharedCity) assert.match(await page.locator(".earth-results header").innerText(), /London/);
    await picker.selectOption("s:testing");
    assert.equal(await page.locator(".earth-results a").getAttribute("href"),"/servers/profile?slug=testing");
    assert.match(await page.locator(".earth-results").innerText(),/Official Survival/);
    assert.equal((await page.locator(".earth-results").innerText()).includes("London"), sharedCity);
    await picker.selectOption("s:offline");
    await page.waitForTimeout(900);
    assert.equal(await page.locator('.earth-pin[data-kind="offline"]:visible').count(),1);
    await picker.selectOption("s:waiting");
    assert.match(await page.locator(".earth-results").innerText(),/Location unconfirmed/);
    await page.getByRole("button",{name:"Reset map"}).click();
    assert.equal(await page.locator(".earth-results").count(),0);
    await page.getByRole("button",{name:"Zoom in"}).click();
    await page.getByRole("button",{name:"Zoom out"}).click();
    await page.getByRole("button",{name:/4 servers/i}).click();
    assert.equal(await page.locator(".earth-results a").count(),4);
    assert.deepEqual(errors,[]);
    assert.ok(calls <= 3);
    await context.close();
  }
} finally {
  await browser.close();
}
