import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const entryPageSource = readFileSync("app/page.tsx", "utf8");
const networkPageSource = readFileSync("app/network/page.tsx", "utf8");
const showcaseSource = readFileSync("components/dzn/dzn-feature-showcase.tsx", "utf8");
const headerSource = readFileSync("components/site-header.tsx", "utf8");
const stylesheetSource = readFileSync("app/dzn-navigation.css", "utf8");
const packageSource = readFileSync("package.json", "utf8");

assert.equal(entryPageSource.includes("DznFeatureShowcase"), true, "The first DZN page must render the interactive feature tour.");
assert.equal(networkPageSource.includes("DznLandingPage"), true, "The existing live network overview must remain available at /network.");
assert.equal(showcaseSource.includes('href: "/network"'), true);
assert.equal(showcaseSource.includes('href: "/leaderboards"'), true);
assert.equal(showcaseSource.includes('href: "/servers"'), true);
assert.equal(showcaseSource.includes('href: "/player"'), true);
assert.equal(showcaseSource.includes('href: "/events"'), true);
assert.equal(showcaseSource.includes('href: "/network#stats"'), true);
assert.equal(showcaseSource.includes('href: "/community"'), true);
assert.equal(showcaseSource.includes('href: "/dashboard"'), true);
assert.equal(showcaseSource.includes('status: "preview"'), true, "In-development items must be explicitly marked as previews.");
assert.match(showcaseSource, /title: "Games Hub rebuild"[\s\S]*?status: "preview"/, "The under-maintenance Games Hub must be shown as a locked development preview.");
assert.equal(showcaseSource.includes("DEVELOPMENT PREVIEW"), true, "Preview cards must be visibly distinguished from live tools.");
assert.match(showcaseSource, /type="button" disabled aria-label=/, "Unfinished feature actions must be disabled and accessible.");
assert.match(showcaseSource, /aria-pressed=\{filter === option\.key\}/, "Feature filters must expose their current state.");
assert.match(showcaseSource, /onClick=\{\(\) => setFilter\(option\.key\)\}/, "Feature filters must be interactive.");
assert.match(showcaseSource, /feature\.status === "live" && feature\.href \?/, "Only live features with real routes may render links.");

for (const route of ["leaderboards", "servers", "player", "events", "dashboard", "games", "community"]) {
  assert.equal(existsSync("app/" + route + "/page.tsx"), true, "The live feature destination must exist: /" + route);
}

for (const image of [
  "public/media/dzn-cinematic-survivor-home.webp",
  "public/leaderboards/leaderboard-hero-battlefield.png",
  "public/maps/dzn-chernarusplus-grid.webp",
  "public/media/player-hub/command-centre.webp",
  "public/media/competition-centre/competition-centre-hero-v1.png",
  "public/media/pricing/dzn-pricing-intelligence-v1.webp",
  "public/media/player-hub/network-events.webp",
  "public/media/server-wars-showdown/server-wars-banner-concept.webp",
]) {
  assert.equal(existsSync(image), true, "Showcase image must exist: " + image);
}

assert.equal(headerSource.includes('label: "Features"'), true);
assert.equal(headerSource.includes('label: "Network"'), true);
assert.equal(headerSource.includes('className="dzn-mobile-quick-nav"'), true);
assert.match(stylesheetSource, /\\.dzn-header-shell \\{[\\s\\S]*?position:\\s*fixed;/, "Desktop side navigation must remain fixed.");
assert.match(stylesheetSource, /@media \\(max-width: 900px\\)[\\s\\S]*?\\.dzn-mobile-quick-nav \\{[\\s\\S]*?position:\\s*fixed;/, "Mobile navigation must remain fixed and reachable.");
assert.match(stylesheetSource, /\\.dzn-feature-locked-action button[\\s\\S]*?cursor:\\s*not-allowed;/, "Locked previews must not look actionable.");
assert.equal(packageSource.includes('"test:dzn-feature-showcase": "tsx scripts/test-dzn-feature-showcase.ts"'), true);

console.log("DZN feature showcase tests passed.");
