import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const port = Number(process.env.DZN_SERVER_RAIL_QA_PORT ?? 3112);
const origin = `http://127.0.0.1:${port}`;
const root = path.resolve("out");
const output = path.resolve("artifacts/live-server-rail");
const html = await readFile(path.join(root, "index.html"), "utf8");
const css = [...html.matchAll(/<link[^>]+href="([^"]+\.css)"[^>]*>/g)].map((match) => `<link rel="stylesheet" href="${match[1]}">`).join("");
const fixture = "import React from 'react';import{createRoot}from'react-dom/client';import{LiveServerRail}from'./components/servers/live-server-rail';createRoot(document.getElementById('root')).render(<main style={{maxWidth:1352,margin:'40px auto',padding:'0 16px'}}><LiveServerRail/></main>);";
const bundle = await build({ stdin: { contents: fixture, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" } });
const realServer = { id: "server-one", slug: "nuketown-deathmatch", name: "NukeTown DEATHMATCH", logoUrl: null, category: "Deathmatch", currentPlayers: 0, maxPlayers: 10, playerCountStatus: "fresh", ratingAverage: 4.8, reviewCount: 28, listingPlanKey: "pro", isPro: true };
const secondServer = { ...realServer, id: "server-two", slug: "second-server", name: "Second Server" };
let railMode = "normal";
let refreshRequestCount = 0;
const initialRetryCacheModes = [];

const server = createServer(async (request, response) => {
  const url = new URL(request.url, origin);
  if (url.pathname === "/") {
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">${css}</head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`);
    return;
  }
  if (url.pathname === "/fixture.js") {
    response.writeHead(200, { "content-type": "text/javascript" }).end(bundle.outputFiles[0].contents);
    return;
  }
  if (url.pathname === "/api/public/server-rail") {
    refreshRequestCount += 1;
    if (railMode === "many") {
      const block = Number(url.searchParams.get("block"));
      const total = 503;
      const items = Array.from({ length: Math.min(24, total - 24 * block) }, (_, i) => {
        const n = i + 24 * block;
        return { ...realServer, id: "id-" + n, slug: "test-" + n,
          name: n === 0 ? "A very long DayZ server name that should truncate" : "Server " + n,
          isPro: n % 3 === 0, viewsAllTime: 12100 + n, currentPlayers: 10, maxPlayers: 60 };
      });
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, block, total, items }));
      return;
    }
    if (railMode === "initial-retry") {
      initialRetryCacheModes.push(request.headers["cache-control"] ?? "");
      if (refreshRequestCount === 1) {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, items: [], stale: true }));
        return;
      }
    }
    const staleRefresh = railMode === "preserve" && refreshRequestCount > 1;
    const items = staleRefresh
      ? []
      : railMode === "refresh" && refreshRequestCount === 1
        ? [{ ...realServer, currentPlayers: null, maxPlayers: null, playerCountStatus: "stale" }]
        : [realServer, secondServer, { ...realServer, id: "legacy-duplicate" }];
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, items, generated_at: new Date().toISOString(), stale: staleRefresh }));
    return;
  }
  const file = path.resolve(root, decodeURIComponent(url.pathname).slice(1));
  if (!file.startsWith(`${root}${path.sep}`) || !(await stat(file).catch(() => null))?.isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": file.endsWith(".css") ? "text/css" : file.endsWith(".woff2") ? "font/woff2" : "application/octet-stream" }).end(await readFile(file));
});

