// Run against a local static export with node scripts/qa-frontline.mjs.
import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";

const output = path.resolve("out");
const rankings = ["North Peak Deathmatch", "Southern Xbox Survival", "Ridge"].map((server_name, i) => ({
  server_name, public_slug: "test-" + i, rank: i + 1, score: [10100, 650, 125][i],
  total_kills: i === 0 ? 92 : 0, ranked_deaths: 100, stats_active: true,
}));
const events = [
  ["player_disconnected", "Runner disconnected"],
  ["player_connected", "Runner connected"],
  ["other", "North Peak activity synced"],
  ["player_disconnected", "Scout disconnected"],
].map(([eventType, title], i) => ({
  source: "player", eventType, title, publicSlug: "test-0", serverName: rankings[0].server_name,
  occurredAt: new Date(Date.now() - 3650000 - 1000 * i).toISOString(),
}));

const browser = await chromium.launch();
try {
  for (const [width, loggedIn, reduce] of [
    [1440, true, false], [768, true, false], [390, true, false], [320, true, true],
    [1440, false, false], [390, false, true],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height: 930 }, reducedMotion: reduce ? "reduce" : "no-preference",
      hasTouch: width <= 390,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let state = "normal";
    await page.clock.install();
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== "frontline.test") return route.abort();
      const file = url.pathname;
      if (file === "/api/auth/me") return route.fulfill({ json: {
        authenticated: loggedIn, user: loggedIn ? { id: "test", username: "Tester" } : null,
      } });
      if (file === "/api/public/server-scenes") return route.fulfill({ json: {
        ok: true, scenes: rankings.map((row, i) => ({ slug: row.public_slug, mode: ["deathmatch", "survival", "pve"][i], choice: "action" })),
      } });
      if (file === "/api/public/home-stats") {
        if (state === "failed") return route.fulfill({ status: 400, json: { ok: false } });
        if (state === "empty") return route.fulfill({ json: { ok: true, totals: {}, source: "fallback_empty" } });
        const servers = rankings.slice(0, state === "extra" ? 3 : 2);
        const built = { ...events[0], source: "build", eventType: "built", title: "Scout built a wall", publicSlug: "test-1", serverName: rankings[1].server_name };
        return route.fulfill({ json: {
          ok: true, access_level: loggedIn ? "full" : "preview", loggedIn, is_locked: !loggedIn,
          totals: { serversLinked: servers.length }, topServers: servers,
          map_nodes: servers.map((row, i) => ({ slug: row.public_slug, name: row.server_name, platform: i ? "Xbox" : "PlayStation", map_label: "Chernarus" })),
          recentActivity: state === "extra" ? [built, ...events] : events, stale: state === "extra",
        } });
      }
      if (file.startsWith("/api/")) return route.fulfill({ json: { ok: true, items: [] } });
      const local = path.resolve(output, "." + (file === "/" ? "/index.html" : file));
      if (!local.startsWith(output + path.sep)) return route.abort();
      return route.fulfill({ path: local }).catch(() => route.fulfill({ status: 404 }));
    });
    await page.goto("https://frontline.test/#feed", { waitUntil: "domcontentloaded" });
    const board = page.locator(".frontline-board");
    const cards = board.locator(".frontline-card");
    const rows = board.locator(".dzn-recent-activity-row");
    await cards.nth(1).waitFor({ timeout: 12000 });
    await board.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForSelector('.dzn-hub-feed[data-playing="true"]');
    await page.waitForTimeout(400);
    for (const [i, mode] of ["deathmatch", "survival"].entries()) {
      const art = cards.nth(i).locator('[data-art="action"][data-mode="' + mode + '"] img');
      await art.waitFor({ timeout: 5500 });
      await art.evaluate(img => img.decode());
      assert.equal(await art.getAttribute("src"), "/media/server-scenes/" + mode + ".webp");
    }
    assert.equal(await board.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    assert.equal(await board.evaluate(el => {
      const button = document.querySelector(".dzn-comms-launcher-root[data-home]");
      if (!button || getComputedStyle(button).display === "none") return true;
      const a = el.getBoundingClientRect(), b = button.getBoundingClientRect();
      return a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right;
    }), true, "Comms must not obscure the score or activity");
    assert.equal(await cards.first().locator(".frontline-name p").textContent().then(t => t.includes("PlayStation") && t.includes("Chernarus")), true);
    const animations = await board.evaluate(el => el.getAnimations({ subtree: true }).map(a => a.animationName));
    for (const name of ["frontline-drift", "frontline-glint"]) assert.equal(animations.includes(name), !reduce);
    if (process.env.DZN_FRONTLINE_QA_DIR) {
      await board.screenshot({ path: path.join(process.env.DZN_FRONTLINE_QA_DIR, width + (loggedIn ? "-player" : "-guest") + ".png") });
    }
    if (!loggedIn) {
      assert.equal(await board.locator("a, .frontline-filter").count(), 0);
      assert.doesNotMatch(await board.innerText(), /10,100|Runner|0\.92/);
      assert.equal(await rows.count(), 0);
    } else {
      assert.equal(await rows.count(), 4);
      assert.match(await cards.first().innerText(), /10,100/);
      assert.match(await cards.first().innerText(), /0\.92/);
      assert.match(await cards.last().innerText(), /Awaiting data/);
      assert.equal(await cards.first().locator("a").getAttribute("href"), "/servers/profile?slug=test-0");
      assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(n => n.dataset.kind)), ["out", "in", "sync", "out"]);
      await cards.last().locator("button").click({ position: { x: 15, y: 25 } });
      await board.getByText("No recent activity for this server.").waitFor();
      await board.locator(".frontline-clear").click();
      await rows.first().evaluate(el => { el.dataset.testPreserved = "true"; });
      const status = board.locator(".frontline-status");
      for (const response of ["failed", "normal", "empty", "normal"]) {
        state = response;
        await page.clock.fastForward(31000);
        await status.getByText(response === "normal" ? "Live" : "Latest", { exact: true }).waitFor({ timeout: 5000 });
        assert.equal(await rows.first().getAttribute("data-test-preserved"), "true");
      }
      state = "extra";
      await page.clock.fastForward(31000);
      await cards.nth(2).waitFor({ timeout: 5000 });
      await board.locator('[data-kind="build"]').waitFor();
      assert.equal(await rows.nth(1).getAttribute("data-test-preserved"), "true");
      assert.equal(await board.locator(".frontline-status").innerText().then(t => t.toLowerCase()), "latest");
      assert.equal(await board.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    }
    assert.deepEqual(errors, []);
    console.log("Frontline passed", { width, loggedIn, reduce });
    await page.close();
  }
} finally {
  await browser.close();
}
