import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const output = path.resolve(process.env.DZN_PROFILE_QA_BUILD_ROOT ?? "out");
const slug = "nuketown-deathmatch";
const name = "NukeTown Deathmatch";
const profilePath = `/servers/profile?slug=${slug}`;
const invite = "https://discord.gg/test-profile-invite";
const privatePlayer = "Signed-in Fixture Player";
const privateActivity = "Signed-in Fixture Activity";
const confirmedAt = new Date(Date.now() - 2 * 60_000).toISOString();
const staleAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
const futureTimestamp = new Date(Date.now() + 2 * 3_600_000).toISOString();
const player = { player_name: privatePlayer, rank: 1, kills: 12, deaths: 4, kd: 3, kd_label: "3.00", longest_kill: 173, last_seen: confirmedAt };
const server = {
  linked_server_id: "fixture-nuketown", public_slug: slug, server_name: name, server_type: "deathmatch",
  status: "live", status_label: "Live", stats_sync: "Active", adm_status: "Connected",
  platform: "PlayStation", map_name: "chernarusplus", mission: "private-fixture-mission",
  is_online: true, server_status_confirmed_at: confirmedAt, metadata_last_checked_at: confirmedAt,
  public_short_description: "Fixture tagline for players.",
  public_description: "Fixture listing: pick your fight, then get back into the action.",
  // Intentional canaries: the API unit test checks redaction; the browser proves the guest UI won't render these even if delivered.
  public_discord_invite: invite, public_rules: "Protected Fixture Rules",
  nitrado_service_name: "Private Provider Fixture", guild_name: "Private Guild Fixture",
  total_kills: 43, total_deaths: 22, total_joins: 51, unique_players: 9, kd: 1.95, score_label: "20", rank: 2,
  tags_json: "[]", badges: [], top_players: [player], pvp_leaderboard: [player],
  recent_events: [{ source: "player", event_type: "player_connected", label: privateActivity, player_name: privatePlayer, occurred_at: confirmedAt, created_at: confirmedAt }],
  reviews: [], player_slots: 10, max_players: 10, current_players: 2, review_count: 0,
};

const survival = {
  server_type: "SURVIVAL", platform: "Xbox", pvp_leaderboard: [],
  survival_leaderboard: [{ ...player, total_time_alive_seconds: 9057, deaths: 3, kills: 0, kd: null, kd_label: "Awaiting data" }],
};

const cases = [
  { title: "guest verified status", data: {}, width: 390, status: "Online", time: confirmedAt, instructions: true },
  { title: "guest stale status", data: { server_status_confirmed_at: staleAt }, width: 1440, status: "Current status unverified", time: staleAt, instructions: true },
  { title: "guest missing metadata", data: { server_status_confirmed_at: futureTimestamp, platform: null, map_name: "", public_short_description: " ", public_description: null }, width: 390, status: "Current status unverified", instructions: true, missing: true },
  { title: "guest setup incomplete", data: { status: "pending", server_status_confirmed_at: null }, width: 390, status: "Setup incomplete", instructions: false },
  { title: "guest survival", data: survival, width: 390, status: "Online", time: confirmedAt, instructions: true },
  { title: "member survival small phone", data: survival, width: 320, signedIn: true },
  { title: "member survival desktop", data: survival, width: 1440, signedIn: true },
  { title: "signed-in profile", data: {}, width: 1440, signedIn: true },
];

