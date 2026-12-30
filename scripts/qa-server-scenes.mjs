// Run node --import tsx scripts/qa-server-scenes.mjs against a local static export.
// Only synthetic owners, grants and publications are served in this browser.
import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";
import { getVaultCatalogItem } from "../lib/vault.ts";
import { sceneImage, sceneNames } from "../lib/server-scenes.ts";

const origin = "https://scenes.test";
const root = path.resolve("out");
const modes = ["deathmatch", "survival", "pvp", "pve", "pvp_pve"];
const servers = modes.map((mode, i) => ({
  public_slug: "test-" + i, id: "qa-" + i, linked_server_id: "qa-" + i, server_category: mode,
  server_name: ["North Peak Deathmatch", "Southern Xbox Survival", "Summit PvP", "Timberline PvE", "The Last Outpost"][i],
  server_type: mode, status: "live", platform: i ? "xbox" : "playstation", map_label: "Chernarus",
  guild_name: "DZN Network", tags_json: "[]", stats_sync: "Active", adm_status: "Connected",
  rank: i + 1, total_kills: 100, ranked_deaths: 112, score: 13000 - i, stats_active: true,
}));
const items = ["citadel-core-foundation", "nebula-chamber"].map(id => ({
  id: "grant:" + id, catalog: getVaultCatalogItem(id), acquiredAt: "2026-12-20", source: "welcome",
}));
const output = process.env.DZN_FRONTLINE_QA_DIR;
const browser = await chromium.launch();
try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 970 }, hasTouch: width < 600, serviceWorkers: "block" });
    const saves = new Map();
    const errors = [];
    context.on("page", page => {
      page.setDefaultTimeout(6500);
      page.on("pageerror", error => errors.push(error.message));
    });
    await context.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      const file = url.pathname;
      const json = data => route.fulfill({ json: { ok: true, ...data } });
      if (file === "/api/auth/me") return json({ authenticated: true, user: { id: "sample", username: "Tester" }, linkedServer: servers[0], linkedServers: servers });
      if (file === "/api/public/servers") return json({ viewer_logged_in: true, servers });
      if (file === "/api/public/server-scenes") return json({ scenes: url.searchParams.getAll("slug").map(slug => {
        const server = servers.find(row => row.public_slug === slug);
        const saved = saves.get(server.id);
        return { slug, mode: server.server_category, choice: saved?.published ? saved.slots.serverBackdrop : undefined,
          featured: saved?.published && saved.slots.hero ? "citadel" : undefined };
      }) });
      if (file === "/api/public/home-stats") return json({ loggedIn: true, is_locked: false, access_level: "full",
        totals: { serversLinked: servers.length }, topServers: servers.slice(0, 2),
        map_nodes: servers.map(s => ({ slug: s.public_slug, name: s.server_name, platform: s.platform, map_label: s.map_label })) });
      const server = servers.find(s => file === "/api/servers/" + s.id + "/vault");
      if (server) {
        if (req.method() === "PUT") {
          const { published, slots, expectedVersion } = req.postDataJSON();
          assert.equal(expectedVersion, saves.get(server.id)?.version ?? 0);
          saves.set(server.id, { published, slots, version: expectedVersion + 1, updatedAt: new Date().toISOString() });
        }
        return json({ scope: "server", items, displayName: server.server_name, publicProfileEnabled: true,
          publicProfilePath: "/servers/profile?slug=" + server.public_slug, purchaseSource: "not_applicable", welcomeAvailable: false,
          showcase: saves.get(server.id) ?? { published: false, version: 0, updatedAt: null,
            slots: { hero: items[0].id, scene: null, supporting: [null, null, null, null] } } });
      }
      if (file.startsWith("/api/")) return json({ items: [] });
      const local = path.resolve(root, "." + (file === "/" ? "/index.html" : req.resourceType() === "document" ? file + ".html" : file));
      if (!local.startsWith(root + path.sep)) return route.abort();
      return route.fulfill({ path: local }).catch(() => route.fulfill({ status: 404 }));
    });
    const page = await context.newPage();
    await page.goto(origin + "/dashboard/vault", { waitUntil: "domcontentloaded" });
    const picker = page.locator("fieldset").filter({ hasText: "Server background" });
    await picker.waitFor();
    for (const i of [1, 2, 3, 4, 0]) {
      const mode = modes[i];
      await page.locator("main select").first().selectOption(servers[i].id);
      await picker.locator("button").filter({ hasText: sceneNames[mode].action }).waitFor();
      assert.equal(await picker.locator("button").count(), 4);
      for (const choice of ["action", "landscape"]) {
        const button = picker.locator("button").filter({ hasText: sceneNames[mode][choice] });
        await button.click();
        assert.equal(await button.getAttribute("aria-pressed"), "true");
        await button.locator("img").evaluate(el => el.decode());
        assert.equal(await button.locator("img").getAttribute("src"), sceneImage(mode, choice));
        assert.equal(await page.locator('[data-surface="vault"]').getAttribute("data-art"), choice);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    }
    assert.equal(saves.size, 0);
    await picker.locator("button").filter({ hasText: "Nebula Chamber" }).click();
    assert.equal(await page.locator('[data-surface="vault"]').getAttribute("data-art"), "nebula");
    await picker.locator("button").filter({ hasText: sceneNames.deathmatch.landscape }).click();
    if (output) {
      await picker.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await picker.screenshot({ path: path.join(output, "picker-" + width + ".png") });
      const stage = page.getByLabel("Collectible inspection", { exact: true });
      await stage.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await stage.screenshot({ path: path.join(output, "stage-" + width + ".png") });
    }
    const feed = await context.newPage();
    await feed.goto(origin + "/#feed", { waitUntil: "domcontentloaded" });
    const first = feed.locator(".frontline-card").first();
    await first.scrollIntoViewIfNeeded();
    await first.locator('[data-mode="deathmatch"][data-art="action"]').waitFor();
    const save = page.getByRole("button", { name: "Save showcase", exact: true });
    const toggle = page.getByRole("checkbox", { name: "Make this showcase public" });
    for (const published of [true, false]) {
      await toggle.setChecked(published);
      await save.click();
      const choice = published ? "landscape" : "action";
      await first.locator('[data-mode="deathmatch"][data-art="' + choice + '"]').waitFor();
      assert.equal(saves.get(servers[0].id).published, published);
      assert.equal(saves.size, 1);
      assert.equal(await first.locator(".dzn-server-citadel").count(), Number(published));
      if (published) {
        const directory = await context.newPage();
        await directory.goto(origin + "/servers", { waitUntil: "domcontentloaded" });
        const card = directory.locator('main [data-surface="card"][data-mode="deathmatch"]').first();
        await card.scrollIntoViewIfNeeded();
        await card.locator("img").evaluate(img => img.decode());
        await directory.locator('main [data-surface="card"][data-art="landscape"]').first().waitFor();
        assert.equal(await card.locator("img").getAttribute("src"), await first.locator(".dzn-server-picture img").getAttribute("src"));
        for (const element of [first, card.locator("..")]) {
          assert.ok(await element.evaluate(container => {
            const badge = container.querySelector(".dzn-server-citadel")?.getBoundingClientRect();
            return badge && [...container.querySelectorAll("h2,h3,dd")].every(node => {
              const rect = node.getBoundingClientRect();
              return rect.right <= badge.left || rect.top >= badge.bottom || rect.bottom <= badge.top;
            });
          }), "Featured item leaves names and stats clear");
        }
        if (output) {
          await first.screenshot({ path: path.join(output, "rank-" + width + ".png") });
          await card.locator("xpath=../..").screenshot({ path: path.join(output, "directory-" + width + ".png") });
        }
        await directory.close();
      }
    }
    assert.deepEqual(errors, []);
    console.log("Five modes, server switching, draft, publication, directory, rank and unpublish passed at", width);
    await context.close();
  }
} finally {
  await browser.close();
}
