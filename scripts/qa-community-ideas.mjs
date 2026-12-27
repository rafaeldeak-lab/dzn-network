import assert from "node:assert/strict";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const root = path.resolve("out");
const origin = "https://ideas.test";
const output = process.env.DZN_IDEAS_QA_OUTPUT;
if (output) await mkdir(output, { recursive:true });

const sample = {
  id: "river", title: "Cross the river", description: "Test description. ".repeat(28),
  competitionFormat: "server_vs_server", platform: "playstation", mapName: "Livonia",
  status: "shortlisted", suggestedServerScope: "any_eligible_server",
  upvotes: 6, downvotes: 2, netScore: 4, votePercentage: 75, totalVotes: 8,
  userVote: 0, submittedAt: "2026-09-28T13:15:00Z", creatorResponse: "Under review."
};

const browser = await chromium.launch({ headless: true });
try {
  for (const width of [1440, 390, 320, 768, 1024, 1920]) {
    const reducedMotion = width === 320 || width === 1024 ? "reduce" : "no-preference";
    const page = await browser.newPage({
      viewport: { width, height: width < 600 ? 870 : 980 }, reducedMotion,
      hasTouch: width < 800, serviceWorkers: "block"
    });
    page.setDefaultTimeout(7500);
    const errors = [];
    const payloads = [];
    let servers = 0;
    const button = name => page.getByRole("button", { name, exact: true });
    const check = async name => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " overflow at " + width);
      if (output) await page.screenshot({ path: path.join(output, name + "-" + width + ".png"), fullPage: true });
    };
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      const key = url.pathname;
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        payloads.push({key,body});
        if (key === "/api/events/suggestions") {
          if (payloads.length === 1) return route.fulfill({ status:401, json:{ok:false,message:"Sign in required"} });
          return route.fulfill({ status:201, json:{ok:true,message:"Queued for review"} });
        }
        if (key === "/api/events/suggestions/river/vote") {
          const vote = body.vote_value;
          return route.fulfill({ json:{ok:true, userVote:vote, upvoteCount:6+vote, downvoteCount:2, netScore:4+vote} });
        }
        if (key === "/api/events/suggestions/river/report") return route.fulfill({json:{ok:true,message:"Report received"}});
        errors.push("Unexpected request to " + key);
        return route.abort();
      }
      if (req.method() !== "GET" && req.method() !== "HEAD") return route.abort();
      if (key === "/api/events/suggestions") {
        const populated = url.searchParams.get("status") === "shortlisted";
        const next = url.searchParams.has("cursor");
        const item = next ? { ...sample, id: "second", title: "Next suggestion" } : sample;
        return route.fulfill({json:{ ok:true, suggestions: populated ? [item] : [], nextCursor: populated && !next ? "more" : null }});
      }
      if (key === "/api/public/servers") {
        servers++;
        return route.fulfill({json:{ok:true,servers:[{public_slug:"river-side",server_name:"River keeper"}]}});
      }
      if (key.startsWith("/api/")) return route.fulfill({ json:{ok:true,authenticated:false} });
      const file = path.resolve(root, key.slice(1));
      if (file.startsWith(root + path.sep)) {
        for (const candidate of [file, file + ".html", path.join(file, "index.html")]) {
          if ((await stat(candidate).catch(() => null))?.isFile()) return route.fulfill({path:candidate});
        }
      }
      return route.fulfill({status:404});
    });
    await page.goto(origin + "/events/suggest", {waitUntil:"networkidle"});
    const film = page.locator("[data-events-hero] video");
    assert.equal(await film.count(),1);
    assert.equal(await film.getAttribute("controls"),null);
    assert.equal(await page.getByRole("button", {name:/^(pause|play) background/i}).count(),0);
    if (reducedMotion === "reduce") assert.ok(await film.evaluate(el => el.paused));
    else await page.waitForFunction(() => document.querySelector("[data-events-hero] video").currentTime > 0);
    assert.equal(await page.getByRole("article").count(),0);
    await button("Use template Hold the bridge").waitFor();
    await check("board");
    await button("Accepted").click();
    await button("Show all ideas").click();
    const start = button("Use template Midnight sprint");
    if (width < 800) await start.tap();
    else await start.click();
    const title = page.getByRole("textbox",{name:"Title",exact:true});
    assert.equal(await title.inputValue(), "Midnight sprint");
    assert.equal(await page.getByRole("combobox",{name:"Format",exact:true}).inputValue(),"stat_race");
    assert.equal(servers,0);
    await title.fill("Race through the valley");
    await check("editor");
    await button("Back to voting").click();
    await button("Resume draft").click();
    assert.equal(await title.inputValue(),"Race through the valley");
    const description = page.getByLabel("How does it work?");
    const initial = await description.inputValue();
    await description.fill("Too short");
    await button("Submit for moderation").click();
    await page.getByText("Use 40 to 250 words to explain your idea.").waitFor();
    assert.equal(payloads.length,0);
    await description.fill(initial);
    await page.locator("summary").filter({hasText:"Map, server"}).click();
    await page.getByLabel("Open to any eligible server").uncheck();
    await page.getByLabel("Suggested public server").selectOption("river-side");
    assert.equal(servers,1);
    await page.getByLabel("Preferred start").fill("2027-03-12");
    await page.getByLabel("Preferred end").fill("2027-03-10");
    await button("Submit for moderation").click();
    await page.getByText(/end date must be/).waitFor();
    assert.equal(payloads.length,0);
    await page.getByLabel("Preferred end").fill("2027-03-13");
    await check("extras");
    await button("Submit for moderation").click();
    await page.getByText(/Sign in with Discord in a new tab/).waitFor();
    assert.equal(await title.inputValue(),"Race through the valley");
    assert.equal(payloads[0].body.suggested_server_slug,"river-side");
    await button("Submit for moderation").click();
    await page.getByText("Queued for review").waitFor();
    assert.equal(await page.getByRole("article").count(),0);
    await page.getByLabel("Sort ideas").selectOption("newest");
    await button("Shortlisted").click();
    await button("Read full idea").click();
    await button("Show less").click();
    await button("6 upvotes").click();
    await button("7 upvotes").click();
    await button("6 upvotes").waitFor();
    await button("Load more").click();
    await page.getByText("Next suggestion").waitFor();
    await check("posts");
    await button("Report").first().click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({state:"hidden"});
    await button("Report").first().click();
    await page.getByRole("combobox",{name:"Reason",exact:true}).selectOption("duplicate");
    await button("Submit report").click();
    await page.getByText("Report received").waitFor();
    assert.deepEqual(payloads.slice(2).map(p=>p.body.vote_value ?? p.body.reason),[1,0,"duplicate"]);
    await button("Suggest an idea").click();
    await page.getByLabel("Start from a template").selectOption("community_challenge");
    assert.equal(await title.inputValue(),"Operation airdrop");
    assert.deepEqual(errors,[]);
    console.log("Passed Community Ideas", width, reducedMotion);
    await page.close();
  }
} finally {
  await browser.close();
}
