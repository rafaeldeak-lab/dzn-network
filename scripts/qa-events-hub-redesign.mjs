import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const origin = process.env.DZN_EVENTS_QA_ORIGIN ?? "http://127.0.0.1:3121";
const output = path.resolve("artifacts/events-hub-redesign");
await mkdir(output, { recursive: true });

const fixture = {
  id: "cup", name: "Open cup", slug: "open-cup", description: "Test schedule",
  category: "pvp", category_label: "PvP", event_type: "kill_race", event_type_label: "Kill Race",
  status: "live", registered_servers: 3, total_participants: 10, match_count: 2,
  starts_at: null, ends_at: null, banner_url: null, rules: "Test rules",
};
const fixtures = [fixture, { ...fixture, id: "next", name: "Next cup", slug: "next", category: "pve", category_label: "PvE", status: "upcoming" }];
const summary = { active_events: 1, upcoming_events: 1, completed_events: 0, registered_servers: 6, total_participants: 20 };
const browser = await chromium.launch({ headless: true });
const results = [];

async function checkWidth(page, width, view) {
  const measured = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(measured <= width, `${view} overflows at ${width}px (content width ${measured}px)`);
}

async function checkInlineFilm(page, reducedMotion) {
  const figure = page.getByRole("figure", { name: "Server Wars example bracket" });
  await figure.waitFor();
  assert.equal(await page.getByRole("button", { name: /^(Bracket preview|Close preview|Pause background|Play background)$/i }).count(), 0);
  assert.equal(await page.locator("dialog video, main video[controls]").count(), 0);
  const video = figure.locator("video");
  assert.equal(await video.getAttribute("src"), "/media/competition-centre/knockout.mp4");
  assert.equal(await video.getAttribute("poster"), "/media/competition-centre/knockout.webp");
  assert.ok(await video.evaluate((el) => el.loop && el.muted && el.playsInline && !el.controls));
  await video.scrollIntoViewIfNeeded();
  const box = await video.boundingBox();
  assert.ok(box && box.width > 250 && Math.abs(box.width / box.height - 800 / 506) < 0.02);
  if (reducedMotion === "reduce") {
    assert.ok(await video.evaluate((el) => el.paused));
  } else {
    await page.waitForFunction((el) => !el.paused && el.currentTime > 0, await video.elementHandle());
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction((el) => el.paused, await video.elementHandle());
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForFunction((el) => !el.paused, await video.elementHandle());
  }
}

