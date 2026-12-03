import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const output = path.resolve(process.env.DZN_DISCORD_QA_BUILD_ROOT ?? "out");
const serverId = "fixture-autoposts";
const guildId = "fixture-guild";
const destinationsPath = `/api/servers/${serverId}/posting-destinations`;
const autoPostType = "basic_status_embed";
const previousDelivery = "2026-01-03T08:20:00.000Z";
const failedAttempt = "2026-01-03T08:25:00.000Z";
const freshDelivery = "2026-01-03T08:28:00.000Z";
const dashboardOwnerServer = {
  id: serverId, server_name: "Fixture Server", display_name: "Fixture Server", status: "live", guild_id: guildId,
  guild_name: "Fixture Community", game: "dayz", server_mode: "PVP", nitrado_service_id: "fixture-service",
  adm_status: "connected", adm_latest_file: "fixture.ADM", score: 123, original_owner_is_current_user: true,
  created_at: "2026-01-01", public_slug: "fixture-server", map_name: "chernarusplus",
};
const channel = {
  channel_id: "123456789012345678", channel_name: "fixture-updates", category_name: "Fixture", channel_type: "text",
  position: 0, category_position: 0, can_view: true, can_send: true, can_embed: true, can_read_history: true,
  can_manage_messages: false, can_post: true, missing_permissions: [], permission_source: "guild_role", permission_diagnostics: null,
};
const missingPermissionChannel = { ...channel, can_send: false, can_post: false, missing_permissions: ["Send Messages"] };
const post = { key: autoPostType, label: "Basic Status Embed", allowed_by_plan: true, enabled: true };
const setup = {
  channel_id: channel.channel_id, channel_name: channel.channel_name, channel_label: `#${channel.channel_name}`,
  posting_mode: "bot", status: "active", missing_permissions: [], has_webhook_url: false,
  last_posted_at: null, last_edited_at: null, post_types: [post],
};
const historical = { ...setup, last_posted_at: previousDelivery, last_edited_at: previousDelivery };
const seenFailure = { ...historical, post_types: [{ ...post, last_dispatch_status: "failed", last_dispatch_attempt_at: failedAttempt }] };
const ambiguous = { ...historical, post_types: [{ ...post, last_dispatch_status: "webhook_delivery_ambiguous", last_dispatch_attempt_at: failedAttempt }] };
const disabled = { ...historical, status: "missing_permissions", missing_permissions: ["Send Messages"], post_types: [{ ...post, enabled: false }] };
const testScenarios = [
  { title: "empty setup, verify and local expiry", setups: [], savedLabel: "No channel saved", deliveryLabel: "No post sent yet", expiry: true },
  { title: "active setup, deliberate mock Test", setups: [setup], savedLabel: "Saved and active", deliveryLabel: "No post sent yet", testButton: true },
  { title: "later failure with prior receipt", setups: [seenFailure], savedLabel: "Saved and active", deliveryLabel: "Last post failed", lastConfirmed: previousDelivery, attempt: failedAttempt },
  { title: "ambiguous attempt warns before retry", setups: [ambiguous], savedLabel: "Saved and active", deliveryLabel: "Last delivery not confirmed", lastConfirmed: previousDelivery, attempt: failedAttempt },
  { title: "permission denial not opt-out", setups: [setup], savedLabel: "Saved, missing permissions", deliveryLabel: "No post sent yet", denyPermission: true },
  { title: "owner opt-out distinct from permissions", setups: [disabled], savedLabel: "Saved, but switched off", deliveryLabel: "Last post confirmed", lastConfirmed: previousDelivery, denyPermission: true },
  { title: "saved setup read unavailable", setups: [], savedLabel: "Saved channels unavailable", deliveryLabel: "Post history unavailable", readUnavailable: true },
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
const base = `http://127.0.0.1:${fixture.address().port}`;
let browser;
try {
  const executablePath = process.env.DZN_DISCORD_QA_CHROMIUM;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  for (const [index, scenario] of testScenarios.entries()) {
    const page = await browser.newPage({ viewport: { width: index % 2 === 0 ? 390 : 1440, height: 900 }, reducedMotion: "reduce" });
    if (scenario.expiry) await page.clock.install();
    const errors = [];
    const unexpectedWrites = [];
    const testRequests = [];
    const liveChecks = [];
    let setups = scenario.setups;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base) { await route.abort(); return; }
      if (!url.pathname.startsWith("/api/")) { await route.continue(); return; }
      if (request.method() !== "GET") {
        if (scenario.testButton && url.pathname === destinationsPath && request.method() === "POST") {
          testRequests.push(request.postDataJSON());
          setups = [{ ...setup, last_posted_at: freshDelivery, last_edited_at: freshDelivery,
            post_types: [{ ...post, last_dispatch_attempt_at: freshDelivery, last_dispatch_status: "success", discord_message_id: "fixture-only-message" }] }];
          await route.fulfill({ json: { ok: true, setups, post_types: [], test_post: { ok: true } } });
        } else {
          unexpectedWrites.push(`${request.method()} ${url.pathname}`);
          await route.abort();
        }
        return;
      }
      if (url.pathname === "/api/auth/me") {
        await route.fulfill({ json: { authenticated: true, user: { id: "fixture-owner", username: "Fixture Owner" },
          linkedServers: [dashboardOwnerServer], linkedServer: dashboardOwnerServer, navigation: { plan_tier: "pro", plan_status: "active" } } });
      } else if (url.pathname === destinationsPath) {
        if (scenario.readUnavailable) {
          await route.fulfill({ status: 503, json: { ok: false, error: "Fixture unavailable" } });
        } else {
          await route.fulfill({ json: { ok: true, setups, post_types: [], post_type_options: [] } });
        }
      } else if (url.pathname === `/api/servers/${serverId}/discord-channels`) {
        const live = url.searchParams.get("refresh") === "1";
        if (live) liveChecks.push(request.method());
        const now = new Date().toISOString();
        await route.fulfill({ json: { ok: true, selected_server_id: serverId, selected_guild_id: guildId, guild_name: "Fixture Community",
          channels: live ? [scenario.denyPermission ? missingPermissionChannel : channel] : [],
          bot_connected: live ? true : null, fetched_at: now, manual_fallback: !live,
          diagnostics: { using_cached_channel_state: !live, last_fetch_success_at: live ? now : null } } });
      } else if (url.pathname === "/api/dzn-pulse/config") {
        await route.fulfill({ json: { ok: true, dznPulseEnabled: false, billingRemindersEnabled: false } });
      } else {
        await route.fulfill({ status: 503, json: { ok: false, error: "Fixture unavailable" } });
      }
    });
    await page.goto(`${base}/dashboard`);
    await page.getByRole("button", { name: /^Discord Posts/ }).click();
    const summary = page.getByRole("region", { name: "Discord auto-post setup summary" });
    await summary.getByText("Bot not verified", { exact: true }).waitFor();
    assert.equal(liveChecks.length, 0, "No automatic provider verification runs on load.");
    if (!scenario.readUnavailable) {
      await page.getByRole("button", { name: "Recheck Channels", exact: true }).click();
      await summary.getByText("Bot verified", { exact: true }).waitFor();
    }
    await summary.getByText(scenario.savedLabel, { exact: true }).waitFor();
    await summary.getByText(scenario.deliveryLabel, { exact: true }).waitFor();
    if (scenario.lastConfirmed) {
      assert.equal(await summary.locator(`time[datetime="${scenario.lastConfirmed}"]`).count(), 1);
      assert.match(await summary.innerText(), /Last confirmed:/);
    }
    if (scenario.attempt) assert.equal(await summary.locator(`time[datetime="${scenario.attempt}"]`).count(), 1);
    if (scenario.denyPermission) assert.equal(await summary.getByRole("link", { name: "Go to Test" }).count(), 0);
    if (scenario.title.startsWith("ambiguous")) assert.match(await summary.innerText(), /check the Discord channel for the message before you test again/i);
    if (scenario.expiry) {
      assert.equal(await summary.getByRole("link", { name: "Go to posting channel" }).getAttribute("href"), "#dzn-discord-choose");
      await page.clock.fastForward(5 * 60_000 + 5_000);
      await summary.getByText("Bot not verified", { exact: true }).waitFor();
      assert.equal(liveChecks.length, 1, "Local expiry must not call Discord.");
    }
    if (scenario.testButton) {
      const target = await summary.getByRole("link", { name: "Go to Test" }).getAttribute("href");
      assert.equal(target, `#dzn-discord-test-${channel.channel_id}`);
      await summary.getByRole("link", { name: "Go to Test" }).click();
      assert.equal(testRequests.length, 0, "Help link only navigates to the button.");
      await page.locator(target).click();
      await summary.getByText("Last post confirmed", { exact: true }).waitFor();
      assert.deepEqual(testRequests, [{ action: "test", channel_id: channel.channel_id,
        post_types: [autoPostType], test_post_type: autoPostType, enabled: true }]);
      assert.equal(await summary.locator(`time[datetime="${freshDelivery}"]`).count(), 1);
    }
    assert.deepEqual(errors, [], scenario.title);
    assert.deepEqual(unexpectedWrites, [], scenario.title);
    console.log(`Discord Auto Posts dashboard passed: ${scenario.title}.`);
    await page.close();
  }
} finally {
  await browser?.close();
  fixture.closeAllConnections();
  await new Promise((resolve) => fixture.close(resolve));
}
