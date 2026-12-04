import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.DZN_QA_BASE_URL ?? "http://127.0.0.1:3137";
assert.match(origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const pending = "/pricing?billing=confirmation_pending";
const paidReturn = "/setup?billing=success";
const cases = [
  { name: "Starter delayed", tier: "starter", status: "trialing", delayed: true },
  { name: "Pro delayed", tier: "pro", status: "active", delayed: true },
  { name: "Starter already active at return", tier: "starter", status: "active", direct: true },
  { name: "Pro eligible with stale pricing URL", tier: "pro", status: "active" },
  { name: "still pending", tier: "free", status: "incomplete" },
  { name: "expired sign-in", tier: "free", status: "none", http: 401 },
  { name: "temporary check failure", tier: "pro", status: "active", http: 503 },
  { name: "normal pricing still offers checkout", tier: "free", status: "none", normal: true },
  { name: "past due access not confirmed", tier: "pro", status: "past_due" },
];
const browser = await chromium.launch();
try {
  for (const width of [360, 390, 820, 1280]) {
    for (const scenario of cases) {
      const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
      let activated = !scenario.delayed;
      let http = scenario.http ?? 200;
      let guildReads = 0;
      let checkoutPosts = 0;
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        let json = {};
        let status = 200;
        if (url.pathname === "/api/auth/me") {
          status = http;
          json = {
            authenticated: status === 200,
            user: { id: "fixture", discord_id: "1", username: "Synthetic Owner", avatar: null },
            linkedServer: null,
            linkedServers: [],
            navigation: { plan_tier: activated ? scenario.tier : "free", plan_status: activated ? scenario.status : "incomplete" },
          };
        } else if (url.pathname === "/api/discord/guilds") {
          guildReads += 1;
          json = { guilds: [], fresh: true };
        } else if (url.pathname === "/api/onboarding/draft") {
          json = { ok: true, available: true, draft: null };
        } else if (url.pathname === "/api/billing/plans") {
          json = { plans: ["starter", "pro"].map(plan_key => ({ plan_key, configured: true, checkout_enabled: true })) };
        } else if (url.pathname.includes("checkout") && request.method() === "POST") {
          checkoutPosts += 1;
          status = 400;
        }
        return route.fulfill({ status, json });
      });
      const continueSetup = page.getByRole("link", { name: "Continue setup", exact: true });
      const checkAgain = page.getByRole("button", { name: "Check again", exact: true });
      const pendingText = page.getByText(/DZN hasn.t confirmed your subscription yet/);
      try {
        await page.goto(origin + (scenario.normal ? "/pricing" : scenario.delayed || scenario.direct ? paidReturn : pending), { waitUntil: "domcontentloaded" });
        if (scenario.normal) {
          await page.getByRole("button", { name: "Choose Pro", exact: true }).and(page.locator("button:enabled")).waitFor();
          assert.equal(await page.getByRole("button", { name: "Choose Pro", exact: true }).isEnabled(), true);
          assert.equal(await continueSetup.count(), 0);
        } else if (scenario.direct) {
          await page.getByRole("heading", { name: /Server onboarding/i }).first().waitFor({ timeout: 10000 });
          assert.equal(new URL(page.url()).pathname, "/setup");
        } else {
          await page.waitForURL(origin + pending);
          assert.equal(guildReads, 0);
          if (http === 401) {
            const signIn = page.getByRole("link", { name: "Sign in to check subscription", exact: true });
            await signIn.waitFor();
            const link = new URL(await signIn.getAttribute("href"), origin);
            assert.equal(link.pathname, "/login");
            assert.equal(link.searchParams.get("returnTo"), pending);
            assert.equal(await continueSetup.count(), 0);
          } else if (scenario.delayed || scenario.tier === "free" || scenario.status === "past_due" || http === 503) {
            await (http === 503 ? page.getByText(/DZN couldn.t check your subscription/) : pendingText).waitFor();
            assert.equal(await continueSetup.count(), 0);
            if (scenario.delayed || http === 503) {
              activated = true;
              http = 200;
              await checkAgain.click();
              await continueSetup.waitFor();
            } else {
              await checkAgain.click();
              await pendingText.waitFor();
              assert.equal(await continueSetup.count(), 0);
            }
          } else {
            await continueSetup.waitFor();
            await page.reload({ waitUntil: "domcontentloaded" });
            await continueSetup.waitFor();
            assert.equal(await pendingText.count(), 0);
          }
          assert.equal(await page.getByRole("button", { name: /Choose Pro|Choose Starter|Start.*Trial/i }).count(), 0);
          assert.equal(guildReads, 0);
          if (await continueSetup.count()) {
            await continueSetup.click();
            await page.getByRole("heading", { name: /Server onboarding/i }).first().waitFor({ timeout: 10000 });
            assert.equal(new URL(page.url()).pathname, "/setup");
            assert.ok(guildReads >= 1);
          }
        }
        assert.equal(checkoutPosts, 0);
        assert.equal(await page.locator("body").evaluate(el => el.scrollWidth - el.clientWidth), 0);
        assert.deepEqual(errors, []);
        console.log(width, scenario.name, "passed");
      } catch (error) {
        console.error(width, scenario, page.url(), errors);
        console.error((await page.locator("main").innerText().catch(() => "")).slice(0, 1300));
        throw error;
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
}
