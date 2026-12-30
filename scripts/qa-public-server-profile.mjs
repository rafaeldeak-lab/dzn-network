import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const port = Number(process.env.DZN_SERVER_PROFILE_QA_PORT ?? 3110);
const origin = `http://127.0.0.1:${port}`;
const root = path.resolve("out");
const output = path.resolve(process.env.DZN_SERVER_PROFILE_OUTPUT ?? "artifacts/public-server-profile");
const players = Array.from({ length: 6 }, (_, index) => ({
  rank: index + 1,
  player_name: ["xAKA-MINI_KickAs", "Tara.W", "Nightwatch", "NorthernNomad", "ZeroHour", "LastSurvivor".repeat(5)][index],
  player_id: null,
  server_name: "NukeTown DEATHMATCH",
  server_slug: "nuketown-deathmatch",
  kills: 65 - index * 7,
  deaths: 22 + index * 3,
  kd: 2.95 - index * 0.31,
  kd_label: (2.95 - index * 0.31).toFixed(2),
  longest_kill: 476 - index * 31,
  last_seen: new Date().toISOString(),
  public_profile_href: index < 2 || index === 5 ? `/players/player-${index + 1}` : null,
  public_profile_avatar_url: index < 2 ? `/api/public/players/player-${index + 1}/avatar` : null,
}));
const badge = {
  code: "death_dealer",
  name: "Death Dealer",
  category: "combat",
  description: "Awarded for confirmed combat performance.",
  points: 100,
  permanent: true,
  earnedAt: new Date().toISOString(),
  locked: false,
  staticIconUrl: "/rewards/icons/combat-death-dealer-3d.webp",
  animatedIconUrl: "/rewards/icons/combat-death-dealer-3d.webp",
  imageAlt: "Death Dealer badge",
  rarity: "rare",
  theme: "combat",
  glowColour: "#ef4444",
  animationType: "pulse",
  sortOrder: 70,
  isShowcaseBadge: true,
  isPublic: true,
  displaySize: "md",
  unlockType: "earned",
};
const serverData = {
  linked_server_id: "qa-server",
  public_slug: "nuketown-deathmatch",
  server_name: "NukeTown DEATHMATCH",
  server_type: "Deathmatch",
  tags_json: JSON.stringify(["PvP", "Fast Respawn", "Controller Friendly"]),
  status: "live",
  nitrado_service_name: "NukeTown public server",
  guild_name: "DZN Network",
  guild_icon_url: "/media/dzn-logo.png",
  adm_status: "Connected",
  stats_sync: "Active",
  player_slots: 7,
  max_players: 20,
  current_players: 7,
  platform: "Xbox",
  map_name: "ChernarusPlus",
  mission: "dayzOffline.chernarusplus",
  server_status: "started",
  is_online: true,
  last_sync_at: new Date().toISOString(),
  metadata_last_checked_at: new Date().toISOString(),
  player_count_last_checked_at: new Date().toISOString(),
  player_count_source: "nitrado",
  player_count_status: "fresh",
  public_short_description: "Fast, competitive DayZ deathmatch with verified public statistics.",
  public_description: "A focused community server with imported ADM statistics, public rankings and fair-play controls. ".repeat(8),
  public_discord_invite: "https://discord.gg/example",
  public_website_url: null,
  public_rules: "Respect other players. No exploits.",
  public_language: "English",
  public_region_label: "Europe",
  public_listing_updated_at: new Date().toISOString(),
  created_at: new Date().toISOString(),
  total_kills: 12691,
  total_deaths: 11042,
  total_joins: 6831,
  total_disconnects: 6620,
  unique_players: 842,
  longest_kill: 476,
  kd: 1.15,
  kd_label: "1.15",
  rank: 2,
  score: 8220,
  score_label: "8,220",
  score_breakdown: null,
  stats_sync_active: true,
  average_rating: 4.8,
  review_count: 28,
  rating_breakdown: { 1: 0, 2: 1, 3: 2, 4: 5, 5: 20 },
  advertising: { is_featured: true, featured_until: null, is_boosted: false, last_bumped_at: null, badge_label: "FEATURED" },
  plan_key: "pro",
  premium_status: "premium",
  cardStyle: "pro",
  advert_banner_url: "/media/server-profile/watch.webp",
  accentColour: "#22d3ee",
  badges: [badge],
  showcaseBadges: [badge],
  lockedBadges: Array.from({ length: 36 }, (_, index) => ({ name: "Milestone " + index, code: "award-" + index, progressPercent: 56, requirementLabel: "Reach the next milestone" })),
  recent_events: players.map(player => ({ source: "player", label: "Connected", event_type: "player_connected", player_name: player.player_name, occurred_at: new Date().toISOString() })),
  top_players: players,
  pvp_leaderboard: players,
  is_locked: false,
};
const advanced = { access: { effectivePlan: "pro", publicExplorationSummary: true, publicBuildShowcase: true, publicTravelShowcase: true }, summary: { buildScore: 0, raidScore: 0, totalDistanceM: 140200, explorationPercent: 0.02, lastUpdatedAt: new Date().toISOString() }, exploration: { supported: true, mapDisplayName: "ChernarusPlus", gridSize: 128, exploredCellsCount: 4, totalExplorableCells: 16384, explorationPercent: 0.02, overlayCells: [{ cellX: 73, cellY: 85, visits: 4 }], estimated: true }, boards: [] };
advanced.boards.push({
  metricKey: "kills", category: "pvp", title: "Top 15 kills", packageRequired: "pro", locked: false,
  rows: Array.from({ length: 15 }, (_, i) => ({ rank: i + 1, playerName: "Player-" + (i + 1), displayValue: String(32 - i) })),
});
const logo = await readFile(path.resolve("public/media/dzn-logo.png"));