await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  for (const { width, reducedMotion } of [
    { width: 390, reducedMotion: "no-preference" },
    { width: 1440, reducedMotion: "no-preference" },
    { width: 390, reducedMotion: "reduce" },
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin, { waitUntil: "networkidle" });
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth,
      railCards: document.querySelectorAll(".dzn-live-server-card").length,
      uniqueCardIds: [...document.querySelectorAll("[data-rail-card-id]")].map((card) => card.getAttribute("data-rail-card-id")),
      status: document.querySelector(".rail-status")?.textContent?.trim() ?? "",
      animationName: getComputedStyle(document.querySelector(".dzn-live-server-rail__track")).animationName,
      controls: document.querySelectorAll(".rail-controls button").length,
      text: document.querySelector(".dzn-live-server-rail")?.textContent ?? "",
    }));
    assert.equal(metrics.overflow, false, `Empty server rail must not overflow at ${width}px`);
    assert.equal(metrics.railCards, 2, "Duplicate API identities must render once while distinct servers remain visible.");
    assert.deepEqual(metrics.uniqueCardIds, ["nuketown-deathmatch", "second-server"]);
    assert.equal(metrics.text.includes("0/10"), true, "Zero online players should render as fresh live data.");
    assert.equal(metrics.status, "Latest server data");
    assert.equal(metrics.animationName, "none", "A short rail should stay still.");
    assert.equal(metrics.controls, 0, "Do not offer paging when all listings fit.");
    assert.equal(metrics.text.includes("Beta onboarding"), false);
    assert.deepEqual(errors, []);
    const label = `${width}-${reducedMotion}`;
    await page.screenshot({ path: path.join(output, `deduplicated-${label}.png`), fullPage: true });
    await writeFile(path.join(output, `deduplicated-${label}.json`), JSON.stringify(metrics, null, 2));
    await context.close();
  }
  railMode = "many";
  for (const [width, size, height] of [[320, 4, 308], [390, 4, 308], [768, 6, 220], [1024, 8, 220], [1440, 12, 220]]) {
    const page = await browser.newPage({ viewport: { width, height: 840 }, hasTouch: true });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const cards = page.locator("[data-rail-card-id]");
    const grid = page.locator(".dzn-live-server-rail__track");
    const progress = page.locator(".rail-progress i");
    const counter = page.locator(".rail-controls > span");
    const ids = () => cards.evaluateAll(nodes => nodes.map(n => n.dataset.railCardId));
    // A fixed draw makes browser page-boundary checks reproducible.
    await page.addInitScript(() => { Math.random = () => 0; });
    await page.goto(origin, { waitUntil: "networkidle" });
    await cards.first().waitFor();
    assert.equal(await cards.count(), size);
    assert.equal((await page.locator(".dzn-live-server-rail").boundingBox()).height, height);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth ||
      [...document.querySelectorAll(".dzn-live-server-card,.rail-metrics,.dzn-live-server-rail__header")].some(c => c.scrollWidth > c.clientWidth)), false);
    assert.equal(await progress.evaluate(e => getComputedStyle(e).animationDuration), "12s");
    await page.screenshot({ path: path.join(output, `rotation-${width}.png`) });
    await cards.first().hover();
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".rail-progress i")).animationPlayState === "paused");
    await page.mouse.move(0, 0);
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".rail-progress i")).animationPlayState === "running");
    await progress.evaluate(e => e.getAnimations()[0].finish());
    await page.waitForFunction(() => document.querySelector(".rail-controls > span").textContent.startsWith("2 /"));
    assert.equal((await ids())[0], "test-" + size);
    await page.getByLabel("Previous servers").click();
    assert.equal((await ids())[0], "test-0");
    await page.getByLabel("Previous servers").click();
    await page.waitForFunction(() => document.querySelector('[data-rail-card-id="test-502"]'));
    assert.equal(await counter.textContent(), Math.ceil(503 / size) + " / " + Math.ceil(503 / size));
    assert.equal((await page.locator(".dzn-live-server-rail").boundingBox()).height, height, "No jump on short final pages.");
    await grid.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true, pointerId: 1, clientX: 207, clientY: 172 });
    await grid.dispatchEvent("pointerup", { pointerType: "touch", isPrimary: true, pointerId: 1, clientX: 31, clientY: 172 });
    await page.waitForFunction(() => document.querySelector('[data-rail-card-id="test-0"]'));
    await page.locator(".dzn-live-server-rail__track a").first().focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("href")), "/servers/profile?slug=test-" + size);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await progress.evaluate(e => e.getAnimations().length), 0);
    const cycle = new Set();
    for (let p = 0; p < Math.ceil(503 / size); p++) {
      for (const id of await ids()) {
        assert.ok(!cycle.has(id), "No repeat before covering every listing");
        cycle.add(id);
      }
      const before = await counter.textContent();
      await page.getByLabel("Next servers").evaluate(b => b.click());
      await page.waitForFunction(s => document.querySelector(".rail-controls > span").textContent !== s, before);
    }
    assert.equal(cycle.size, 503);
    assert.equal((await ids())[0], "test-" + size);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width, "px: all 503 listings, touch, keyboard, timing and wrapping passed");
  }
  railMode = "refresh";
  refreshRequestCount = 0;
  const refreshContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const refreshPage = await refreshContext.newPage();
  await refreshPage.goto(origin, { waitUntil: "networkidle" });
  assert.equal((await refreshPage.locator(".dzn-live-server-rail").innerText()).includes("Syncing"), true);
  await refreshPage.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refreshPage.waitForFunction(() => document.querySelector(".dzn-live-server-rail")?.textContent?.includes("0/10"));
  assert.equal(await refreshPage.locator(".dzn-live-server-card").count(), 2, "A successful refresh should replace stale data without cloning cards.");
  await refreshContext.close();
  railMode = "preserve";
  refreshRequestCount = 0;
  const preserveContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const preservePage = await preserveContext.newPage();
  await preservePage.goto(origin, { waitUntil: "networkidle" });
  await preservePage.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await preservePage.waitForFunction(() => document.querySelector(".rail-status")?.textContent?.includes("Latest data unavailable"));
  assert.equal(await preservePage.locator(".dzn-live-server-card").count(), 2, "A stale empty refresh must retain the last known-good cards.");
  assert.equal((await preservePage.locator(".dzn-live-server-rail").innerText()).includes("0/10"), true, "A stale empty refresh must retain the last known-good live count.");
  await preserveContext.close();
  railMode = "normal";
  const unavailableContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const unavailablePage = await unavailableContext.newPage();
  await unavailablePage.route("**/api/public/server-rail*", (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ ok: false, items: [], stale: true }),
  }));
  await unavailablePage.goto(origin, { waitUntil: "networkidle" });
  await unavailablePage.waitForFunction(() => document.querySelector(".rail-status")?.textContent?.includes("Latest data unavailable"));
  const unavailableMetrics = await unavailablePage.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > innerWidth,
    railCards: document.querySelectorAll(".dzn-live-server-card").length,
    status: document.querySelector(".rail-status")?.textContent?.trim() ?? "",
    text: document.querySelector(".dzn-live-server-rail")?.textContent ?? "",
  }));
  assert.equal(unavailableMetrics.overflow, false);
  assert.equal(unavailableMetrics.railCards, 0);
  assert.equal(unavailableMetrics.status, "Latest data unavailable");
  assert.equal(unavailableMetrics.text.includes("Server listings are temporarily unavailable"), true);
  assert.equal(unavailableMetrics.text.includes("No public server listings are available right now"), false);
  await unavailablePage.screenshot({ path: path.join(output, "unavailable-390.png"), fullPage: true });
  await writeFile(path.join(output, "unavailable-390.json"), JSON.stringify(unavailableMetrics, null, 2));
  await unavailableContext.close();
  railMode = "initial-retry";
  refreshRequestCount = 0;
  initialRetryCacheModes.length = 0;
  const retryContext = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const retryPage = await retryContext.newPage();
  await retryPage.goto(origin, { waitUntil: "networkidle" });
  await retryPage.waitForFunction(() => document.querySelector(".rail-status")?.textContent?.includes("Reconnecting listings"));
  assert.equal((await retryPage.locator(".dzn-live-server-rail").innerText()).includes("Reconnecting live server listings"), true, "A first transient failure should be described as reconnecting.");
  await retryPage.waitForFunction(() => document.querySelector(".rail-status")?.textContent?.includes("Latest server data"));
  assert.equal(await retryPage.locator(".dzn-live-server-card").count(), 2, "A successful initial retry must restore the real deduplicated cards.");
  assert.equal((await retryPage.locator(".dzn-live-server-rail").innerText()).includes("temporarily unavailable"), false, "A recovered initial request must not present a false outage.");
  assert.equal(initialRetryCacheModes.length >= 2, true, "The stale fallback must trigger a second live request.");
  assert.equal(initialRetryCacheModes[1].includes("no-cache"), true, "The recovery request must bypass the stale browser cache.");
  await retryContext.close();
  console.log("Live server rail dedupe, motion, and unavailable-state QA passed.");
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
