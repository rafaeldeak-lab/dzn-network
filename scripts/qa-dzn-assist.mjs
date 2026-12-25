import { mkdir } from "node:fs/promises";
import path from "node:path";

import { chromium } from "playwright";

const baseUrl = process.env.DZN_QA_BASE_URL ?? "http://localhost:3011";
const outputDir = path.resolve("artifacts/dzn-assist-qa");
await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const viewports = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "phone", width: 390, height: 844 },
];

try {
  for (const viewport of viewports) {
    const page = await browser.newPage({ viewport });
    await page.route("**/api/public/leaderboards", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          is_locked: true,
          top_players: [],
          top_servers: [{ rank: 1, server_name: "NukeTown", mode: "Deathmatch", score: 2400, unique_players: 88 }],
          updated_at: "2026-10-21T20:00:00.000Z",
        },
      }),
    }));
    await page.goto(`${baseUrl}/community#dzn-assist`, { waitUntil: "domcontentloaded" });
    const assist = page.locator("#dzn-assist");
    await assist.waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const rect = document.querySelector("#dzn-assist")?.getBoundingClientRect();
      return Boolean(rect && rect.top < window.innerHeight && rect.bottom > 0);
    });
    const initialAssistTop = await page.locator("#dzn-assist").evaluate((element) => element.getBoundingClientRect().top);
    if (initialAssistTop >= viewport.height || initialAssistTop < -100) throw new Error(`${viewport.name}: direct anchor did not place DZN Assist in view`);
    await page.getByLabel("Ask DZN Assist a question").fill("link stats");
    await page.getByLabel("Ask DZN Assist a question").press("Enter");
    await page.getByText("Choose the server you play on and submit the exact gamertag", { exact: false }).waitFor({ state: "visible" });
    await page.getByLabel("Ask DZN Assist a question").fill("Help me find a server to play on");
    await page.getByLabel("Ask DZN Assist a question").press("Enter");
    await page.getByText("Browse the public Servers directory", { exact: false }).waitFor({ state: "visible" });
    await page.getByRole("link", { name: "Browse public servers" }).last().waitFor({ state: "visible" });
    await page.getByLabel("Ask DZN Assist a question").fill("How do I join a server?");
    await page.getByLabel("Ask DZN Assist a question").press("Enter");
    await page.getByText("Follow that community's published joining guidance", { exact: false }).waitFor({ state: "visible" });
    for (const [question, reply] of [
      ["How do I set up my server?", "Start from the setup page."],
      ["How do I sign in?", "Use Discord sign-in to reach your private Player Hub."],
      ["refund policy", "Compare owner plans on Pricing."],
      ["What are the community rules?", "Global Chat is moderated."],
    ]) {
      await page.getByLabel("Ask DZN Assist a question").fill(question);
      await page.getByLabel("Ask DZN Assist a question").press("Enter");
      await page.getByText(reply, { exact: false }).last().waitFor({ state: "visible" });
    }
    await page.getByLabel("Ask DZN Assist a question").fill("How do I add my DayZ server and see player stats?");
    await page.getByLabel("Ask DZN Assist a question").press("Enter");
    await page.getByText("I can help with both parts.", { exact: false }).last().waitFor({ state: "visible" });
    await page.getByText("Add or resume a server setup", { exact: true }).last().waitFor({ state: "visible" });
    await page.getByText("Connect your DayZ stats", { exact: true }).last().waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const transcript = document.querySelector("#dzn-assist [role='log']");
      return Boolean(transcript && (transcript.scrollHeight <= transcript.clientHeight + 1 || transcript.scrollTop + transcript.clientHeight >= transcript.scrollHeight - 2));
    });
    await page.getByRole("button", { name: "Clear DZN Assist conversation" }).click();
    await page.getByText("I am DZN Assist, your public DZN support guide.", { exact: false }).waitFor({ state: "visible" });
    if (await page.getByText("I can help with both parts.", { exact: false }).count()) {
      throw new Error(`${viewport.name}: clear conversation did not reset the transcript`);
    }
    await page.getByLabel("Ask DZN Assist a question").fill("How do I add my DayZ server and see player stats?");
    await page.getByLabel("Ask DZN Assist a question").press("Enter");
    await page.getByText("I can help with both parts.", { exact: false }).waitFor({ state: "visible" });
    await page.screenshot({ path: path.join(outputDir, `${viewport.name}-conversation.png`), fullPage: true });
    await page.getByRole("button", { name: "Clear DZN Assist conversation" }).click();
    await page.getByText("I am DZN Assist, your public DZN support guide.", { exact: false }).waitFor({ state: "visible" });

    await page.getByLabel("Ask DZN Assist a question").fill("Show player rankings");
    await page.getByLabel("Ask DZN Assist a question").press("Enter");
    await page.getByText("Player standings require Discord sign-in.", { exact: false }).last().waitFor({ state: "visible" });
    await page.getByRole("link", { name: "Sign in to view players" }).last().waitFor({ state: "visible" });

    const layout = await page.evaluate(() => ({
      bodyWidth: document.body.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    if (layout.bodyWidth > layout.viewportWidth + 1) throw new Error(`${viewport.name}: horizontal overflow (${layout.bodyWidth} > ${layout.viewportWidth})`);

    await page.screenshot({ path: path.join(outputDir, `${viewport.name}-assist.png`), fullPage: true });
    await page.close();
  }

  const homePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await homePage.goto(baseUrl, { waitUntil: "domcontentloaded" });
  const publicMenu = homePage.locator(".dzn-header-mobile-menu > summary");
  const mainNav = homePage.getByRole("navigation", { name: "Main navigation" });
  const menuChat = mainNav.getByRole("link", { name: "Chat & Help" });
  await publicMenu.click();
  await menuChat.waitFor({ state: "visible" });
  await mainNav.getByRole("link", { name: "Discord", exact: true }).waitFor({ state: "visible" });
  // Native disclosure must both open and close while hydration is still pending.
  await publicMenu.click();
  await menuChat.waitFor({ state: "hidden" });
  await homePage.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Chat & Help" }).waitFor({ state: "visible" });
  await homePage.getByRole("link", { name: /Enter the live network/i }).waitFor({ state: "visible" });
  if (await homePage.getByLabel("Open DZN Comms").isVisible()) {
    throw new Error("phone homepage: the floating launcher must not cover the main actions");
  }
  await homePage.screenshot({ path: path.join(outputDir, "phone-home-actions.png"), fullPage: false });
  await homePage.close();

  for (const [phoneRoute, width, height] of [
    ["/servers", 320, 565], ["/servers/profile", 320, 565],
    ["/events", 390, 844], ["/events", 768, 1024], ["/events", 900, 600],
    ["/events", 568, 320], ["/events", 844, 390], ["/events", 932, 430],
  ]) {
    const mobile = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true });
    await mobile.goto(baseUrl + phoneRoute, { waitUntil: "domcontentloaded" });
    if (phoneRoute === "/events") {
      const champion = mobile.getByRole("figure", { name: "Server Wars example bracket" }).getByRole("listitem").filter({ hasText: "Champion" });
      await champion.evaluate((el) => window.scrollBy({ top: el.getBoundingClientRect().bottom - (window.innerHeight - 90), behavior: "instant" }));
    }
    const shortcut = mobile.getByLabel("Open DZN Comms");
    await shortcut.waitFor({ state: "visible" });
    const layout = await shortcut.evaluate((node) => {
      const details = node.closest("details");
      const main = document.querySelector("main");
      const rect = node.getBoundingClientRect();
      return { position: getComputedStyle(details).position, top: rect.top, height: rect.height, mainBottom: main?.getBoundingClientRect().bottom };
    });
    if (layout.position !== "relative" || layout.mainBottom === undefined || layout.top + 1 < layout.mainBottom || layout.height < 44) {
      throw new Error(`${phoneRoute} at ${width}px needs an accessible Help target below the page. ${JSON.stringify(layout)}`);
    }
    await mobile.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await shortcut.tap();
    await mobile.getByRole("link", { name: /DZN Assist/ }).waitFor({ state: "visible" });
    await mobile.waitForFunction(() => {
      const panel = document.querySelector("#dzn-comms-launcher-panel").getBoundingClientRect();
      const nav = document.querySelector(".dzn-mobile-quick-nav")?.getBoundingClientRect();
      const header = document.querySelector(".dzn-header-shell")?.getBoundingClientRect();
      return panel.top >= (nav?.height ? header.bottom : 0) && panel.bottom <= (nav?.height ? nav.top : window.innerHeight)
        && panel.left >= 0 && panel.right <= window.innerWidth;
    });
    for (const link of await mobile.locator("#dzn-comms-launcher-panel a").all()) await link.tap({ trial: true });
    await mobile.getByLabel("Close DZN Comms menu").tap();
    await mobile.getByRole("link", { name: /DZN Assist/ }).waitFor({ state: "hidden" });
    await mobile.close();
  }
  const desktopServers = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await desktopServers.goto(baseUrl + "/servers", { waitUntil: "domcontentloaded" });
  const desktopPosition = await desktopServers.getByLabel("Open DZN Comms").evaluate((node) => getComputedStyle(node.closest("details")).position);
  if (desktopPosition !== "fixed") throw new Error("desktop Servers must keep the original persistent Comms shortcut");
  await desktopServers.close();

  const launcherPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await launcherPage.goto(`${baseUrl}/pricing`, { waitUntil: "domcontentloaded" });
  await launcherPage.getByLabel("Open DZN Comms").click();
  await launcherPage.getByRole("link", { name: /DZN Assist/ }).waitFor({ state: "visible" });
  await launcherPage.screenshot({ path: path.join(outputDir, "phone-launcher.png"), fullPage: false });
  await launcherPage.keyboard.press("Escape");
  await launcherPage.getByRole("link", { name: /DZN Assist/ }).waitFor({ state: "hidden" });
  await launcherPage.getByLabel("Open DZN Comms").waitFor({ state: "visible" });
  await launcherPage.close();
} finally {
  await browser.close();
}

console.log(`DZN Assist rendered QA passed. Screenshots: ${outputDir}`);