let savedTheme = false;
const httpServer = createServer(async (request, response) => {
  const url = new URL(request.url, origin);
  if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405).end(); return; }
  const json = data => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
  if (url.pathname === "/api/public/server-scenes") return json({ ok: true, scenes: [{ slug: "nuketown-deathmatch", mode: "deathmatch", ...(savedTheme ? { theme: "/themes/winter.svg" } : { choice: "action" }) }] });
  if (url.pathname === "/api/public/servers") return json({ ok: true, viewer_logged_in: true, server: serverData, servers: [serverData] });
  if (url.pathname === "/api/public/server-reviews") return json({
    ok: true, is_locked: false, viewer: { authenticated: true, can_review: true },
    average_rating: 4.8, review_count: 28, rating_breakdown: serverData.rating_breakdown,
    reviews: [{ id: "demo", rating: 5, reviewer_name: "A-player-with-a-long-name", title: "Good games", body: "A welcoming server.", created_at: new Date().toISOString() }],
  });
  if (url.pathname === "/api/public/players/player-1/avatar" || url.pathname === "/media/dzn-logo.png") { response.writeHead(200, { "content-type": "image/png" }).end(logo); return; }
  if (url.pathname === "/api/public/players/player-2/avatar") { response.writeHead(503).end(); return; }
  if (url.pathname === "/api/public/servers/qa-server/leaderboards") { response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(advanced)); return; }
  if (url.pathname === "/api/public/servers/qa-server/wars") { response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ activeEvents: [], trophies: [], currentChampionTitles: [] })); return; }
  if (url.pathname.startsWith("/api/")) return json({ ok: true, saved_server_ids: [], authenticated: false, enabled: false });
  const file = path.resolve(root, url.pathname === "/servers/profile" ? "servers/profile.html" : decodeURIComponent(url.pathname).slice(1));
  if (!file.startsWith(root + path.sep) || !(await stat(file).catch(() => null))?.isFile()) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "content-type": file.endsWith(".html") ? "text/html" : file.endsWith(".js") ? "text/javascript" : file.endsWith(".mp4") ? "video/mp4" : file.endsWith(".css") ? "text/css" : file.endsWith(".woff2") ? "font/woff2" : file.endsWith(".webp") ? "image/webp" : file.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream" }).end(await readFile(file));
});

