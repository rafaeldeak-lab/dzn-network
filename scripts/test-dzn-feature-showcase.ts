import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const entryPageSource = readFileSync("app/page.tsx", "utf8");
const networkPageSource = readFileSync("app/network/page.tsx", "utf8");
const showcaseSource = readFileSync("components/dzn/dzn-feature-showcase.tsx", "utf8");
const artworkSource = readFileSync("components/dzn/dzn-feature-artwork.tsx", "utf8");
const globeSource = readFileSync("components/dzn/dzn-operational-globe.tsx", "utf8");
const headerSource = readFileSync("components/site-header.tsx", "utf8");
const stylesheetSource = readFileSync("app/dzn-navigation.css", "utf8");
const packageSource = readFileSync("package.json", "utf8");

const homeSource = readFileSync("components/dzn/dzn-landing-page.tsx", "utf8");
const homeCss = readFileSync("app/network-home.css", "utf8");
assert.match(entryPageSource, /<DznLandingPage \/>/);
assert.match(networkPageSource, /export \{ default, metadata \} from "\.\.\/page"/);
assert.match(entryPageSource, /canonical: "\/"/);
assert.equal((homeSource.match(/<DznFeatureShowcase /g) ?? []).length, 1);
assert.doesNotMatch(showcaseSource, /<main|<h1|href="\/network"/);
assert.equal((homeSource.match(/<h1 /g) ?? []).length, 1);
assert.equal((homeSource.match(/href="\/leaderboards"/g) ?? []).length, 1);
assert.doesNotMatch(homeSource, /fallbackTopServers|HomepagePreviewUnlock|<BottomCta|<NetworkPulse/);
for (const id of ["feed", "map", "events", "features"]) {
  assert.ok(homeSource.includes('id: "' + id + '", label:'));
}
assert.match(homeSource, /role="tablist"[\s\S]*?aria-selected=\{selected === id\}[\s\S]*?role="tabpanel"/);
assert.match(homeSource, /hashchange[\s\S]*?popstate/);
assert.match(homeSource, /ArrowRight[\s\S]*?ArrowLeft[\s\S]*?Home[\s\S]*?End/);
assert.match(homeCss, /\.dzn-guide-scene \{[^}]*width: 100%/, "Short screens must keep the preview inside its card even at its minimum height.");
assert.match(homeCss, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation: none/);
assert.doesNotMatch(artworkSource, /Pause guided|<Play |<Pause |\scontrols[\s=>]/);
assert.match(showcaseSource, /aria-pressed=\{feature.id === item.id\}/);
assert.equal((showcaseSource.match(/<DznFeatureArtwork /g) ?? []).length, 1, "Mount only the selected animation.");
assert.equal(showcaseSource.includes('href: "/leaderboards"'), true);
assert.equal(showcaseSource.includes('href: "/servers"'), true);
assert.equal(showcaseSource.includes('href: "/player"'), true);
assert.equal(showcaseSource.includes('href: "/events"'), true);
assert.equal(showcaseSource.includes('href: "#stats"'), true);
assert.equal(showcaseSource.includes('href: "/community"'), true);
assert.equal(showcaseSource.includes('href: "/dashboard"'), true);
const artworkPairs = [...showcaseSource.matchAll(/id: "([^"]+)"[\s\S]*?artwork: "([^"]+)"/g)].map((match) => [match[1], match[2]] as const);
assert.equal(artworkPairs.length, 8, "Every showcase feature needs a bespoke visual.");
assert.equal(new Set(artworkPairs.map(([, artwork]) => artwork)).size, artworkPairs.length, "Showcase feature artwork must never be reused.");
for (const [feature, artwork] of artworkPairs) {
  assert.equal(feature, artwork, "Each feature must use art made for its own page: " + feature);
  assert.equal(artworkSource.includes('"'+artwork+'"'), true, "The art renderer must support: " + artwork);
}
assert.match(homeSource, /DznFeatureArtwork[\s\S]*?variant="network"/, "The network entry hero needs its own artwork.");
assert.match(artworkSource, /motionArt:[\s\S]*?dzn-feature-artwork__motion/, "Custom scenes must include animated motion layers.");
assert.match(artworkSource, /variant === "events"[\s\S]*?<FeatureFilm src="\/media\/feature-artwork\/events-bracket\.mp4" poster=\{src\}/, "The events card must use the bracket movie with its own poster.");
assert.match(homeSource, /<DznFeatureShowcase signedIn=\{isLoggedIn\} checking=\{isAuthLoading\}/);
assert.match(showcaseSource, /guestRankings = feature\.id === "leaderboards" && !checking && !signedIn/);
assert.match(showcaseSource, /guestRankings \? \([\s\S]*?rankings-guest\.mp4[\s\S]*?rankings-guest\.webp[\s\S]*?\) : \([\s\S]*?<DznFeatureArtwork/);
assert.match(artworkSource, /variant === "leaderboards"[\s\S]*?<LeaderboardFeaturePreview/);
const rankingsFilm = readFileSync("public/media/feature-artwork/rankings-guest.mp4");
assert.equal(rankingsFilm.toString("ascii", 4, 8), "ftyp");
assert.ok(rankingsFilm.length < 2_000_000, "Keep the guest reel under 2 MB.");
assert.ok(rankingsFilm.indexOf("moov") > 0 && rankingsFilm.indexOf("moov") < rankingsFilm.indexOf("mdat"));
assert.equal(rankingsFilm.includes("soun"), false, "The silent guest preview must not bundle an audio track.");
assert.equal(readFileSync("public/media/feature-artwork/rankings-guest.webp").toString("ascii", 8, 12), "WEBP");
const bracketMovie = readFileSync("public/media/feature-artwork/events-bracket.mp4");
assert.equal(bracketMovie.toString("ascii", 4, 8), "ftyp");
assert.ok(bracketMovie.length < 1_000_000, "Keep the card preview below 1 MB.");
assert.ok(bracketMovie.indexOf("moov") > 0 && bracketMovie.indexOf("moov") < bracketMovie.indexOf("mdat"), "Put MP4 metadata first for quick playback.");
assert.match(artworkSource, /if \(failed \|\| reducedMotion\)[\s\S]*?<Image src=\{poster\}/, "The bracket must remain visible without motion or playback.");
assert.match(artworkSource, /!visible \|\| document.hidden[\s\S]*?video\.pause\(\)[\s\S]*?video\.src = src;[\s\S]*?video\.play\(\)/, "Defer the video until the card is visible.");
assert.match(artworkSource, /variant === "discovery"[\s\S]*?DznOperationalGlobe nodes=\{DISCOVERY_COUNTRY_NODES\} showcase/, "Server discovery must use the animated geographic globe.");
assert.match(artworkSource, /"United States"[\s\S]*?"United Kingdom"[\s\S]*?"Brazil"[\s\S]*?"Japan"[\s\S]*?"Australia"[\s\S]*?"South Africa"/, "The discovery globe must show named country pins.");
assert.match(globeSource, /Math\.PI \* 2 \/ 80/, "The showcase globe must complete a continuous full 360 degree rotation.");
assert.match(globeSource, /route\.lineDistance\.setX\(index, route\.baseDistances\[index\] \+ dashOffset\)/, "Country route dashes must move around the globe.");
assert.match(globeSource, /cloudGroup\.rotation\.y \+= delta \* 0\.035/, "The cloud layer must move independently across the globe.");
assert.match(globeSource, /depthTest: true,[\s\S]*?sizeAttenuation: true/, "Country labels must follow globe depth and scale.");
assert.match(stylesheetSource, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.dzn-feature-artwork__image[\s\S]*?animation:\s*none/, "Artwork must respect reduced-motion preferences.");
assert.equal(showcaseSource.includes('status: "preview"'), true, "In-development items must be explicitly marked as previews.");
assert.match(showcaseSource, /title: "Games Hub rebuild"[\s\S]*?status: "preview"/, "The under-maintenance Games Hub must be shown as a locked development preview.");
assert.equal(showcaseSource.includes("DEVELOPMENT PREVIEW"), true, "Preview cards must be visibly distinguished from live tools.");
assert.match(showcaseSource, /type="button" disabled aria-label=/, "Unfinished feature actions must be disabled and accessible.");
assert.match(showcaseSource, /aria-pressed=\{filter === option\.key\}/, "Feature filters must expose their current state.");
assert.match(showcaseSource, /onClick=\{\(\) => setFilter\(option\.key\)\}/, "Feature filters must be interactive.");
assert.match(showcaseSource, /feature\.status === "live" && destination \?/, "Only live features with real routes may render links.");

for (const route of ["leaderboards", "servers", "player", "events", "dashboard", "games", "community"]) {
  assert.equal(existsSync("app/" + route + "/page.tsx"), true, "The live feature destination must exist: /" + route);
}

for (const image of [
  "public/media/feature-artwork/network-hero.webp",
  "public/media/feature-artwork/leaderboards.webp",
  "public/media/feature-artwork/discovery.webp",
  "public/media/feature-artwork/player-hub.webp",
  "public/media/feature-artwork/events.webp",
  "public/media/feature-artwork/owner-tools.webp",
  "public/media/feature-artwork/network-stats.webp",
  "public/media/feature-artwork/community.webp",
  "public/media/feature-artwork/games-hub.webp",
]) {
  assert.equal(existsSync(image), true, "Showcase image must exist: " + image);
}

assert.equal(headerSource.includes('label: "Features"'), false);
assert.equal(headerSource.split('href: "/", label: "Network"').length - 1, 3);
assert.equal(headerSource.includes('label: "Network"'), true);
assert.equal(headerSource.includes('className="dzn-mobile-quick-nav"'), true);
assert.match(stylesheetSource, /\.dzn-header-shell \{[\s\S]*?position:\s*fixed;/, "Desktop side navigation must remain fixed.");
assert.match(stylesheetSource, /@media \(max-width: 900px\)[\s\S]*?\.dzn-mobile-quick-nav \{[\s\S]*?position:\s*fixed;/, "Mobile navigation must remain fixed and reachable.");
assert.match(stylesheetSource, /\.dzn-feature-locked-action button[\s\S]*?cursor:\s*not-allowed;/, "Locked previews must not look actionable.");
assert.equal(packageSource.includes('"test:dzn-feature-showcase": "tsx scripts/test-dzn-feature-showcase.ts"'), true);

console.log("DZN feature showcase tests passed.");
