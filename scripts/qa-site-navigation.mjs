// Run after the static export with node scripts/qa-site-navigation.mjs.
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = resolve("out");
assert.ok(existsSync(resolve(root, "servers.html")), "Build the site before running the navigation checks.");
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });

async function checkMenu(tier, screens, touch = false) {
  const page = await browser.newPage({ reducedMotion: "reduce", hasTouch: touch, isMobile: touch });
  page.setDefaultTimeout(5000);
  const pro = tier === "pro";
  const signedIn = tier !== "guest";
  // Exercise the longest menus, including an owner and a late-arriving unread badge.
  const navigation = {
    plan_tier: tier, plan_label: tier, plan_status: "active", can_link_more_servers: true,
    can_open_owner_console: true, linked_server_count: 1, linked_server_limit: 2,
    primary_action: pro ? { label: "Pro Tools", href: "/dashboard", tone: "pro" }
      : { label: tier === "free" ? "Owner Plans" : "Upgrade to Pro", href: "/pricing", tone: "upgrade" },
  };
  await page.route("**/*", route => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname !== "localhost") return route.abort();
    if (pathname === "/api/auth/me") return route.fulfill({ json: { authenticated: signedIn, navigation: signedIn ? navigation : null } });
    if (pathname.startsWith("/api/dzn-pulse/")) return route.fulfill({ json: {
      ok: true, dznPulseEnabled: true, unreadCount: 110, notifications: [], items: [], popups: [],
    } });
    if (pathname.startsWith("/api/")) return route.fulfill({ status: 401, json: { ok: false } });
    const file = resolve(root, "." + (pathname === "/servers" ? "/servers.html" : pathname));
    if (!file.startsWith(root + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) return route.fulfill({ status: 404 });
    return route.fulfill({ path: file });
  });
  await page.goto("http://localhost/servers", { waitUntil: "domcontentloaded" });
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const toggle = nav.locator("summary");
  const chat = nav.getByRole("link", { name: "Chat & Help" });
  const shortcuts = page.getByRole("navigation", { name: "Quick navigation" });
  const last = nav.getByRole(signedIn ? "button" : "link", { name: signedIn ? "Logout" : "Login", exact: true });
  if (signedIn) await nav.locator("[data-dzn-pulse-bell] span").waitFor({ state: "attached" });
  else await nav.locator("a[href^='/login']").waitFor({ state: "attached" });
  await page.evaluate(() => document.fonts.ready);

  for (const [width, height, font = 16] of screens) {
    const label = `${tier} ${width}x${height} ${font}px`;
    await page.setViewportSize({ width, height });
    await page.evaluate(size => { document.documentElement.style.fontSize = size + "px"; }, font);
    const mobile = width <= 900;
    if (mobile) {
      assert.ok(await toggle.isVisible(), label);
      assert.ok(await shortcuts.isVisible(), label);
      if (touch) await toggle.tap();
      else await toggle.click();
      assert.ok(await shortcuts.isHidden(), label + " shortcuts must clear the expanded menu");
    }
    await chat.waitFor();
    const issues = await nav.evaluate(menu => {
      const problems = [];
      const links = menu.querySelector(".dzn-header-links");
      const actions = menu.querySelector(".dzn-header-actions");
      const children = [...links.children, ...actions.children];
      const shell = menu.closest("header");
      if (shell.scrollWidth > shell.clientWidth + 1 || menu.scrollWidth > menu.clientWidth + 1) problems.push("horizontal overflow");
      if (links.scrollHeight > links.clientHeight + 1) problems.push("links scroll separately");
      if (links.getBoundingClientRect().bottom > actions.getBoundingClientRect().top + 1) problems.push("sections overlap");
      for (const [i, item] of children.entries()) {
        const box = item.getBoundingClientRect();
        const name = item.textContent.trim();
        if (!box.width || !box.height) problems.push(name + " hidden");
        if (box.bottom > item.parentElement.getBoundingClientRect().bottom + 1) problems.push(name + " spills out of its section");
        if (item.scrollWidth > item.clientWidth + 1 || item.scrollHeight > item.clientHeight + 1) problems.push(name + " clipped");
        for (const other of children.slice(i + 1)) {
          const b = other.getBoundingClientRect();
          if (box.right > b.left && box.left < b.right && box.bottom > b.top && box.top < b.bottom) {
            problems.push(name + " overlaps " + other.textContent.trim());
          }
        }
      }
      return problems;
    });
    assert.deepEqual(issues, [], label);
    for (const control of [chat, last]) {
      await control.focus();
      await control.scrollIntoViewIfNeeded();
      assert.ok(await control.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.top >= -1 && r.bottom <= innerHeight + 1 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), label + " must expose " + await control.innerText());
    }
    if (mobile) {
      await page.keyboard.press("Escape");
      assert.ok(await chat.isHidden(), label + " menu closes");
      assert.ok(await toggle.evaluate(el => el === document.activeElement), label + " restores focus");
      assert.ok(await shortcuts.isVisible(), label);
    }
    console.log("PASS", label);
  }
  await page.close();
}

try {
  await checkMenu("pro", [[1440, 854], [1366, 768], [1280, 720], [1024, 550], [901, 320], [900, 600],
    [844, 390], [768, 1024], [721, 360], [720, 360], [568, 320], [390, 844], [320, 568], [280, 450],
    [320, 480, 32], [1024, 640, 32], [1920, 1080]]);
  await checkMenu("starter", [[1280, 800], [912, 410], [812, 375], [360, 640, 24]]);
  await checkMenu("free", [[390, 844], [844, 390], [320, 480], [932, 430], [768, 1024]], true);
  await checkMenu("guest", [[1024, 480], [820, 410], [320, 480], [280, 390, 24]]);
} finally {
  await browser.close();
}