await new Promise((resolve, reject) => { httpServer.once("error", reject); httpServer.listen(port, "127.0.0.1", resolve); });
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const width of [1440, 390, 320, 360, 430, 768, 844, 900, 1024, 1280, 1920]) {
    const reduce = width === 320 || width === 900;
    savedTheme = width === 900 || width === 1280;
    const context = await browser.newContext({
      viewport: { width, height: width === 844 ? 390 : width < 540 ? 844 : 950 },
      hasTouch: width < 900, reducedMotion: reduce ? "reduce" : "no-preference", serviceWorkers: "block",
    });
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(8000);
    const tab = name => page.getByRole("tab", { name, exact: true });
    const button = name => page.getByRole("button", { name, exact: true });
    const check = async section => {
      const overflows = await page.locator("main").evaluate(root => [...root.querySelectorAll("h1,h2,li,a,button,summary,input,textarea,[role=tabpanel]")]
        .filter(el => el.offsetWidth && (el.scrollWidth > el.clientWidth + 3 || el.getBoundingClientRect().left < -1 || el.getBoundingClientRect().right > innerWidth + 1))
        .map(el => [el.tagName, el.textContent.slice(0,40), el.clientWidth, el.scrollWidth]));
      assert.deepEqual(overflows, [], section + " overflow at " + width);
      assert.equal(await page.getByRole("tabpanel").count(), 1);
      await page.screenshot({ path: path.join(output, `${section}-${width}.png`), fullPage: true, animations: "disabled" });
    };
    await page.goto(origin + "/servers/profile?slug=nuketown-deathmatch", { waitUntil: "domcontentloaded" });
    await tab("Overview").waitFor();
    assert.equal(await page.locator("main video[controls]").count(), 0);
    const backdrop = page.locator(`main [data-surface="profile"][data-playing][data-mode="deathmatch"][data-art="${savedTheme ? "theme" : "action"}"] img`);
    await backdrop.waitFor({ timeout: 8000 });
    await backdrop.evaluate(el => el.decode());
    assert.equal(await backdrop.getAttribute("src"), savedTheme ? "/themes/winter.svg" : "/media/server-scenes/deathmatch.webp");
    assert.ok(await backdrop.evaluate(el => el.naturalWidth) > (savedTheme ? 0 : 900));
    assert.equal(await backdrop.evaluate(el => el.getAnimations().some(a => a.playState === "running")), !reduce);
    await check("overview");
    await button("Read more").click();
    await button("Show less").click();
    await page.getByText("Server rules", { exact: true }).click();
    await page.getByText(serverData.public_rules).waitFor();
    await button("More activity").click();
    await page.getByText("Network status", { exact: true }).click();
    await check("expanded");
    await tab("Overview").press("ArrowRight");
    await page.locator(".dzn-exploration-mini-grid").waitFor();
    assert.equal(await tab("Rankings").getAttribute("aria-selected"), "true");
    assert.equal(new URL(page.url()).searchParams.get("view"), "rankings");
    await button("Show top 15").click();
    assert.equal(await page.locator(".dzn-advanced-board__rows li").count(), 15);
    await check("rankings");
    await page.waitForFunction(() => [...document.querySelectorAll('[data-player-avatar="Tara.W"]')]
      .some((avatar) => avatar.getBoundingClientRect().width > 0 && !avatar.querySelector("img")));
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth,
      height: document.documentElement.scrollHeight,
      mapWidth: document.querySelector(".dzn-exploration-mini-grid")?.getBoundingClientRect().width ?? 0,
      mapHeight: document.querySelector(".dzn-exploration-mini-grid")?.getBoundingClientRect().height ?? 0,
      visibleAvatarImages: [...document.querySelectorAll('img[alt$="Discord profile"]')].filter((image) => image.getBoundingClientRect().width > 0).length,
      brokenVisibleAvatarImages: [...document.querySelectorAll('img[alt$="Discord profile"]')].filter((image) => image.getBoundingClientRect().width > 0 && (!image.complete || image.naturalWidth === 0)).length,
      visibleFailedAvatarFallbacks: [...document.querySelectorAll('[data-player-avatar="Tara.W"]')].filter((avatar) => avatar.getBoundingClientRect().width > 0 && avatar.textContent.trim().length > 0 && !avatar.querySelector("img")).length,
      visibleBadgeImages: [...document.querySelectorAll('.dzn-badge-icon__image')].filter((image) => image.getBoundingClientRect().width > 0 && image.complete && image.naturalWidth > 0).length,
      visibleBadgeFallbacks: [...document.querySelectorAll('.dzn-badge-icon__fallback')].filter((fallback) => fallback.getBoundingClientRect().width > 0).length,
      badgeImageOpacity: Number.parseFloat(getComputedStyle(document.querySelector('.dzn-badge-icon__image')).opacity),
      markerTop: Number.parseFloat(document.querySelector(".dzn-exploration-mini-grid > span")?.style.top ?? "NaN"),
    }));
    assert.equal(metrics.overflow, false, `Profile must not overflow at ${width}px`);
    assert.ok(Math.abs(metrics.mapHeight - metrics.mapWidth) <= 2, `Map should preserve its square geometry at ${width}px`);
    assert.ok(metrics.mapWidth <= 416, `Map should remain compact at ${width}px`);
    assert.ok(metrics.visibleAvatarImages >= 1, "A working consented Discord profile avatar should remain visible");
    assert.equal(metrics.brokenVisibleAvatarImages, 0, "Failed avatar requests should not leave visible broken images");
    assert.ok(metrics.visibleFailedAvatarFallbacks >= 1, "A failed avatar request should visibly fall back to player initials");
    assert.ok(metrics.visibleBadgeImages >= 1, "Configured badge artwork should render successfully");
    assert.equal(metrics.visibleBadgeFallbacks, 0, "Fallback glyphs should not cover successfully loaded badge artwork");
    assert.ok(metrics.badgeImageOpacity >= 0.9, "Badge artwork should remain visually identifiable after glow reduction");
    assert.ok(Math.abs(metrics.markerTop - ((128 - 85 - 0.5) / 128 * 100)) < 0.01, "Map markers should invert world Y for the north-up map artwork");
    await tab("Reviews").click();
    await button("Leave a Review").click();
    await page.getByRole("radio", { name: "4 stars" }).click();
    await page.getByRole("radio", { name: "4 stars" }).press("ArrowRight");
    assert.equal(await page.getByRole("radio", { name: "5 stars" }).getAttribute("aria-checked"), "true");
    const input = page.getByPlaceholder("Amazing server!");
    await input.fill("My draft");
    await check("reviews");
    await tab("Trophies").click();
    await page.getByText("All other rewards", { exact: false }).click();
    await page.getByText("Milestone 35", { exact: true }).waitFor();
    await check("trophies");
    await page.getByText("All other rewards", { exact: false }).click();
    const disclosure = page.locator(".dzn-profile-mobile-disclosure").first();
    if (width <= 640) {
      assert.equal(await disclosure.locator(".dzn-profile-mobile-disclosure__content").isVisible(), false, "Secondary mobile sections should start collapsed");
      const disclosureButton = disclosure.locator(".dzn-profile-mobile-disclosure__button");
      assert.equal((await disclosureButton.innerText()).trim().toLowerCase(), "server wars history");
      assert.equal(await disclosureButton.getAttribute("aria-expanded"), "false");
      await disclosureButton.press("Enter");
      assert.equal(await disclosureButton.getAttribute("aria-expanded"), "true");
      assert.equal(await disclosure.locator(".dzn-profile-mobile-disclosure__content").isVisible(), true, "Secondary mobile sections should expand on demand");
    } else {
      assert.equal(await disclosure.locator(".dzn-profile-mobile-disclosure__content").isVisible(), true, "Secondary sections should remain visible on larger screens");
    }
    await tab("Reviews").click();
    assert.equal(await input.inputValue(), "My draft");
    await tab("Reviews").press("Home");
    await tab("Overview").waitFor();
    assert.equal(await tab("Overview").getAttribute("aria-selected"), "true");
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(output, `profile-${width}.png`), fullPage: true });
    results.push({ width, ...metrics });
    await context.close();
  }
  await writeFile(path.join(output, "results.json"), JSON.stringify(results, null, 2));
  console.log("Public server profile QA passed at phone, tablet and desktop widths.");
} finally {
  await browser.close();
  await new Promise((resolve) => httpServer.close(resolve));
}
