import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const port = 34000 + process.pid % 1000;
const base = `http://127.0.0.1:${port}`;
const command = process.platform === "win32" ? "cmd.exe" : "npm";
const args = process.platform === "win32"
  ? ["/d", "/s", "/c", `npm run dev -- --hostname 127.0.0.1 --port ${port}`]
  : ["run", "dev", "--", "--hostname", "127.0.0.1", "--port", String(port)];
const server = spawn(command, args, { stdio: "ignore" });

try {
  for (let attempt = 0; ; attempt++) {
    if (attempt === 90) throw new Error("Local server did not start");
    if (server.exitCode !== null) throw new Error(`Local server exited with code ${server.exitCode}`);
    try { if ((await fetch(`${base}/store`)).ok) break; } catch { /* wait for local startup */ }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 950 } });
      let orderBody = null;
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== base) return route.abort();
        if (url.pathname === "/api/store/catalog") return route.fulfill({ json: { checkoutEnabled: true, products: [{
          publication_id: "test-publication", product_key: "test-card", name: "Test supporter card", description: "Synthetic test item",
          product_type: "supporter_pack", fulfilment_kind: "supporter_card", currency: "gbp", unit_amount_minor: 200,
          stock_mode: "unlimited", stock_limit: null, reserved_quantity: 0, sold_quantity: 0, lifetime_limit_per_account: 1,
        }] } });
        if (url.pathname === "/api/store/orders") {
          orderBody = route.request().postDataJSON();
          return route.fulfill({ status: 503, json: { message: "Synthetic checkout stopped" } });
        }
        if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 401, json: {} });
        return route.continue();
      });
      await page.goto(`${base}/store`, { waitUntil: "domcontentloaded" });
      const card = page.getByRole("article").filter({ hasText: "Test supporter card" });
      const buy = card.getByRole("button", { name: "Buy with Stripe" });
      const consent = card.getByRole("checkbox");
      await buy.waitFor();
      assert.equal(await buy.isDisabled(), true);
      assert.equal(await consent.isChecked(), false);
      await consent.check();
      assert.equal(await buy.isEnabled(), true);
      await consent.uncheck();
      assert.equal(await buy.isDisabled(), true);
      await consent.check();
      await card.screenshot({ path: join(tmpdir(), `dzn-supporter-consent-${width}.png`) });
      await buy.click();
      await page.getByRole("alert").getByText("Synthetic checkout stopped").waitFor();
      assert.equal(orderBody.digitalDeliveryConsent, true);
      assert.equal(orderBody.publicationId, "test-publication");
      assert.ok((await card.getByRole("link", { name: "Cancellations and refunds" }).getAttribute("href")) === "/refunds");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
      await page.close();
    }
  } finally { await browser.close(); }
  console.log("Store purchase consent browser checks passed (synthetic responses only).");
} finally {
  if (process.platform === "win32" && server.pid) spawnSync("taskkill.exe", ["/pid", String(server.pid), "/t", "/f"], { stdio: "ignore" });
  else server.kill();
}
