import assert from "node:assert/strict";
import { chromium, devices, firefox, webkit } from "playwright";

const local = new URL(process.env.OWNER_QA_BASE || "http://127.0.0.1:4579");
assert.ok(["127.0.0.1", "localhost"].includes(local.hostname), "This fixture must never target a deployed site.");
const browserTargets = {
  "chromium-phone": [chromium, { ...devices["Pixel 7"], viewport: { width: 360, height: 800 } }],
  "chromium-tablet": [chromium, { ...devices["iPad Mini"], defaultBrowserType: "chromium" }],
  "chromium-desktop": [chromium, { viewport: { width: 1440, height: 900 } }],
  "firefox-desktop": [firefox, { viewport: { width: 1440, height: 900 } }],
  "webkit-phone": [webkit, { ...devices["iPhone 13"] }],
};
const targets = process.argv.slice(2);
const overview = {
  counts: {},
  featureFlags: { dznPulseEnabled: false, discordNotificationsEnabled: false, freeProAdvertisingStatus: "live" },
  knownServers: { nuketown: null, pandora: null, warlords: null },
  health: { publicRoutes: null, admCycleWatch: null, autoUpdateScheduler: null },
  ownerAccess: {},
};
const discordOverview = {
  integrationStatus: "configured", botConfigured: true, botTokenPresent: true, centralStatsConfigured: true,
  discordNotificationsEnabled: false, postingMode: "preview_only", serverAnnouncements: null,
};
const slot = {
  slot: "announcements", label: "Announcements", status: "configured", channelName: "test-only",
  guildName: "Fixture Discord", guildId: "111111111111111111", channelId: "222222222222222222",
  mappedPostTypes: [], lastPermissionStatus: "ok",
};

for (const name of targets.length ? targets : Object.keys(browserTargets).filter((key) => key.startsWith("chromium"))) {
  const target = browserTargets[name];
  assert.ok(target, "Unknown browser target");
  const [engine, deviceContext] = target;
  const browser = await engine.launch({
    ...(engine === chromium && process.env.OWNER_QA_CHROMIUM ? { executablePath: process.env.OWNER_QA_CHROMIUM } : {}),
  });
  const page = await browser.newPage(deviceContext);
  const apiRequests = [];
  let enabled = true;
  let disableRequests = 0;
  let failDiscordOverview = true;
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== local.origin) return route.abort();
      const p = url.pathname;
      if (!p.startsWith("/api/")) return route.continue();
      if (p.startsWith("/api/owner/")) apiRequests.push(p);
      if (p === "/api/owner/overview") return route.fulfill({ json: { overview } });
      if (p === "/api/owner/servers") return route.fulfill({ json: { servers: [] } });
      if (p === "/api/owner/discord/overview") return failDiscordOverview ? route.fulfill({ status: 503 }) : route.fulfill({ json: { overview: discordOverview } });
      if (p === "/api/owner/discord/channel-mappings") return route.fulfill({ json: { mappings: [{ ...slot, status: enabled ? "configured" : "disabled" }] } });
      if (p === "/api/owner/discord/channel-mappings/announcements/disable") {
        assert.equal(route.request().method(), "POST");
        disableRequests++;
        enabled = false;
        return route.fulfill({ json: { ok: true } });
      }
      if (p === "/api/owner/support-people") {
        assert.equal(route.request().method(), "POST");
        assert.deepEqual(route.request().postDataJSON(), { query: "fixture.user" });
        return route.fulfill({ json: { ok: true, people: [{
          username: "fixture.user", discordIdMasked: "1234...5678", setupState: "setup_incomplete",
          linkedServerCount: 0, verifiedServerCount: 0, onboardingStep: 2, completionPercent: 40, lastSetupAt: null,
          billing: { accountState: "recorded", planKey: "starter", accessStatus: "past_due",
            paymentEvidence: { status: "payment_failure_recorded", recordedAt: "2026-12-03T19:00:00Z" } },
        }], truncated: false } });
      }
      return route.fulfill({ json: {} });
    });
    const response = await page.goto(new URL("/owner", local).href, { waitUntil: "domcontentloaded" });
    assert.equal(response?.status(), 200);
    await page.getByText("Lifecycle totals", { exact: true }).waitFor();
    assert.deepEqual([...new Set(apiRequests)], ["/api/owner/overview"], "Overview must not wait on support or Discord.");
    await page.getByRole("button", { name: "Discord Control", exact: true }).click();
    await page.getByText("This console section could not be loaded. You can still open another section.").waitFor();
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await page.getByText("Lifecycle totals", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Servers", exact: true }).click();
    await page.getByRole("searchbox", { name: "Search linked servers" }).waitFor();

    await page.getByRole("button", { name: "People / Setup", exact: true }).click();
    await page.getByRole("textbox", { name: "Exact Discord username or ID" }).fill("fixture.user");
    await page.getByRole("button", { name: "Search setup" }).click();
    await page.getByText("Setup incomplete", { exact: true }).waitFor();
    await page.getByText("Last setup step: 2", { exact: true }).waitFor();
    await page.getByText("Starter · Past due", { exact: true }).waitFor();
    await page.getByText(/Payment failed notice recorded/).waitFor();

    failDiscordOverview = false;
    await page.getByRole("button", { name: "Discord Control", exact: true }).click();
    const toggle = page.getByRole("switch", { name: "Announcements preview destination" });
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    await toggle.focus();
    await toggle.press("Space");
    await page.getByRole("button", { name: "Confirm switch off" }).waitFor();
    assert.equal(disableRequests, 0, "Opening the confirmation must not write.");
    await page.getByRole("button", { name: "Confirm switch off" }).click();
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-checked="false"]') !== null);
    assert.equal(disableRequests, 1);
    assert.deepEqual(pageErrors, []);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(overflow, false, "No page-wide horizontal overflow.");
    console.log("PASS " + name + ": isolated views, support lookup, responsive layout and confirm-before-write switch");
  } finally {
    await browser.close();
  }
}
