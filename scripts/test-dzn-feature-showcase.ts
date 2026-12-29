import { currentServer, hostingLocation, type MapServer } from "../lib/server-map";
import { currentSummary, summarize, directoryPage } from "../lib/server-map-directory";
import { layoutPins } from "../components/dzn/earth-overlay";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { anchors, arc, camera, cities, paths, project, radians, surface, wrap } from '../components/dzn/earth-geography';

const entryPageSource = readFileSync("app/page.tsx", "utf8");
const networkPageSource = readFileSync("app/network/page.tsx", "utf8");
const showcaseSource = readFileSync("components/dzn/dzn-feature-showcase.tsx", "utf8");
const artworkSource = readFileSync("components/dzn/dzn-feature-artwork.tsx", "utf8");
const globeSource = readFileSync("components/dzn/discovery-earth.tsx", "utf8");
const overlaySource = readFileSync('components/dzn/earth-overlay.ts', 'utf8');
const rendererSource = readFileSync('components/dzn/earth-renderer.ts', 'utf8');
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
assert.match(artworkSource, /variant === "network" \? \(\s*<FeatureFilm\s+src="\/media\/feature-artwork\/network-hero\.mp4"\s+hdSrc="\/media\/feature-artwork\/network-hero-hd\.mp4"\s+poster=\{src\}[\s\S]*?fit="cover"/);
assert.match(artworkSource, /fit="cover"\s+posterOnSaveData/);
assert.match(artworkSource, /posterOnSaveData && connection\?\.saveData[\s\S]*?video\.pause\(\)/);
for (const [name, budget] of [["network-hero.mp4", 650_000], ["network-hero-hd.mp4", 2_300_000]] as const) {
  const film = readFileSync("public/media/feature-artwork/" + name);
  assert.equal(film.toString("ascii", 4, 8), "ftyp");
  assert.ok(film.length < budget, name + " exceeds its download budget");
  assert.ok(film.indexOf("moov") > 0 && film.indexOf("moov") < film.indexOf("mdat"), "Keep the map ready for streaming.");
  assert.equal(film.includes("soun"), false, "The homepage map must be silent.");
}
assert.match(artworkSource, /motionArt:[\s\S]*?dzn-feature-artwork__motion/, "Custom scenes must include animated motion layers.");
assert.match(artworkSource, /variant === "events"[\s\S]*?<FeatureFilm src="\/media\/feature-artwork\/events-bracket\.mp4" poster=\{src\}/, "The events card must use the bracket movie with its own poster.");
assert.match(homeSource, /<DznFeatureShowcase signedIn=\{isLoggedIn\} checking=\{isAuthLoading\}/);
assert.match(showcaseSource, /const rankings = feature\.id === "leaderboards";/, "Rankings must use the same film regardless of sign-in status.");
assert.match(showcaseSource, /rankings \? \([\s\S]*?rankings-guest\.mp4[\s\S]*?rankings-guest\.webp[\s\S]*?\) : \([\s\S]*?<DznFeatureArtwork/);
assert.match(artworkSource, /variant === "leaderboards"[\s\S]*?<LeaderboardFeaturePreview/);
const rankingsFilm = readFileSync("public/media/feature-artwork/rankings-guest.mp4");
assert.equal(rankingsFilm.toString("ascii", 4, 8), "ftyp");
assert.ok(rankingsFilm.length < 2_000_000, "Keep the guest reel under 2 MB.");
assert.ok(rankingsFilm.indexOf("moov") > 0 && rankingsFilm.indexOf("moov") < rankingsFilm.indexOf("mdat"));
assert.equal(rankingsFilm.includes("soun"), false, "The silent guest preview must not bundle an audio track.");
assert.match(showcaseSource, /hdSrc="\/media\/feature-artwork\/rankings-guest-hd\.mp4"/);
assert.match(artworkSource, /connection\?\.saveData[\s\S]*?effectiveType[\s\S]*?!limited && !retryStandard \? hdSrc : baseSrc/);
assert.match(artworkSource, /src !== baseSrc\) setRetryStandard\(true\)/);

// The examples are recordings of the real screens with fictional data.
// Keep both viewport versions local and bounded so previews cannot load a
// third-party video or unexpectedly download a large file.
for (const name of ["player-hub", "owner-tools", "network-stats", "community", "games-hub"]) {
  for (const suffix of ["-tour.webm", "-tour-mobile.webm"]) {
    const relative = "/media/feature-artwork/" + name + suffix;
    assert.ok(artworkSource.includes(relative), "Missing feature tour: " + relative);
    const film = readFileSync("public" + relative);
    assert.deepEqual([...film.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], "Feature tour must be WebM: " + relative);
    assert.ok(film.length < 1_200_000, "Feature tour exceeds its download budget: " + relative);
  }
}
assert.match(showcaseSource, /Screen tour · example data/, "Fictional accounts and values must be labelled.");
const rankingsHD = readFileSync("public/media/feature-artwork/rankings-guest-hd.mp4");
assert.equal(rankingsHD.toString("ascii", 4, 8), "ftyp");
assert.ok(rankingsHD.length < 12_000_000, "Keep HD playback under 12 MB.");
assert.ok(rankingsHD.indexOf("moov") > 0 && rankingsHD.indexOf("moov") < rankingsHD.indexOf("mdat"));
assert.equal(rankingsHD.includes("soun"), false);
// Read the AVC visual sample entry in stsd, skipping the file compatibility brands.
const avc = rankingsHD.indexOf("avc1", rankingsHD.indexOf("stsd"));
assert.ok(avc > 0 && avc < rankingsHD.indexOf("mdat"));
assert.deepEqual([rankingsHD.readUInt16BE(avc + 28), rankingsHD.readUInt16BE(avc + 30)], [1920, 1012]);
const rankingsPoster = readFileSync("public/media/feature-artwork/rankings-guest.webp");
assert.equal(rankingsPoster.toString("ascii", 8, 16), "WEBPVP8 ");
assert.deepEqual([rankingsPoster.readUInt16LE(26), rankingsPoster.readUInt16LE(28)], [1920, 1012]);
assert.ok(rankingsPoster.length < 300_000);
const bracketMovie = readFileSync("public/media/feature-artwork/events-bracket.mp4");
assert.equal(bracketMovie.toString("ascii", 4, 8), "ftyp");
assert.ok(bracketMovie.length < 1_000_000, "Keep the card preview below 1 MB.");
assert.ok(bracketMovie.indexOf("moov") > 0 && bracketMovie.indexOf("moov") < bracketMovie.indexOf("mdat"), "Put MP4 metadata first for quick playback.");
assert.match(artworkSource, /if \(failed \|\| reducedMotion\)[\s\S]*?<Image src=\{poster\}/, "The bracket must remain visible without motion or playback.");
assert.match(artworkSource, /!visible \|\| document.hidden[\s\S]*?video\.pause\(\)[\s\S]*?video\.src = src;[\s\S]*?video\.play\(\)/, "Defer the video until the card is visible.");
assert.match(artworkSource, /variant === "discovery"[\s\S]*?<DiscoveryEarth \/>/);
assert.doesNotMatch(artworkSource, /DISCOVERY_COUNTRY_NODES/);
assert.doesNotMatch(globeSource, /fetch\(|\/api\/|DznOperationalGlobe/, "Only the public map hook may load data for the globe.");
assert.match(globeSource, /Math\.PI \* 2 \/ 80/, "Continuous 360-degree orbit.");
assert.match(globeSource, /prefers-reduced-motion: reduce/);
assert.match(globeSource, /IntersectionObserver/);
assert.match(globeSource, /webglcontextlost/);
assert.match(globeSource, /flatMap\(ctx, day/);
assert.match(globeSource, /time \* \.0025/, "The clouds drift independently.");
assert.match(overlaySource, /lineDashOffset = -time/, "The routes animate as the globe turns.");
assert.match(overlaySource, /const hidden = z <[\s\S]*?pin\.hidden = hidden/, "Only front-facing markers can be selected.");
assert.match(overlaySource, /!labels\.some/, "Avoid overlapping city labels.");
assert.match(rendererSource, /atan\(world\.y, world\.x\)/);
assert.match(rendererSource, /textureGrad/, "Preserve detail across the longitude seam.");

assert.deepEqual(cities.map(c => c.name), [
  "Frankfurt", "London", "Los Angeles", "Miami", "New York", "S\u00e3o Paulo", "Singapore", "Sydney", "Tokyo",
]);
assert.match(homeSource, /function LiveMapPanel[\s\S]*?<NetworkPreview id="discovery"/);
assert.doesNotMatch(showcaseSource, /Sign in to see linked servers on the map/);
assert.equal(hostingLocation("geoip-consensus", "UK", "London"), "London");
assert.equal(hostingLocation("ipwhois", "US", "New York City"), "New York");
assert.equal(hostingLocation("nitrado-rental-country", "GB", "London"), "United Kingdom");
assert.equal(hostingLocation("ipapi", "Brazil", "London"), "Brazil");
assert.equal(hostingLocation("geoip-unavailable", "192.0.2.2", "London"), null);
assert.equal(hostingLocation("geoip-consensus", null, null), null);
const live: MapServer = { slug: "sample", name: "Sample", location: "London", pro: true,
  state: "Online", players: 3, capacity: 10, map: "Chernarus", mode: "PvP", platform: "Xbox", statusUntil: 200, playersUntil: 100 };
assert.equal(currentServer(live, 110).players, null);
assert.equal(currentServer(live, 110).state, "Online");
assert.equal(currentServer(live, 201).state, "Unconfirmed");
assert.equal(currentServer(live, 201).players, null);
const sample = { ...live, playersUntil: 3000, statusUntil: 5000 };
const grouped = summarize([sample, { ...sample, slug: "second", location: "Frankfurt" }], 0);
const { groups } = currentSummary(grouped, 10);
const projected = (x: number, z = 1) => ({ x, y: 0, z });
assert.equal(layoutPins([projected(0), projected(12)], 360, 350, -1, groups)[0].counts.total, 2);
assert.equal(layoutPins([projected(0), projected(50)], 360, 350, -1, groups).length, 1, "Large rings must not overlap.");
assert.equal(layoutPins([projected(0), projected(90)], 360, 350, -1, groups).length, 2);
assert.equal(layoutPins([projected(0), projected(1, -1)], 360, 350, -1, groups)[0].counts.total, 1);
assert.deepEqual(currentSummary(grouped, 3000).totals, { total:2, pro:2, online:2, offline:0, players:0, unknownPlayers:2 });
assert.deepEqual(currentSummary(grouped, 5000).totals, { total:2, pro:2, online:0, offline:0, players:0, unknownPlayers:0 });
const entries: MapServer[] = [{ ...sample, slug: "stopped", state: "Offline", players:null }, { ...sample, slug: "starter", pro:false }, sample];
assert.deepEqual(directoryPage(entries, new URLSearchParams(), 1000).servers.map(s => s.slug), ["sample", "starter", "stopped"]);
assert.deepEqual(directoryPage(entries, new URLSearchParams("state=Offline&pro=1"), 1000).servers.map(s => s.slug), ["stopped"]);
assert.equal(directoryPage(entries, new URLSearchParams("state=Unconfirmed"), 5100).total, 3);

const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8);
const countries = new Set<string>(cities.map((city) => city.country));
for (const country of ["United States", "United Kingdom", "Brazil", "Japan", "Australia", "Germany", "Singapore"]) {
  assert.ok(countries.has(country));
}
assert.equal(new Set(cities.map((city) => city.name)).size, cities.length);
assert.deepEqual(cities.find((c) => c.name === "London"), { name: "London", country: "United Kingdom", lat: 51.501941, lon: -0.118668 });
for (const city of cities) {
  assert.ok(Math.abs(city.lat) <= 90 && Math.abs(city.lon) <= 180);
  const centered = project(surface(city), camera(city));
  close(centered.x, 0);
  close(centered.y, 0);
  close(centered.z, 1);
  // Invert the pin projection the way the day, cloud and light textures do.
  for (const lon of [-179, -90, 0, 90, 179]) {
    const basis = camera({ lon, lat: 27 });
    const point = project(surface(city), basis);
    if (point.z <= 0) continue;
    const world = (axis: "x" | "y" | "z") => point.x * basis.east[axis] - point.y * basis.north[axis] +
      Math.sqrt(Math.max(0, 1 - point.x ** 2 - point.y ** 2)) * basis.forward[axis];
    close(Math.atan2(world("y"), world("x")) / radians, city.lon);
    close(Math.asin(world("z")) / radians, city.lat);
  }
}
const equator = camera({ lat: 0, lon: 0 });
close(project(surface({ lat: 0, lon: 90 }), equator).x, 1);
close(project(surface({ lat: 90, lon: 0 }), equator).y, -1);
close(project(surface({ lat: 0, lon: 180 }), equator).z, -1);
close(wrap(-358), 2);
const pacific = arc(surface({ lat: 0, lon: 179 }), surface({ lat: 0, lon: -179 }), .5);
assert.ok(pacific.x < -1 && Math.abs(pacific.y) < 1e-8, "Cross the date line along the shortest arc.");
for (const path of paths) {
  for (const end of [path[0], path[path.length - 1]]) {
    assert.ok(anchors.some((a) => Math.hypot(a.x - end.x, a.y - end.y, a.z - end.z) < 1e-8), "Every arc ends on a landmark.");
  }
}
let bytes = 0;
for (const [layer, width] of [["day", 4096], ["clouds", 2048], ["lights", 3600]] as const) {
  const image = readFileSync("public/media/earth/" + layer + ".webp");
  assert.equal(image.toString("ascii", 8, 16), "WEBPVP8 ");
  assert.equal(image.readUInt16LE(26) & 0x3fff, width);
  assert.equal(image.readUInt16LE(28) & 0x3fff, width / 2);
  bytes += image.length;
}
assert.ok(bytes < 1_500_000, "Keep all three local texture downloads under 1.5 MB combined.");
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
