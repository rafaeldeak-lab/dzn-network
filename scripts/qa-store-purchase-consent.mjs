// Run against the static export. The browser never contacts Stripe or a live DZN service.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = resolve("out");
const base = "https://store.example";
const checkout = "https://checkout.stripe.com/c/pay/test_fixture";
const types = { html: "text/html", js: "text/javascript", css: "text/css", woff2: "font/woff2", webp: "image/webp", png: "image/png", svg: "image/svg+xml", txt: "text/x-component" };
const product = {
  publication_id: "test-publication", product_key: "test-card", name: "Firebreak", description: "Synthetic test item",
  product_type: "supporter_pack", fulfilment_kind: "supporter_card", currency: "gbp", unit_amount_minor: 200,
  stock_mode: "unlimited", stock_limit: null, reserved_quantity: 0, sold_quantity: 0, lifetime_limit_per_account: 1,
};
const browser = await chromium.launch();
try {
  for (const width of [320, 390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width < 800, isMobile: width < 800 });
    page.setDefaultTimeout(6500);
    const requests = [];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    let release;
    const firstRequest = new Promise(resolve => { release = resolve; });
    await page.route("**/*", async route => {
      const req = route.request();
      if (req.url() === checkout) return route.fulfill({ contentType: "text/html", body: "Hosted checkout fixture" });
      const url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      const json = data => route.fulfill({ json: { ok: true, ...data } });
      if (url.pathname === "/api/auth/me") return json({ authenticated: true, user: { id: "local", username: "Alex" } });
      if (url.pathname === "/api/player/main-account") return json({ state: "exempt" });
      if (url.pathname === "/api/store/catalog") return json({ checkoutEnabled: true, products: [
        product,
        { ...product, name: "Owned card", publication_id: "owned", product_key: "owned" },
        { ...product, name: "Last edition", publication_id: "empty", product_key: "empty", stock_mode: "finite", stock_limit: 1, sold_quantity: 1 },
      ] });
      if (url.pathname === "/api/store/purchases") return json({ purchases: [], ownedProductKeys: ["owned"] });
      if (url.pathname === "/api/store/orders") {
        assert.equal(req.method(), "POST");
        requests.push(req.postDataJSON());
        if (requests.length === 1) {
          await firstRequest;
          return route.fulfill({ status: 503, json: { message: "Checkout temporarily unavailable" } });
        }
        if (requests.length === 2) return route.fulfill({ status: 409, json: { error: "ORDER_EXPIRED", message: "Order expired" } });
        return json({ checkout: { url: checkout } });
      }
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 401, json: {} });
      const file = resolve(root, "." + decodeURIComponent(url.pathname) + (req.isNavigationRequest() ? ".html" : ""));
      if (!file.startsWith(root + sep)) return route.abort();
      try { return route.fulfill({ body: readFileSync(file), contentType: types[file.split(".").at(-1)] ?? "application/octet-stream" }); }
      catch { return route.fulfill({ status: 404, body: "" }); }
    });
    await page.goto(base + "/store", { waitUntil: "domcontentloaded" });
    const card = page.getByRole("article").filter({ hasText: "Firebreak" });
    const buy = card.getByRole("button", { name: "Buy with Stripe" });
    await buy.waitFor();
    assert.equal(await page.getByRole("button", { name: "Buy with Stripe" }).count(), 1);
    assert.ok(await page.getByRole("button", { name: "Sold out" }).isDisabled());
    assert.ok(await page.getByRole("link", { name: /Owned.*View in Vault/ }).isVisible());
    assert.equal(await card.getByRole("checkbox").count(), 0);
    assert.equal(await card.getByText(/right to cancel/i).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Legal & policies" }).last().getAttribute("href"), "/legal");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
    assert.equal(requests.length, 0);
    if (width < 800) await buy.tap(); else await buy.click();
    const opening = card.getByRole("button", { name: /Opening Stripe/ });
    await opening.waitFor();
    assert.ok(await opening.isDisabled());
    assert.equal(await page.getByRole("dialog", { name: "Review your purchase" }).count(), 0);
    release();
    await card.getByText("Checkout temporarily unavailable").waitFor();
    assert.equal(requests.length, 1);
    assert.deepEqual(Object.keys(requests[0]).sort(), ["publicationId", "requestKey"]);
    assert.equal(requests[0].publicationId, product.publication_id);
    assert.ok(requests[0].requestKey);
    await buy.click();
    await card.getByText("Order expired").waitFor();
    assert.deepEqual(requests[1], requests[0]);
    await buy.click();
    await page.waitForURL(checkout);
    assert.equal(requests.length, 3);
    assert.notEqual(requests[2].requestKey, requests[0].requestKey);
    await page.goBack();
    await buy.waitFor();
    assert.equal(requests.length, 3);
    assert.ok(await buy.isEnabled());
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Verified direct checkout, recovery and back navigation at", width);
  }
} finally { await browser.close(); }