try {
  for (const width of [1440, 390, 320, 768, 1024]) {
    for (const reducedMotion of ["reduce", "no-preference"]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion });
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      const pageErrors = [];
      const writes = [];
      let populated = false;
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (!["GET", "HEAD"].includes(request.method())) {
          writes.push(`${request.method()} ${url.pathname}`);
          return route.abort();
        }
        if (url.pathname === "/api/events") {
          const term = url.searchParams.get("q")?.toLowerCase() ?? "";
          const events = fixtures.filter((event) => event.name.toLowerCase().includes(term));
          return route.fulfill({ json: populated ? { ok: true, source: "live", summary, events }
            : { ok: true, source: "display_fallback", events: [{ ...fixture, name: "Hidden placeholder" }] } });
        }
        if (url.pathname === "/api/events/open-cup") {
          return route.fulfill({ json: { ok: true, source: "live", event: fixture, registered_servers: [], leaderboard: [], matches: [], activity_feed: [], current_matches: [] } });
        }
        if (url.pathname.startsWith("/api/")) return route.fulfill({ json: { ok: true, authenticated: false, events: [], suggestions: [] } });
        return route.continue();
      });

      const open = (route) => page.goto(origin + route, { waitUntil: "domcontentloaded", timeout: 45_000 });
      const shot = (name) => page.screenshot({ path: path.join(output, `${name}-${width}-${reducedMotion}.png`), fullPage: true });
      await open("/events");
      await page.getByRole("heading", { name: /^Competition\s*Centre$/i }).waitFor();
      await page.getByText("No tournaments scheduled yet").waitFor();
      await checkWidth(page, width, "Empty schedule");
      const hero = page.locator("[data-events-hero]");
      const box = await hero.boundingBox();
      assert.ok(box && box.height >= 250);
      assert.ok((await page.locator("[data-featured-event]").boundingBox()).y >= box.y + box.height - 1);
      const background = hero.locator("video[aria-hidden]");
      assert.match(await background.getAttribute("poster"), /stadium\.webp/);
      if (reducedMotion === "reduce") assert.ok(await background.evaluate((video) => video.paused));
      assert.equal(await page.getByText("Hidden placeholder").count(), 0);
      await shot("events");
      await checkInlineFilm(page, reducedMotion);
      populated = true;
      await open("/events");
      await page.locator("[data-event-stats]").waitFor();
      const live = await page.locator("[data-live-events]").boundingBox();
      const upcoming = await page.locator("[data-upcoming-events]").boundingBox();
      const stage = await page.locator("[data-featured-event]").boundingBox();
      assert.ok(live && upcoming && stage);
      assert.ok((await page.locator("[data-event-stats]").boundingBox()).y > upcoming.y);
      if (width < 1024) assert.ok(live.y >= stage.y + stage.height - 1);
      if (width >= 1440) assert.ok(Math.abs(live.y - stage.y) <= 2);
      await checkWidth(page, width, "Published schedule");
      await shot("published");
      await checkInlineFilm(page, reducedMotion);
      await hero.scrollIntoViewIfNeeded();
      const offscreen = page.getByRole("figure", { name: "Server Wars example bracket" }).locator("video");
      await page.waitForFunction((el) => el.paused && el.getBoundingClientRect().top >= window.innerHeight, await offscreen.elementHandle());
      await open("/events/tournaments?status=active");
      const search = page.getByRole("searchbox", { name: "Search tournaments" });
      await page.getByText("Open cup", { exact: true }).waitFor();
      assert.equal(await page.getByText("Next cup", { exact: true }).count(), 0);
      await search.fill("missing");
      await page.getByText("No tournaments match these filters.").waitFor();
      await page.getByRole("button", { name: "Reset filters" }).click();
      await page.getByText("Next cup", { exact: true }).waitFor();
      assert.equal(await search.inputValue(), "");
      await checkWidth(page, width, "Tournaments");
      await shot("tournaments");
      await checkInlineFilm(page, reducedMotion);
      await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("pvp");
      await page.getByText("Open cup", { exact: true }).waitFor();
      assert.equal(await page.getByText("Next cup", { exact: true }).count(), 0);
      await page.getByText("Open cup", { exact: true }).click();
      await page.getByText("Test rules").waitFor();
      await checkWidth(page, width, "Event");
      await page.getByRole("navigation", { name: "Event details" }).getByText("Bracket", { exact: true }).click();
      await page.getByText("The draw is yet to be published.").waitFor();
      await checkWidth(page, width, "Bracket");
      await open("/events/challenges");
      await page.getByRole("button", { name: "PvE", exact: true }).click();
      assert.equal(await page.getByText("Open cup", { exact: true }).count(), 0);
      await checkWidth(page, width, "Challenges");
      await checkInlineFilm(page, reducedMotion);
      await open("/events/suggest");
      await page.getByRole("heading", { name: /community ideas/i }).waitFor();
      await checkWidth(page, width, "Ideas");
      await shot("ideas");
      await open("/events/server-wars");
      await page.getByText("No Server Wars scheduled yet").waitFor();
      await checkWidth(page, width, "Server Wars");
      await shot("wars");
      await checkInlineFilm(page, reducedMotion);
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(writes, []);
      results.push({ width, reducedMotion, hero: box });
      console.log(`Passed ${width}px ${reducedMotion}`);
      await context.close();
    }
  }
} finally {
  await browser.close();
}
await writeFile(path.join(output, "results.json"), JSON.stringify(results, null, 2));
console.log(`Passed ${results.length} rendered Events Hub cases.`);
