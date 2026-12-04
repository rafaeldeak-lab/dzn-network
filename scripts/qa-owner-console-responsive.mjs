import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, devices, firefox, webkit } from "playwright";

const local = new URL(process.env.OWNER_QA_BASE || "http://127.0.0.1:4579");
assert.ok(["127.0.0.1", "localhost"].includes(local.hostname), "This fixture must never target a deployed site.");
const screenshotDir = process.env.OWNER_QA_SCREENSHOTS;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

const browserTargets = {
  "chromium-small-android": [chromium, { ...devices["Pixel 7"], viewport: { width: 320, height: 480 } }],
  "chromium-landscape-android": [chromium, { ...devices["Pixel 7"], viewport: { width: 720, height: 340 } }],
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
  const narrow = deviceContext.viewport.width < 1024;
  const picker = page.getByRole("combobox", { name: "DZN Owner section" });
  const activate = (locator) => deviceContext.hasTouch ? locator.tap() : locator.click();
  const openSection = (section) => narrow ? picker.selectOption(section) : page.getByRole("button", { name: section, exact: true }).click();
  async function capture(state) {
    if (screenshotDir) await page.screenshot({ path: path.join(screenshotDir, `${name}-${state}.png`), animations: "disabled" });
  }
  async function assertTapTarget(locator) {
    const box = await locator.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, `Touch target must be at least 44×44 CSS px: ${JSON.stringify(box)}`);
  }
  async function assertNoOverflow() {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, "No page-wide horizontal overflow.");
  }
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
          linkedServerCount: 0, verifiedServerCount: 0, onboardingStep: 3, completionPercent: 40, lastSetupAt: "2026-12-03T18:00:00Z",
          billing: { accountState: "recorded", planKey: "starter", accessStatus: "past_due",
            paymentEvidence: { status: "payment_failure_recorded", recordedAt: "2026-12-03T19:00:00Z" } },
        }], truncated: false } });
      }
      return route.fulfill({ json: {} });
    });
    const response = await page.goto(new URL("/owner", local).href, { waitUntil: "domcontentloaded" });
    assert.equal(response?.status(), 200);
    await page.getByText("Lifecycle totals", { exact: true }).waitFor();
    await assertNoOverflow();
    if (narrow) {
      await assertTapTarget(picker);
      assert.equal(await page.getByRole("button", { name: "Overview", exact: true }).isVisible(), false);
      await capture("overview");
      if (engine === chromium && deviceContext.hasTouch) {
        const pickerTop = (await picker.boundingBox()).y;
        const cdp = await page.context().newCDPSession(page);
        const x = Math.round(deviceContext.viewport.width / 2);
        const y = deviceContext.viewport.height - 44;
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        for (let step = 1; step <= 8; step++) {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - step * 25 }] });
          await new Promise((resolve) => setTimeout(resolve, 32));
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.waitForFunction(() => window.scrollY > 120);
        // A tap while the native fling is still settling only stops inertia.
        await page.evaluate(() => new Promise((resolve) => {
          let y = window.scrollY;
          let lastMove = performance.now();
          function settled(now) {
            if (window.scrollY !== y) {
              y = window.scrollY;
              lastMove = now;
            }
            if (now - lastMove >= 200) resolve();
            else requestAnimationFrame(settled);
          }
          requestAnimationFrame(settled);
        }));
        await cdp.detach();
        assert.ok((await picker.boundingBox()).y < pickerTop - 100, "Owner navigation scrolls with the document, not pinning the content.");
      }
    }
    assert.deepEqual([...new Set(apiRequests)], ["/api/owner/overview"], "Overview must not wait on support or Discord.");
    await openSection("Discord Control");
    await page.getByText("This console section could not be loaded. You can still open another section.").waitFor();
    await openSection("Overview");
    await page.getByText("Lifecycle totals", { exact: true }).waitFor();
    await openSection("Servers");
    await page.getByRole("searchbox", { name: "Search linked servers" }).waitFor();

    await openSection("People / Setup");
    await page.getByRole("textbox", { name: "Exact Discord username or ID" }).fill("fixture.user");
    await activate(page.getByRole("button", { name: "Search setup" }));
    await page.getByText("Setup incomplete", { exact: true }).waitFor();
    await page.getByText("Last saved step: Nitrado Token + Service ID", { exact: true }).waitFor();
    const savedTime = page.locator('time[datetime="2026-12-03T18:00:00.000Z"]');
    assert.ok((await savedTime.innerText()).trim(), "Saved setup time is shown");
    await page.getByText("Starter · Past due", { exact: true }).waitFor();
    await page.getByText(/Payment failed notice recorded/).waitFor();

    failDiscordOverview = false;
    await openSection("Discord Control");
    if (narrow) {
      const shortcut = page.getByRole("link", { name: "Post destinations", exact: true });
      await assertTapTarget(shortcut);
      await activate(shortcut);
      await page.waitForFunction(() => {
        const r = document.getElementById("owner-discord-destinations")?.getBoundingClientRect();
        if (!r || r.top < -1 || r.top >= innerHeight) return false;
        const scrollRoot = document.scrollingElement;
        const atEnd = scrollRoot && scrollRoot.scrollHeight - scrollRoot.clientHeight - scrollRoot.scrollTop <= 2;
        return r.top <= 40 || atEnd;
      });
      const announcements = page.locator("article").filter({ has: page.getByRole("heading", { name: "Announcements", exact: true }) });
      for (const button of ["Configure", "Check permissions", "Send test embed"]) {
        await assertTapTarget(announcements.getByRole("button", { name: button, exact: true }));
      }
      await capture("discord-destinations");
    }
    const toggle = page.getByRole("switch", { name: "Announcements preview destination" });
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    if (narrow) {
      await assertTapTarget(toggle);
      await activate(toggle);
    } else {
      await toggle.focus();
      await toggle.press("Space");
    }
    await page.getByRole("button", { name: "Confirm switch off" }).waitFor();
    assert.equal(disableRequests, 0, "Opening the confirmation must not write.");
    const confirm = page.getByRole("button", { name: "Confirm switch off" });
    if (narrow) {
      await assertTapTarget(confirm);
      await capture("discord-confirmation");
    }
    await activate(confirm);
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-checked="false"]') !== null);
    assert.equal(disableRequests, 1);
    assert.deepEqual(pageErrors, []);
    await assertNoOverflow();
    if (narrow) {
      await openSection("Settings / Access");
      await page.getByRole("heading", { name: "Owner access guard" }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("view"), "settings-access");
      await page.goBack();
      await page.waitForFunction(() => document.getElementById("owner-mobile-section")?.value === "Discord Control");
    }
    console.log("PASS " + name + ": isolated views, support lookup, responsive layout and confirm-before-write switch");
  } finally {
    await browser.close();
  }
}
