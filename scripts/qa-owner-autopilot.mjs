import assert from "node:assert/strict";
import { chromium } from "playwright";

const local = new URL(process.env.AUTOPILOT_QA_BASE || "http://127.0.0.1:8766");
assert.ok(local.protocol === "http:" && ["127.0.0.1", "localhost"].includes(local.hostname) && !local.username && !local.password,
  "This fixture must never target a deployed site.");
const auditUrl = "https://api.github.com/repos/rafaeldeak-lab/dzn-network/actions/workflows/dzn-autodev-audit.yml/runs?per_page=1";
const browser = await chromium.launch();
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    let requests = 0;
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.clock.install({ time: new Date("2026-12-20T12:00:00Z") });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === auditUrl) {
        requests++;
        if (requests === 2) return route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" } });
        const updatedAt = requests === 1 ? "2026-12-20T12:00:00Z" : "2026-12-21T01:00:00Z";
        return route.fulfill({ json: { workflow_runs: [{ id: 12345, status: "completed", conclusion: "success", updated_at: updatedAt }] }, headers: { "access-control-allow-origin": "*" } });
      }
      if (new URL(url).origin === local.origin) return route.continue();
      return route.abort();
    });
    try {
      const response = await page.goto(new URL("/owner/autopilot.html", local).href);
      assert.equal(response?.status(), 200);
      await page.getByRole("heading", { name: "Autopilot & Watchdog" }).waitFor();
      await page.getByText("Passed", { exact: true }).waitFor();
      assert.equal(await page.getByText("Status not connected", { exact: true }).count(), 2);
      assert.equal(await page.getByRole("link", { name: "Open audit" }).getAttribute("href"), "https://github.com/rafaeldeak-lab/dzn-network/actions/runs/12345");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);
      await page.clock.fastForward(13 * 60 * 60 * 1000);
      await page.getByText("Out of date", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Refresh" }).click();
      await page.getByText("Unavailable", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Refresh" }).click();
      await page.getByText("Passed", { exact: true }).waitFor();
      assert.equal(requests, 3);
      assert.deepEqual(errors, []);
      console.log(`Owner Autopilot local browser checks passed at ${width}px.`);
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
