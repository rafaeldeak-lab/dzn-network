import assert from "node:assert/strict";
import { chromium, devices, firefox, webkit } from "playwright";

const origin = new URL(process.env.DZN_QA_ORIGIN || "https://www.dayz-network.com");
assert.ok(["www.dayz-network.com", "127.0.0.1", "localhost"].includes(origin.hostname));
const dev = ["127.0.0.1", "localhost"].includes(origin.hostname);
const allTargets = {
  "android-chromium": [chromium, { ...devices["Pixel 7"], viewport: { width: 360, height: 800 } }],
  "tablet-chromium": [chromium, { ...devices["iPad Mini"], defaultBrowserType: "chromium" }],
  "desktop-chromium": [chromium, { viewport: { width: 1440, height: 900 } }],
  "desktop-firefox": [firefox, { viewport: { width: 1440, height: 900 } }],
  "iphone-webkit": [webkit, { ...devices["iPhone 13"] }],
};
const paths = ["/", "/servers", "/leaderboards", "/community", "/pricing", "/store", "/player"];
const profiles = process.argv.slice(2);
let failures = 0;
for (const name of profiles.length ? profiles : Object.keys(allTargets)) {
  const [engine, device] = allTargets[name];
  const browser = await engine.launch({
    ...(engine === chromium && process.env.OWNER_QA_CHROMIUM ? { executablePath: process.env.OWNER_QA_CHROMIUM } : {}),
  });
  try {
    for (const path of paths) {
      const page = await browser.newPage(device);
      const errors = [];
      const pending = new Map();
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (request) => pending.set(request, new URL(request.url()).pathname));
      page.on("requestfinished", (request) => pending.delete(request));
      page.on("requestfailed", (request) => pending.delete(request));
      if (dev) await page.route("**/*", (route) => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
      try {
        const response = await page.goto(new URL(path, origin).href, { waitUntil: "domcontentloaded", timeout: 20000 });
        assert.equal(response?.status(), 200);
        const loadVerified = await page.waitForLoadState("load", { timeout: 8000 }).then(() => true, () => false);
        const metrics = await page.evaluate(() => {
          const root = document.documentElement;
          const nav = performance.getEntriesByType("navigation")[0];
          return {
            width: window.innerWidth,
            overflowPx: Math.max(0, root.scrollWidth - window.innerWidth),
            ttfbMs: Math.round(nav?.responseStart ?? 0),
            domInteractiveMs: Math.round(nav?.domInteractive ?? 0),
            loadMs: Math.round(nav?.loadEventStart ?? 0),
            titleOkay: !!document.title,
          };
        });
        if (path === "/player" && !dev) assert.equal(new URL(page.url()).pathname, "/login");
        assert.ok(metrics.titleOkay && metrics.overflowPx <= 1, JSON.stringify(metrics));
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ engine: name, path, loadVerified, ...metrics, pending: loadVerified ? [] : [...pending.values()].slice(0, 5) }));
      } catch (error) {
        failures++;
        console.log(JSON.stringify({ engine: name, path, failure: String(error).split("\n")[0], pageErrors: errors.slice(0, 3), pending: [...pending.values()].slice(0, 5) }));
      } finally { await page.context().close(); }
    }
  } finally { await browser.close(); }
}
if (failures) process.exitCode = 1;
