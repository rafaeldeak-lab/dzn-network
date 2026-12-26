// Run after the static export. All routes, including checkout and identity, are isolated from the network.
import assert from "node:assert/strict";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const root = path.resolve("out");
const screenshots = process.env.DZN_PRICING_QA_OUTPUT;
if (screenshots) await mkdir(screenshots, { recursive:true });
const origin = "https://pricing.test";
const browser = await chromium.launch({ headless:true });
try {
  const owners = [
    [1840,"trial","starter"], [390,"trial","starter"], [320,"renewal","pro"],
    [1440,"renewal","pro"], [900,"ending","starter"], [375,"ending","pro"],
    [1440,"attention","starter"], [390,"missing","pro"], [390,"error","starter"],
    [1440,"expiry","starter"], [390,"renewal","starter"], [385,"legacy","pro"],
  ];
  const checkout = [[1440,"ready"], [900,"login"], [390,"ready"], [320,"paused"], [1024,"confirmation_pending"], [375,"cancelled"]];
  for (const [width, mode, plan] of [...owners, ...checkout]) {
    let reads = 0, management = 0;
    const reduced = width === 320;
    const page = await browser.newPage({ viewport:{ width, height:940 }, reducedMotion:reduced ? "reduce" : "no-preference", serviceWorkers:"block" });
    const errors = [];
    const filmRequests = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/media/pricing/plans-breakout.mp4") filmRequests.push(request.url());
    });
    const shot = async name => { if (screenshots) await page.screenshot({ animations:"disabled", path:path.join(screenshots, name + "-" + width + ".png") }); };
    const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "Overflow at " + width);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      const key = url.pathname;
      if (key === "/api/player/vault" && request.method() === "POST" && request.postDataJSON()?.action === "check_in") return route.fulfill({ json:{ ok:true } });
      if (plan && key === "/api/billing/create-portal-session" && request.method() === "POST") {
        management++;
        return route.fulfill({ status:503, json:{ error:"Unavailable in fixture" } });
      }
      if (!["GET","HEAD"].includes(request.method()) || key.includes("checkout")) {
        errors.push(request.method() + " " + key);
        return route.abort();
      }
      if (key.startsWith("/api/")) {
        if (key === "/api/billing/plan-schedule") {
          reads++;
          if (mode === "error") return route.fulfill({ status:503, json:{ error:"Fixture" } });
          const now = Date.UTC(2027, 1, 20, 15, 30, 22);
          const state = mode === "expiry" ? (reads === 1 ? "trial" : "renewal") : ["missing","legacy"].includes(mode) ? "renewal" : mode;
          const offset = mode === "expiry" && reads === 1 ? 650 : state === "trial" ? 127364000 : 1604112000;
          const at = mode === "missing" ? null : new Date(now + offset).toISOString();
          return route.fulfill({ json: { schedule:plan ? { plan, state, at, legacy:mode === "legacy" } : null, now } });
        }
        if (key === "/api/billing/plans") return route.fulfill({ json:{ plans:["starter","pro"].map(plan_key => ({ plan_key, configured:true, checkout_enabled:mode !== "paused" })) } });
        if (key === "/api/auth/me") return route.fulfill({ json:mode === "login" ? { authenticated:false } : { authenticated:true, user:{ id:"fixture", username:"Test owner" }, linkedServers:[], linkedServer:null } });
        if (key === "/api/display-currency" && width === 320) return route.fulfill({ json:{ currency:"IDR", rate:21175, asOf:"2026-10-12" } });
        return route.fulfill({ json:{ ok:true } });
      }
      const file = path.resolve(root, key.slice(1));
      if (file.startsWith(root + path.sep)) {
        for (const candidate of [file, file + ".html", path.join(file, "index.html")]) {
          if ((await stat(candidate).catch(() => null))?.isFile()) return route.fulfill({ path:candidate });
        }
      }
      return route.fulfill({ status:404 });
    });
    try {
      await page.goto(origin + "/pricing?intent=owner_setup&returnTo=%2Fsetup&billing=" + mode, { waitUntil:"networkidle" });
      const plans = page.locator("#choose-plan");
      const button = name => page.getByRole("button", { name, exact:true });
      const jump = async name => {
        const item = page.getByRole("navigation", { name:"Owner plans" }).getByRole("link", { name, exact:true });
        await item.click();
        await page.waitForFunction(hash => {
          const rect = document.getElementById(hash.slice(1)).getBoundingClientRect();
          const nav = document.querySelector('nav[aria-label="Owner plans"]');
          return nav?.querySelector('[aria-current]')?.hash === hash && rect.top >= nav.getBoundingClientRect().bottom - 1 && rect.top < innerHeight / 2;
        }, await item.getAttribute("href"));
      };
      page.setDefaultTimeout(4000);
      await fits();
      const film = page.locator("main header video");
      assert.equal(await film.getAttribute("poster"), "/media/pricing/plans-breakout.webp");
      assert.ok(await film.evaluate(v => v.muted && v.loop && v.playsInline && !v.controls && v.preload === "none"));
      if (reduced) {
        assert.equal(filmRequests.length, 0, "Reduced motion should show the poster without fetching video");
      } else if (mode === "ready") {
        await page.waitForFunction(() => {
          const v = document.querySelector("main header video");
          return v.videoWidth > 0 && !v.paused && v.currentTime > 0;
        });
        await page.emulateMedia({ reducedMotion:"reduce" });
        await page.waitForFunction(() => document.querySelector("main header video").paused);
        await page.emulateMedia({ reducedMotion:"no-preference" });
        await page.waitForFunction(() => !document.querySelector("main header video").paused);
      }
      if (plan) {
        assert.equal(await plans.getByRole("button", { name:/Choose Starter|Choose Pro/ }).count(), 0);
        assert.equal(management, 0);
        const own = plans.locator('article[aria-labelledby="' + plan + '-plan"]');
        if (mode === "error") {
          assert.equal(await button("Retry plan check").count(), 2);
        } else {
          await own.locator("[data-owner-plan]").waitFor();
          if (mode === "legacy") {
            assert.match(await own.innerText(), /Legacy rate/);
            assert.doesNotMatch(await own.innerText(), /£10/);
          }
          if (mode === "expiry") {
            await own.getByText("Renews in").waitFor();
            assert.equal(reads, 2);
          } else if (mode === "missing" || mode === "attention") {
            assert.equal(await own.getByRole("timer").count(), 0);
            assert.doesNotMatch(await own.innerText(), /First payment due|Next renewal|Invalid Date/);
          } else {
            await own.getByText(mode === "trial" ? /First payment due/ : mode === "ending" ? /Access ends in/ : /Next renewal/).waitFor();
            const digits = own.getByRole("timer");
            if (mode === "trial") {
              assert.match(await digits.textContent(), /^01Days11Hrs/);
              const initial = await digits.innerText();
              await page.waitForFunction(text => document.querySelector('[role="timer"]').innerText !== text, initial);
            }
            assert.equal(reads, 1, "The clock must not poll the billing API every second");
            if (mode === "ending") assert.doesNotMatch(await plans.innerText(), /First payment due|Next renewal|Manage or cancel plan/);
            await shot(plan + "-" + mode);
            await own.locator("time").scrollIntoViewIfNeeded();
            await shot(plan + "-" + mode + "-date");
            if (mode === "trial" && width === 1840) {
              await button("Manage or cancel plan").click();
              await plans.getByText(/Stripe couldn’t open/).first().waitFor();
              assert.equal(management, 1);
            }
          }
        }
        await fits();
        assert.deepEqual(errors, []);
        console.log("Passed", width, mode, plan);
        continue;
      }
      await shot("plans");
      if (mode === "confirmation_pending") {
        assert.equal(await plans.getByRole("button").count(), 0);
        await page.getByText(/hasn’t confirmed your subscription yet/).waitFor();
      } else if (mode === "login") {
        assert.equal(await plans.getByRole("link", { name:/Sign in to choose/ }).count(), 2);
      } else {
        for (const plan of ["Starter","Pro"]) assert.equal(await button("Choose " + plan).isDisabled(), mode === "paused");
        if (mode === "cancelled") await page.getByText(/Checkout cancelled/).waitFor();
        if (mode === "paused") {
          assert.match(await plans.innerText(), /Billed.*GBP/);
          assert.equal(await plans.getByText(/Checkout is currently unavailable/).count(), 2);
        }
      }
      assert.equal(await page.getByRole("button", { name: /^(play|pause) background/i }).count(), 0);
      assert.equal(await page.locator("main canvas").first().isVisible(), !reduced);
      if (width <= 790) {
        for (const plan of ["pro", "starter"]) {
          await plans.locator('a[href="#' + plan + '-plan"]').click();
          await page.waitForFunction(id => Math.abs(document.getElementById(id).getBoundingClientRect().top - parseFloat(getComputedStyle(document.getElementById(id)).scrollMarginTop)) < 2, plan + "-plan");
        }
      }
      await jump("Compare");
      await page.waitForFunction(() => document.querySelector("main header video").paused);
      const rows = page.getByRole("row");
      for (const [label, count] of [["Servers",4], ["Profiles",9], ["Stats & events",7], ["Promotion & Discord",7]]) {
        await button(label).click();
        assert.equal(await rows.count(), count + (width >= 640 ? 1 : 0));
        if (label === "Profiles") assert.equal(await rows.filter({ hasText:"Game modes" }).count(), 1);
        await fits();
      }
      await button("Differences only").click();
      await button("Stats & events").click();
      assert.equal(await page.getByText("Network rankings", { exact:true }).isVisible(), false);
      await button("Differences only").click();
      await page.getByText("Network rankings", { exact:true }).waitFor();
      await shot("comparison");
      await jump("Pro tools");
      for (const name of ["Analytics","Discord","Server profile","Server Wars","Server sync","Discovery"]) {
        await button(name).click();
        await page.getByRole("heading", { name, exact:true }).waitFor();
        await fits();
      }
      await shot("tools");
      await jump("FAQs");
      for (const item of await page.locator("#questions details").all()) {
        await item.locator("summary").click();
        await item.locator("p").waitFor();
        await fits();
      }
      await jump("Plans");
      await shot("prices");
      assert.deepEqual(errors, []);
      console.log("Passed", width, mode);
    } catch (error) {
      await shot("failure");
      console.error(width, errors.slice(0, 2));
      throw error;
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
