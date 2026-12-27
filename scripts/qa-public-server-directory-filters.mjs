import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const output = path.resolve(process.env.DZN_DIRECTORY_QA_BUILD_ROOT ?? "out");
const listing = (slug, name, mode) => ({
  linked_server_id: slug, public_slug: slug, server_name: name, server_type: mode,
  tags_json: "[]", status: "live", status_label: "Live", stats_sync: "Active", adm_status: "Connected",
  platform: "PlayStation", map_name: "Chernarus", total_kills: 2, total_deaths: 1,
  total_joins: 4, unique_players: 3, score_label: "2", current_players: 1, max_players: 10,
  player_count_status: "fresh", is_online: true, is_locked: true, access_level: "preview",
  badges: [], recent_events: [], top_players: [],
});

const nuketown = listing("nuketown-deathmatch", "NukeTown Deathmatch", "deathmatch");
const arena = listing("mixed-case-arena", "Mixed Case Arena", " DeAtHmAtCh ");
const pvp = listing("pvp-listing", "PvP Listing", "pvP");
const pve = listing("pve-listing", "PvE Listing", " pve ");
const mixed = listing("mixed-survival", "Mixed Survival", "PvP/PvE");

const survival = listing("wild", "Living off the land", "survival");

const scenarios = [
  {
    name: "production-shape with stale case-sensitive totals",
    servers: [nuketown],
    spotlightServers: [nuketown],
    stats: { totalServers: 1, pvpServers: 0, pveServers: 0, deathmatchServers: 0, statsSyncActive: 1, statsSyncPending: 0 },
    checks: [
      ["All", [nuketown]],
      ["DEATHMATCH", [nuketown]],
      ["PVP", []],
      ["All", [nuketown]],
    ],
    modeCounts: [["Deathmatch", 1], ["PvP Servers", 0], ["PvE Servers", 0]],
  },
  {
    name: "mixed catalogue without API counts",
    servers: [nuketown, arena, pvp, pve, mixed, survival],
    spotlightServers: [nuketown],
    recommendedServers: [arena, pvp, pve, mixed],
    checks: [
      ["All", [nuketown, arena, pvp, pve, mixed, survival]],
      ["DEATHMATCH", [nuketown, arena]],
      ["PVP", [pvp]],
      ["PVE", [pve]],
      ["PVP / PVE", [mixed]],
      ["Official Survival", [survival]],
      ["All", [nuketown, arena, pvp, pve, mixed, survival]],
    ],
    modeCounts: [["Deathmatch", 2], ["PvP Servers", 1], ["PvE Servers", 1], ["PvP / PvE", 1], ["Official Survival", 1]],
  },
];

const mime = { ".mp4": "video/mp4", ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2" };
const fixture = createServer(async (request, response) => {
  try {
    if (request.method !== "GET" && request.method !== "HEAD") { response.writeHead(405).end(); return; }
    const pathname = decodeURIComponent(new URL(request.url, "http://local.invalid").pathname);
    const relative = pathname === "/" ? "index.html" : pathname.slice(1);
    const resolved = path.resolve(output, relative);
    const asset = (await stat(resolved).catch(() => null))?.isFile() ? resolved : `${resolved}.html`;
    if (!asset.startsWith(`${output}${path.sep}`) || !(await stat(asset).catch(() => null))?.isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": mime[path.extname(asset)] ?? "application/octet-stream" }).end(request.method === "HEAD" ? undefined : await readFile(asset));
  } catch {
    response.writeHead(500).end();
  }
});
await new Promise((resolve, reject) => {
  fixture.once("error", reject);
  fixture.listen(0, "127.0.0.1", resolve);
});
const origin = `http://127.0.0.1:${fixture.address().port}`;
let browser;
try {
  const executablePath = process.env.DZN_DIRECTORY_QA_CHROMIUM;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  for (const [index, scenario] of scenarios.entries()) {
    const page = await browser.newPage({ viewport: { width: index === 0 ? 390 : 1440, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    const deniedWrites = [];
    const { servers, spotlightServers, recommendedServers, stats } = scenario;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) { await route.abort(); return; }
      // Discovery cards emit their existing impression telemetry. Acknowledge it in memory only.
      if (request.method() === "POST" && url.pathname === "/api/public/promotions/track") {
        await route.fulfill({ status: 204 });
        return;
      }
      if (request.method() !== "GET" && request.method() !== "HEAD") {
        deniedWrites.push(`${request.method()} ${url.pathname}`);
        await route.abort();
        return;
      }
      if (!url.pathname.startsWith("/api/")) { await route.continue(); return; }
      const payload = url.pathname === "/api/public/servers"
        ? { ok: true, access_level: "preview", is_locked: true, servers, spotlightServers, recommendedServers, stats }
        : url.pathname === "/api/auth/me"
          ? { authenticated: false, user: null, linkedServers: [] }
          : url.pathname === "/api/public/server-rail"
            ? { ok: true, items: [], stale: false }
            : { ok: true, config: { enabled: false } };
      await route.fulfill({ json: payload });
    });

    await page.goto(`${origin}/servers`);
    const directory = page.getByRole("region", { name: "Standard server directory" });
    const spotlight = directory.locator('article[data-placement="spotlight"]');
    const recommended = directory.locator('article[data-placement="recommended"]');
    const count = (visible) => `${visible} of ${scenario.servers.length}`;
    await page.getByText(count(scenario.servers.length), { exact: true }).waitFor();

    for (const [mode, matching] of scenario.checks) {
      const filterButton = page.getByRole("button", { name: new RegExp(`^${mode}$`, "i") });
      await filterButton.click();
      const expected = new Set(matching.map((server) => server.server_name));
      const actual = new Set(await directory.locator("article h2").allTextContents());
      assert.equal(await page.locator("main article").count(), matching.length, "A community can only appear once across all groups.");
      assert.deepEqual(actual, expected, `${scenario.name}: ${mode} standard directory`);
      assert.equal(await page.getByText(count(expected.size), { exact: true }).count(), 1, `${scenario.name}: ${mode} visible count`);
      assert.equal(await spotlight.getByRole("heading", { name: nuketown.server_name, exact: true }).count(), expected.has(nuketown.server_name) ? 1 : 0, `${scenario.name}: ${mode} spotlight`);
      if (scenario.recommendedServers) {
        const recommendedExpected = new Set(scenario.recommendedServers.map((server) => server.server_name).filter((name) => expected.has(name)));
        assert.deepEqual(new Set(await recommended.locator("h2").allTextContents()), recommendedExpected, `${scenario.name}: ${mode} recommended cards`);
      }
    }

    assert.equal(await page.getByRole("button", { name: "All", exact: true }).getAttribute("aria-pressed"), "true", `${scenario.name}: All selected after returning from a mode filter`);
    assert.equal(await page.getByRole("button", { name: "Deathmatch", exact: true }).getAttribute("aria-pressed"), "false", `${scenario.name}: Deathmatch deselected`);
    for (const [label, expected] of scenario.modeCounts) {
      const total = page.getByRole("button", { name: label.replace(" Servers", ""), exact: true }).locator("span");
      assert.equal(await total.innerText(), String(expected), `${scenario.name}: ${label} total`);
    }
    assert.deepEqual(errors, [], `${scenario.name}: browser errors`);
    assert.deepEqual(deniedWrites, [], `${scenario.name}: attempted writes`);
    console.log(`Public server directory filters passed: ${scenario.name}.`);
    await page.close();
  }
} finally {
  await browser?.close();
  fixture.closeAllConnections();
  await new Promise((resolve) => fixture.close(resolve));
}
