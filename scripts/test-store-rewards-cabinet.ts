import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LockerPreview, lockerCategory } from "../components/store/locker-preview";
import { CollectionNavigation } from "../components/vault/collection-navigation";
import sharp from "sharp";

import { getBadgeCabinetArtworkUrl, getBadgeVisualConfig } from "../lib/badges/visuals";

async function main() {
const root = process.cwd();
const cabinetDecoration = path.join(root, "public", "rewards", "cabinet", "player-compass-2d.webp");
assert.equal(existsSync(cabinetDecoration), true, "The Store cabinet decoration should exist.");
assert.equal(statSync(cabinetDecoration).size < 100_000, true, "The Store cabinet decoration should remain compact.");
assert.equal(existsSync(path.join(root, "public", "rewards", "player-compass-2d.png")), false, "An unoptimized source PNG must not ship.");

const cabinet = readFileSync(path.join(root, "components", "store", "rewards-cabinet.tsx"), "utf8");
const collectionStyles = readFileSync(path.join(root, "app", "collections.css"), "utf8");
const globalStyles = readFileSync(path.join(root, "app", "globals.css"), "utf8");
const films = new Set<string>();
function checkAwardFilms(code: string) {
  for (const suffix of ["", "-preview"]) {
    const name = `${code}${suffix}.mp4`;
    const data = readFileSync(path.join(root, "public", "rewards", "motion", name));
    assert.ok(data.length < (suffix ? 700_000 : 2_800_000), `${name} exceeds the award playback budget`);
    const moov = data.indexOf("moov");
    const mdat = data.indexOf("mdat");
    assert.ok(moov > 0 && moov < mdat, `${name} must support fast start`);
    const headers = data.subarray(moov, mdat);
    assert.ok(headers.includes("avc1") && !headers.includes("soun"), `${name} must be silent H.264`);
    const track = headers.indexOf("tkhd");
    assert.ok(track > 0 && headers[track + 4] === 0, name);
    assert.equal(headers.readUInt16BE(track + 80), suffix ? 432 : 1152, name);
    assert.equal(headers.readUInt16BE(track + 84), suffix ? 288 : 768, name);
    films.add(data.subarray(mdat, mdat + 4096).toString("base64"));
  }
}
const liveCabinetAssets = new Set<string>();
for (const code of ["bronze", "silver", "gold", "platinum", "diamond", "legendary", "verified_server", "active_server", "death_dealer", "long_shot_legend", "warlord", "trusted_server", "veteran", "legacy_server", "king_of_dzn", "winter_champion"]) {
  assert.match(cabinet, new RegExp(`\\b${code}\\b`), `Expected live reward code: ${code}`);
  checkAwardFilms(code);
  const visual = getBadgeVisualConfig(code);
  assert.equal(visual.staticIconUrl?.startsWith("/rewards/icons/compact/"), true, `${code} should use the shared reward artwork library.`);
  assert.equal(existsSync(path.join(root, "public", visual.staticIconUrl!.replace(/^\//, ""))), true, `${code} artwork should exist.`);
  const cabinetArtwork = getBadgeCabinetArtworkUrl(code);
  assert.equal(cabinetArtwork?.startsWith("/rewards/cabinet/"), true, `${code} should use a larger Store cabinet artwork variant.`);
  assert.equal(existsSync(path.join(root, "public", cabinetArtwork!.replace(/^\//, ""))), true, `${code} cabinet artwork should exist.`);
  liveCabinetAssets.add(cabinetArtwork!);
}
for (const assetUrl of liveCabinetAssets) {
  const { data, info } = await sharp(path.join(root, "public", assetUrl.replace(/^\//, ""))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const [x, y] of [[0, 0], [info.width - 1, 0], [0, info.height - 1], [info.width - 1, info.height - 1]]) {
    assert.equal(data[(y * info.width + x) * 4 + 3], 0, `${assetUrl} must retain a transparent cabinet background.`);
  }
}
for (const futureOnlyCode of ["community_favourite", "headhunter", "hot_streak", "team_player", "loot_master", "event_champion"]) {
  assert.match(cabinet, new RegExp(`\\b${futureOnlyCode}\\b`), `Expected future reward blueprint: ${futureOnlyCode}`);
}
const allArtwork = new Set(liveCabinetAssets);
for (const code of ["community_favourite", "headhunter", "hot_streak", "team_player", "loot_master", "event_champion"]) {
  checkAwardFilms(code);
  const url = getBadgeCabinetArtworkUrl(code);
  assert.ok(url && existsSync(path.join(root, "public", url)), code);
  allArtwork.add(url);
}
assert.equal(films.size, 44, "All awards need distinct grid and expanded films.");
assert.match(cabinet, /useArtPlayback\(frame, true\)/);
assert.match(cabinet, /expanded \|\| !inspecting/);
assert.match(cabinet, /autoPlay muted loop playsInline/);
assert.equal(allArtwork.size, 22, "Every award should have distinct artwork.");
assert.match(cabinet, /Future award blueprints/);
assert.match(cabinet, /cannot be earned, bought, or assigned today/);
assert.match(cabinet, /No paid competitive advantage/);
assert.match(cabinet, /src=\{cabinetArtwork\}/);
assert.match(cabinet, /dzn-reward-card__art/);
assert.match(cabinet, /dzn-reward-card__copy/);
assert.match(cabinet, /dzn-reward-card__requirement/);
assert.match(cabinet, /loading="lazy"/);
assert.equal(cabinet.includes("<BadgeIcon"), false, "Each reward card must use a single artwork treatment instead of a duplicate thumbnail.");
assert.equal(cabinet.includes("ARTWORK_BY_CODE"), false, "The Store must not maintain a stale duplicate reward artwork map.");
assert.equal(cabinet.includes("/rewards/") && cabinet.includes(".png"), false, "Rewards Cabinet must not reference unoptimized PNG artwork.");
assert.equal(cabinet.includes("fetch("), false, "Rewards Cabinet must not initiate a Store API request or checkout.");
assert.match(globalStyles, /\.dzn-reward-card__art/);
assert.match(globalStyles, /\.dzn-reward-card__art img\s*\{[\s\S]*?transform: none;/);
assert.doesNotMatch(globalStyles, /dznRewardCabinetTurn/);
const rewardArtRule = globalStyles.match(/\.dzn-reward-card__art img\s*\{[^}]*\}/)?.[0] ?? "";
assert.doesNotMatch(rewardArtRule, /rotateY\(/);
assert.match(globalStyles, /prefers-reduced-motion: reduce/);

const storefront = readFileSync(path.join(root, "components", "store", "storefront.tsx"), "utf8");
assert.match(storefront, /import \{ RewardsCabinet \} from "@\/components\/store\/rewards-cabinet"/);
assert.match(storefront, /<RewardsCabinet \/>/);
assert.ok(storefront.indexOf("<RewardsCabinet />") < storefront.indexOf('aria-labelledby="store-products"'), "Rewards Cabinet must appear before the Store catalogue.");

const lockerPreview = readFileSync(path.join(root, "components", "store", "locker-preview.tsx"), "utf8");
const lockerArtwork = path.join(root, "public", "store", "catalogue", "rewards-locker-preview-v1.webp");
assert.equal(existsSync(lockerArtwork), true, "The Store locker preview artwork should exist.");
assert.equal(statSync(lockerArtwork).size < 300_000, true, "The Store locker preview artwork should remain web-friendly.");
assert.match(lockerPreview, /Wildcard calling cards/);
assert.match(lockerPreview, /Profile frame collection/);
assert.match(lockerPreview, /Identity loadout previews/);
assert.match(lockerPreview, /Server showcase treatments/);
assert.match(lockerPreview, /Badge vault previews/);
assert.match(lockerPreview, /Badge artwork/);
assert.match(lockerPreview, /Preview only · no payment/);
assert.match(lockerPreview, /First edition/);
assert.match(lockerPreview, /\{card\.rarity\} · account cosmetic · concept preview/);
assert.match(collectionStyles, /rewards-locker-preview-v1\.webp/);
assert.match(lockerPreview, /role="tablist"/);
assert.match(lockerPreview, /role="tabpanel"/);
assert.equal(lockerPreview.includes("fetch("), false, "The visual Store preview must not start checkout, grants, or Store API activity.");

for (const assetName of ["night-watch-v1.webp", "storm-relay-v1.webp", "outpost-gold-v1.webp", "last-signal-v1.webp"]) {
  const assetPath = path.join(root, "public", "store", "catalogue", "wildcards", assetName);
  assert.equal(existsSync(assetPath), true, `The ${assetName} Wildcard artwork should exist.`);
  assert.equal(statSync(assetPath).size < 250_000, true, `The ${assetName} Wildcard artwork should remain web-friendly.`);
  const metadata = await sharp(assetPath).metadata();
  assert.equal(metadata.width, 1280, `${assetName} should use the intended calling-card width.`);
  assert.equal(metadata.height, 720, `${assetName} should use the intended calling-card height.`);
}

for (const assetName of ["apex-reputation-v1.webp", "warlord-v1.webp", "season-crown-v1.webp", "community-signal-v1.webp"]) {
  const assetPath = path.join(root, "public", "store", "catalogue", "badges", assetName);
  assert.equal(existsSync(assetPath), true, `The ${assetName} 3D badge artwork should exist.`);
  assert.equal(statSync(assetPath).size < 250_000, true, `The ${assetName} 3D badge artwork should remain web-friendly.`);
  const { data, info } = await sharp(assetPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(data[(info.width - 1) * 4 + 3], 0, `${assetName} should retain a transparent badge edge.`);
}

assert.equal(lockerCategory("#locker-preview")?.key, "badges");
assert.equal(lockerCategory("#rewards"), undefined);
assert.equal(lockerCategory("#locker-unknown"), undefined);
for (const [category, count] of Object.entries({ badges: 4, frames: 6, wildcards: 4, identity: 2, showcase: 3 })) {
  const selected = lockerCategory(`#locker-${category}`);
  assert.ok(selected);
  const html = renderToStaticMarkup(createElement(LockerPreview, { selected }));
  assert.doesNotMatch(html, /dzn-art-orbit/, "Locker previews must not add a rotating ring over the artwork.");
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1);
  assert.equal((html.match(/aria-haspopup="dialog"/g) ?? []).length, count);
  assert.doesNotMatch(html, /Buy with Stripe|Add to showcase|Claim free/);
}
for (const current of ["player", "server", "store", "rewards", "locker"] as const) {
  const html = renderToStaticMarkup(createElement(CollectionNavigation, { current }));
  assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1);
  assert.equal((html.match(/href="/g) ?? []).length, 5);
  assert.match(html, /Crates/);
  assert.ok(html.includes(current === "player" || current === "server" ? 'href="#crates"' : 'href="/player/cabinet#crates"'));
}
assert.match(collectionStyles, /@media \(prefers-reduced-motion: reduce\)/);
assert.match(collectionStyles, /mask: var\(--cutout\)/);
assert.doesNotMatch(collectionStyles, /repeating-radial-gradient|dznPing/);
assert.match(storefront, /hidden=\{section !== "store"\}/);
const page = readFileSync(path.join(root, "app", "store", "page.tsx"), "utf8");
assert.match(page, /Reward collections, cosmetics, and fair competition/);

console.log("Store Rewards Cabinet checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