const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2" };
const fixture = createServer(async (request, response) => {
  try {
    if (request.method !== "GET" && request.method !== "HEAD") { response.writeHead(405).end(); return; }
    const pathname = decodeURIComponent(new URL(request.url, "http://local.invalid").pathname);
    const resolved = path.resolve(output, pathname === "/" ? "index.html" : pathname.slice(1));
    if (!resolved.startsWith(`${output}${path.sep}`)) { response.writeHead(403).end(); return; }
    const file = (await stat(resolved).catch(() => null))?.isFile() ? resolved : `${resolved}.html`;
    if (!(await stat(file).catch(() => null))?.isFile()) { response.writeHead(404).end(); return; }
    response.writeHead(200, { "content-type": mime[path.extname(file)] ?? "application/octet-stream" }).end(request.method === "HEAD" ? undefined : await readFile(file));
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
  const executablePath = process.env.DZN_PROFILE_QA_CHROMIUM;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  for (const test of cases) {
    const page = await browser.newPage({ viewport: { width: test.width, height: 900 }, reducedMotion: "reduce" });
    const data = { ...server, ...test.data, is_locked: !test.signedIn, access_level: test.signedIn ? "full" : "preview" };
    const errors = [];
    const detailApiCalls = [];
    const requestedProfileSlugs = [];
    const unexpectedWrites = [];
    const loginVisits = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) { await route.abort(); return; }
      if (test.signedIn && request.method() === "POST" && url.pathname === "/api/player/vault") {
        loginVisits.push(request.postDataJSON());
        await route.fulfill({ json: { ok: true } });
        return;
      }
      if (request.method() === "POST" && url.pathname === "/api/public/promotions/track") { await route.fulfill({ status: 204 }); return; }
      if (request.method() !== "GET" && request.method() !== "HEAD") {
        unexpectedWrites.push(`${request.method()} ${url.pathname}`);
        await route.abort();
        return;
      }
      if (!url.pathname.startsWith("/api/")) { await route.continue(); return; }

      let payload = { ok: true, config: { enabled: false } };
      if (url.pathname === "/api/public/servers") {
        const requestedSlug = url.searchParams.get("slug");
        if (requestedSlug) requestedProfileSlugs.push(requestedSlug);
        payload = requestedSlug === slug
          ? { ok: true, server: data, is_locked: data.is_locked, access_level: data.access_level }
          : { ok: true, servers: [], is_locked: data.is_locked, access_level: data.access_level };
      } else if (url.pathname === "/api/public/server-reviews") {
        payload = { ok: true, reviews: [], is_locked: data.is_locked, access_level: data.access_level };
      } else if (url.pathname === "/api/auth/me") {
        payload = { authenticated: Boolean(test.signedIn), user: test.signedIn ? { id: "fixture-player", username: "Fixture Player" } : null, linkedServers: [] };
      } else if (/^\/api\/public\/servers\/fixture-nuketown\/(leaderboards|wars)$/.test(url.pathname)) {
        detailApiCalls.push(url.pathname);
      }
      await route.fulfill({ json: payload });
    });
    await page.goto(`${origin}${profilePath}`);
    await page.getByRole("heading", { name, exact: true }).waitFor();
    const availability = page.getByRole("region", { name: "Public server availability" });
    const joining = page.getByRole("region", { name: "About this server and how to join" });
    const inviteLink = page.locator(`a[href="${invite}"]`);
    if (test.signedIn) {
      await inviteLink.waitFor();
      await page.getByText(privatePlayer, { exact: true }).first().waitFor();
      assert.equal(await availability.count(), 0, "Guest presentation must not replace the signed-in profile.");
      assert.equal(await joining.count(), 0);
      assert.equal(detailApiCalls.some((url) => url.endsWith("/leaderboards")), true, "Existing member showcase request must remain.");
      assert.equal(detailApiCalls.some((url) => url.endsWith("/wars")), true, "Existing member Wars request must remain.");
    } else {
      await availability.getByText(test.status, { exact: true }).waitFor();
      assert.equal(await availability.locator("time").getAttribute("datetime", { timeout: 500 }).catch(() => null), test.time ?? null);
      const availabilityText = await availability.innerText();
      if (test.time === staleAt) assert.match(availabilityText, /A fresh status check is not available/);
      if (!test.time) assert.match(availabilityText, /No verified status check is available yet/);
      const joiningText = await joining.innerText();
      if (test.instructions) assert.match(joiningText, /Community and search for NukeTown Deathmatch/);
      else assert.match(joiningText, /Joining details aren’t available for this listing right now/);
      if (test.missing) {
        assert.match(availabilityText, /Not confirmed/);
        assert.match(availabilityText, /Map not specified/);
        assert.match(joiningText, /listing hasn’t confirmed its platform/);
        assert.match(joiningText, /hasn’t added a public description yet/);
      } else {
        assert.match(availabilityText, test.data === survival ? /Xbox/ : /PlayStation/);
        assert.match(availabilityText, /Chernarus/);
        assert.match(joiningText, /Fixture listing/);
      }
      const login = page.getByRole("link", { name: "Login with Discord", exact: true }).first();
      const href = new URL(await login.getAttribute("href"), origin);
      assert.equal(href.pathname, "/login");
      assert.equal(href.searchParams.get("returnTo"), profilePath);
      assert.equal(await inviteLink.count(), 0);
      const guestText = await page.locator("body").innerText();
      assert.doesNotMatch(guestText, /Signed-in Fixture (Player|Activity)|Protected Fixture Rules|Private (Provider|Guild) Fixture|Global Rank|Server Score|Private Fixture Mission/i);
      assert.deepEqual(detailApiCalls, [], "Guests must not request full showcase or Wars details.");
      for (const panel of [availability, joining]) {
        const bounds = await panel.boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= test.width + 1, `${test.title}: public panels must fit the viewport`);
      }
    }
    assert.deepEqual([...new Set(requestedProfileSlugs)], [slug], "The canonical Discord profile link must fetch the exact scoped listing.");
    if (test.data === survival) {
      await page.getByRole("tab", { name: "Rankings" }).click();
      const rankings = page.getByRole("tabpanel", { name: "Rankings" });
      await rankings.getByRole("heading", { name: "Official Survival", exact: true }).waitFor();
      const text = await rankings.innerText();
      if (test.signedIn) {
        assert.match(text, /02:30:57/);
        assert.match(text, /3 deaths/);
        assert.doesNotMatch(text, /No ranked players yet/i);
        assert.equal(await rankings.getByRole("link", { name: "Global leaderboards" }).getAttribute("href"), "/leaderboards?mode=survival");
      } else {
        assert.doesNotMatch(text, /02:30:57|Signed-in Fixture/);
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.deepEqual(loginVisits, test.signedIn ? [{ action: "check_in" }] : [], test.title);
    assert.deepEqual(errors, [], test.title);
    assert.deepEqual(unexpectedWrites, [], test.title);
    console.log(`Public server profile passed: ${test.title}.`);
    await page.close();
  }
} finally {
  await browser?.close();
  fixture.closeAllConnections();
  await new Promise((resolve) => fixture.close(resolve));
}
