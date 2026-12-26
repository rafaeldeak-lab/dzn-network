// Run after the static export. All data, sessions and telemetry stay local.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = resolve("out");
const output = resolve("artifacts/directory-ranks");
mkdirSync(output, { recursive: true });
const origin = "https://directory.example";
const browser = await chromium.launch();
try {
  for (const signedIn of [false, true]) {
    for (const width of [320, 390, 768, 1440]) {
      const mobile = width < 800;
      const page = await browser.newPage({
        viewport: { width, height: mobile ? 850 : 1000 }, hasTouch: mobile, isMobile: mobile,
      });
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const servers = [12, null, 3, 1, 4, 2].map((rank, i) => ({
        linked_server_id: "id-" + i, public_slug: "listing-" + i, server_name: "Server " + i,
        rank, is_locked: !signedIn, access_level: signedIn ? "full" : "preview",
        server_type: i % 2 ? "Deathmatch" : "PvE", platform: i % 2 ? "PlayStation" : "Xbox",
        map_name: "Chernarus", is_online: true, current_players: 6, max_players: 10, player_count_status: "fresh",
        status: "live", stats_sync: "Active", adm_status: "Connected", tags_json: "[]",
        average_rating: 4.5, review_count: 2, badges: [], recent_events: [], top_players: [],
      }));
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        const p = url.pathname;
        if (p === "/api/auth/me") return route.fulfill({ json: {
          authenticated: signedIn, user: signedIn ? { id: "tester", username: "Test" } : null, linkedServers: [],
        } });
        if (p === "/api/public/servers") return route.fulfill({ json: {
          ok: true, servers, spotlightServers: [servers[0]], is_locked: !signedIn, access_level: signedIn ? "full" : "preview",
        } });
        if (p.startsWith("/api/")) return route.fulfill({ json: { ok: true, enabled: false, items: [], servers: [] } });
        let file = resolve(root, "." + p);
        if (!file.startsWith(root + sep)) return route.abort();
        if (existsSync(file + ".html")) file += ".html";
        else if (existsSync(file) && statSync(file).isDirectory()) file += "/index.html";
        return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
      });

      await page.goto(origin + "/servers", { waitUntil: "domcontentloaded" });
      const cards = page.getByLabel("Standard server directory").locator("article");
      const ranks = cards.locator("dl > div:nth-child(2) dd");
      await ranks.first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.getByText("Log in with Discord for full stats", { exact: false }).isVisible(), !signedIn);
      assert.equal(await cards.first().getAttribute("data-placement"), "spotlight");
      await page.getByLabel("Sort servers").selectOption("rank");
      assert.deepEqual(await ranks.allTextContents(), ["#1", "#2", "#3", "#4", "#12", "Unranked"]);
      assert.deepEqual(await cards.locator("h2").allTextContents(), [3, 5, 2, 4, 0, 1].map(i => "Server " + i));
      assert.equal(await ranks.locator("img").count(), 3);
      for (const n of [1, 2, 3]) {
        const medal = ranks.nth(n - 1).locator("img");
        assert.equal(await medal.getAttribute("src"), "/leaderboards/medal-" + n + ".webp");
        await medal.scrollIntoViewIfNeeded();
        await medal.evaluate(img => img.decode());
      }
      assert.equal(await ranks.evaluateAll(cells => cells.some(el => el.scrollWidth > el.clientWidth + 1)), false);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await cards.first().screenshot({ path: resolve(output, width + "-" + signedIn + ".png") });
      await page.getByLabel("Platform", { exact: true }).selectOption("Xbox");
      assert.deepEqual(await ranks.allTextContents(), ["#3", "#4", "#12"]);
      await page.getByLabel("Platform", { exact: true }).selectOption("");
      await page.getByRole("button", { name: "Deathmatch", exact: true }).click();
      assert.deepEqual(await ranks.allTextContents(), ["#1", "#2", "Unranked"]);
      await page.getByLabel("Search servers").fill("Server 5");
      assert.deepEqual(await ranks.allTextContents(), ["#2"]);
      assert.deepEqual(errors, []);
      console.log("Ranked directory passed", width, signedIn ? "member" : "guest");
      await page.close();
    }
  }
} finally {
  await browser.close();
}
