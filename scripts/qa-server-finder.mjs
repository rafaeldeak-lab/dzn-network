// Exercise the exported /servers build. All APIs (including save and promotion writes) stay in memory.
import assert from "node:assert/strict";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const output = process.env.DZN_FINDER_QA_OUTPUT;
if (output) await mkdir(output, { recursive: true });
const root = path.resolve("out");
const origin = "https://finder.test";
const badges = Array.from({ length: 8 }, (_, i) => ({
  code: "test-" + i, category: "reputation", name: "Community " + i, isPublic: true, rarity: "rare",
  staticIconUrl: "/store/catalogue/badges/" + ["apex-reputation", "community-signal", "season-crown", "warlord"][i % 4] + "-v1.webp",
}));
const base = {
  linked_server_id: "ridge", public_slug: "ridge", server_name: "Ridge Deathmatch", server_type: "deathmatch",
  guild_name: "Coast Network", tags_json: '["KOS","Custom Map","Modded","New Player Friendly"]',
  status: "live", stats_sync: "Active", adm_status: "Connected", server_status_confirmed_at: new Date().toISOString(),
  platform: "PlayStation", map_name: "ChernarusPlus", total_kills: 12800, current_players: 0, max_players: 10,
  is_online: true, is_locked: false, access_level: "full", score_label: "1500", badges: [], rank: 1,
  average_rating: 4.8, review_count: 5, plan_key: "pro", isSpotlightEligible: true, visibilityTier: "premium",
  showcaseBadges: badges, profileFrame: { key: "gold", imageOverlayUrl: "/frames/gold.svg" },
};
const second = {
  ...base, linked_server_id: "bay", public_slug: "bay", server_name: "DZN Network Xbox Testing", server_type: "PVP / PVE",
  guild_name: "DZN Xbox Testing", platform: "Xbox", map_name: "Livonia", tags_json: "[]", current_players: 7, rank: 2,
  average_rating: null, review_count: 0, plan_key: "starter", isSpotlightEligible: false, visibilityTier: "standard",
  showcaseBadges: badges.slice(0, 3), profileFrame: { key: "bronze", imageOverlayUrl: "/frames/bronze.svg" },
  server_status_confirmed_at: null, metadata_last_checked_at: new Date().toISOString(),
};
const browser = await chromium.launch({ headless: true });
try {
  for (const width of [1440, 390, 320, 768, 1024, 1920, 430, 844, 1280, 360]) {
    const guest = width === 430;
    const reduce = width === 320 || width === 1024;
    const page = await browser.newPage({
      viewport: { width, height: width === 844 ? 390 : width === 1280 ? 720 : width <= 430 ? 844 : 980 }, hasTouch: width <= 844,
      reducedMotion: reduce ? "reduce" : "no-preference", serviceWorkers: "block"
    });
    page.setDefaultTimeout(12000);
    const errors = [], changes = [];
    const button = name => page.getByRole("button", { name, exact: true });
    const cards = page.locator("main article");
    const search = page.getByRole("searchbox", { name: "Search servers" });
    const platform = page.getByLabel("Platform", { exact: true });
    const sort = page.getByLabel("Sort servers", { exact: true });
    let stress = false;
    let crowded = false;
    let failProfile = false;
    const check = async name => {
      const clipped = await page.evaluate(() => [...document.querySelectorAll("main article, main input, main button, main select, main summary, main a, main h2")]
        .filter(el => el.offsetWidth && (el.getBoundingClientRect().right > innerWidth + 1 || el.getBoundingClientRect().left < -1 || el.scrollWidth > el.clientWidth + 2))
        .map(el => [el.tagName, el.textContent.slice(0, 40), el.scrollWidth, el.clientWidth]));
      assert.deepEqual(clipped, [], name + " overflow at " + width);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (output) await page.screenshot({ path: path.join(output, name + "-" + width + ".png"), fullPage: true });
    };
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      const key = url.pathname;
      if (key === "/api/public/promotions/track") return route.fulfill({ status: 204 });
      if (key === "/api/player/saved-servers") {
        if (guest) return route.fulfill({ status: 401, json: { ok: false } });
        if (req.method() !== "GET") changes.push([req.method(), req.postDataJSON().linked_server_id]);
        return route.fulfill({ json: { ok: true, saved_server_ids: [] } });
      }
      if (!["GET", "HEAD"].includes(req.method())) {
        errors.push("Unexpected write to " + key);
        return route.abort();
      }
      if (key === "/api/public/servers") {
        const slug = url.searchParams.get("slug");
        if (slug) {
          if (failProfile) return route.fulfill({ status: 404, json: { error: "Profile unavailable" } });
          const server = slug === "ridge" ? base : second;
          return route.fulfill({ json: { ok: true, server: {
            ...server, is_locked: true, access_level: "preview", recent_events: [], top_players: [], total_deaths: 1,
          } } });
        }
        const extra = { ...second, linked_server_id: "extra", public_slug: "extra", server_type: "survival",
          server_name: "Long".repeat(23), current_players: null, tags_json: '["Forest"]', rank: null };
        const directory = crowded ? Array.from({ length: 24 }, (_, index) => {
          const sample = index % 4 === 0 ? base : second;
          return { ...sample, linked_server_id: "listing-" + index, public_slug: "listing-" + index,
            server_name: sample.server_name + " " + index, rank: index + 1,
            advertising: index === 5 ? { is_boosted: true, badge_label: "BOOSTED" } : undefined };
        }) : stress ? [base, second, extra] : [base, second];
        const servers = directory.map(server =>
          guest ? { ...server, is_locked: true, access_level: "preview" } : server);
        return route.fulfill({ json: {
          ok: true, servers, spotlightServers: [servers[0]], featuredServers: [servers[0]],
          recommendedServers: servers, stats: { totalServers: servers.length, statsSyncActive: servers.length, statsSyncPending: 0 }
        } });
      }
      if (key === "/api/public/server-reviews") return route.fulfill({ json: { ok: true, is_locked: true, reviews: [] } });
      if (key === "/api/public/server-archive") return route.fulfill({ json: { servers: [{ slug: "archive", name: "Old world" }] } });
      if (key.startsWith("/api/")) return route.fulfill({ json: { ok: true, authenticated: false } });
      const file = path.resolve(root, key.slice(1));
      if (file.startsWith(root + path.sep)) {
        for (const candidate of [file, file + ".html", path.join(file, "index.html")]) {
          if ((await stat(candidate).catch(() => null))?.isFile()) return route.fulfill({ path: candidate });
        }
      }
      return route.fulfill({ status: 404 });
    });
    await page.goto(origin + "/servers", { waitUntil: "domcontentloaded" });
    await cards.first().waitFor();
    if (!guest) await button("Saved servers only").waitFor();
    assert.equal(await cards.count(), 2);
    assert.match(await cards.first().innerText(), /Pro spotlight/i);
    assert.equal(await cards.first().getAttribute("data-pro"), "true");
    assert.equal(await cards.last().getAttribute("data-pro"), null);
    assert.equal(await cards.first().getByText("KOS", { exact: true }).isVisible(), false);
    assert.match(await cards.last().innerText(), /status unavailable/i);
    assert.equal(await page.locator("main video[controls]").count(), 0);
    assert.equal(await page.getByRole("button", { name: /^(pause|play) background/i }).count(), 0);
    if (reduce) assert.equal(await page.locator("main video").evaluate(el => el.paused), true);
    else await page.waitForFunction(() => document.querySelector("main video")?.currentTime > 0.05);
    await check("browse");
    assert.notEqual(await page.locator(".dzn-comms-launcher-root").evaluate(el => getComputedStyle(el).position), "fixed");
    assert.deepEqual(await platform.locator("option").evaluateAll(options => options.map(o => [o.textContent, o.disabled])), [
      ["All platforms", false], ["PSN", false], ["Xbox", false], ["PC coming soon", true],
    ]);
    await platform.selectOption({ label: "PSN" });
    assert.equal(await cards.locator("h2").innerText(), base.server_name);
    assert.equal(await button("Deathmatch").locator("span").innerText(), "1");
    await platform.selectOption("Xbox");
    assert.equal(await cards.locator("h2").innerText(), second.server_name);
    assert.equal(await button("Deathmatch").locator("span").innerText(), "0");
    await platform.selectOption("");
    await search.fill("PSN");
    assert.equal(await cards.locator("h2").innerText(), base.server_name);
    await search.fill("coast KOS");
    assert.equal(await cards.count(), 1);
    assert.equal(await button("PvP / PvE").locator("span").innerText(), "0");
    assert.equal(await button("All").locator("span").innerText(), "1");
    await platform.selectOption("Xbox");
    await button("Show all servers").click();
    assert.equal(await cards.count(), 2);
    assert.equal(await search.inputValue(), "");
    await search.fill("livo");
    assert.equal(await cards.locator("h2").innerText(), second.server_name);
    await button("Clear search").click();
    if (width === 844) {
      await button("Deathmatch").tap();
      assert.equal(await cards.count(), 1);
      await button("All").tap();
      assert.equal(await cards.count(), 2);
    }
    await sort.selectOption("players");
    assert.equal(await cards.first().locator("h2").innerText(), second.server_name);
    await sort.selectOption("rating");
    assert.equal(await cards.first().locator("h2").innerText(), base.server_name);
    await sort.selectOption("rank");
    assert.equal(await cards.first().locator("h2").innerText(), base.server_name);
    await cards.first().locator("summary").click();
    assert.equal(await cards.first().getByText("KOS", { exact: true }).isVisible(), true);
    await check("details");
    assert.equal(await cards.first().getByRole("link", { name: "View Server" }).getAttribute("href"), "/servers/profile?slug=ridge");
    if (guest) {
      assert.equal(await button("Saved servers only").count(), 0);
      assert.match(await cards.first().getByRole("link", { name: "Login to Save" }).getAttribute("href"), /^\/login\?returnTo=/);
      assert.match(await cards.first().innerText(), /login to view full stats/i);
      assert.equal(changes.length, 0);
    } else {
      await button("Save Server").first().click();
      await button("Saved").waitFor();
      await button("Saved servers only").click();
      assert.equal(await cards.count(), 1);
      await button("Saved").click();
      await page.getByText("No saved servers yet").waitFor();
      await button("Reset filters").click();
      assert.deepEqual(changes, [["POST","ridge"],["DELETE","ridge"]]);
    }
    await page.locator("summary").filter({ hasText: "Historical servers" }).click();
    assert.match(await page.getByRole("link", { name: /Old world/ }).getAttribute("href"), /slug=archive/);
    stress = true;
    await button("Official Survival").click();
    assert.equal(new URL(page.url()).searchParams.get("mode"), "survival");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Long".repeat(23) }).waitFor();
    assert.equal(await button("Official Survival").getAttribute("aria-pressed"), "true");
    assert.equal(await cards.count(), 1);
    assert.ok((await cards.innerText()).includes("—"));
    await check("long");
    await platform.selectOption({ label: "PSN" });
    assert.equal(await cards.count(), 0);
    await platform.selectOption("Xbox");
    assert.equal(await cards.count(), 1);
    assert.equal(await button("Official Survival").getAttribute("aria-pressed"), "true");
    if ([320, 390, 768, 1440, 1920].includes(width)) {
      crowded = true;
      await page.goto(origin + "/servers?qa=large", { waitUntil: "domcontentloaded" });
      await cards.nth(23).waitFor({ state: "attached" });
      assert.equal(await cards.count(), 24);
      assert.equal(await page.locator("main article[data-pro]").count(), 6);
      assert.equal(await page.locator('main article[data-pro][data-placement="spotlight"]').count(), 1);
      assert.equal(await page.locator("main article.dzn-server-card--boosted[data-pro]").count(), 0);
      const rows = await cards.evaluateAll(list => list.map(el => {
        const rect = el.getBoundingClientRect();
        const controls = [...el.querySelectorAll("summary, a, button")].filter(e => e.offsetWidth > 0);
        return { top: rect.top, height: rect.height, minControl: Math.min(...controls.map(e => e.offsetHeight)),
          border: getComputedStyle(el).borderTopWidth };
      }));
      assert.equal(rows.filter(row => Math.abs(row.top - rows[0].top) < 2).length, width >= 1440 ? 3 : width >= 768 ? 2 : 1);
      assert.ok(rows[0].height <= 340, "Keep listings compact even with eight badges.");
      assert.ok(rows.every(row => row.minControl >= 44), "Retain touch targets in compact cards.");
      assert.notEqual(rows[0].border, rows[1].border);
      await check("crowded");
    }
    if (guest || width === 1440) {
      // Change only the query string. No full document reload should be needed to clear old actions.
      const visitProfile = async (slug, heading) => {
        await page.evaluate(value => history.pushState(null, "", "/servers/profile?slug=" + value), slug);
        await page.locator("main h1").filter({ hasText: heading }).waitFor();
        assert.equal(await page.locator("main h1").count(), 1);
      };
      await page.goto(origin + "/servers/profile?slug=bay", { waitUntil: "domcontentloaded" });
      await page.locator("main h1").filter({ hasText: second.server_name }).waitFor();
      await visitProfile("ridge", base.server_name);
      failProfile = true;
      const failedRefresh = page.waitForResponse(response => response.url().endsWith("/api/public/servers?slug=bay") && response.status() === 404);
      await visitProfile("bay", second.server_name);
      await failedRefresh;
      await visitProfile("unknown", /Server unavailable/i);
      assert.equal(await page.getByText(second.server_name, { exact: true }).count(), 0);
      assert.equal(await page.getByText(base.server_name, { exact: true }).count(), 0);
      assert.equal(await button("Save Server").count(), 0);
    }
    assert.deepEqual(errors, []);
    console.log("Server finder passed at", width, guest ? "preview" : "member", reduce ? "reduced motion" : "motion");
    await page.close();
  }
} finally {
  await browser.close();
}
