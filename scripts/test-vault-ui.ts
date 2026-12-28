import { isProtectedAppPagePath } from "../functions/_middleware";
import { fittingKit, fittingSamples, sampleCrate, tryReward } from "../lib/fitting-room";
import { weaponSkin } from "../lib/armoury";
import { editions, crateTiers, tierPool } from "../lib/crate-editions";
import { supplyCases } from "../lib/vault-supplies";
import { benchSlots, gearSlot, gearSlots, streakGear } from "../lib/survivor";
import { cardProgress, cardStyle, compareScores, defaultCard, parsePlayer, scores } from "../lib/player-card";
import { modelNames, isModel, weaponModels } from "../lib/weapon-models";
import { byRarity, displayOutfit, projectSurvivor, starter } from "../lib/survivor";
import { supplies, supplyResetAt } from "../lib/vault-supplies";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { armbandCell, frameTile, SupplyArt } from "../components/vault/supply-art";
import { frameTiles } from "../components/vault/motion/frames";
import { FlatKit } from "../components/vault/survivor";
import { looseReward, requiredModels, rewardAsset, rig } from "../components/vault/tide-rig";
import { bindReactions } from "../components/vault/tide-effects";
import { reactiveFinish } from "../components/vault/reactive-finish";
import * as T from "three";
import sharp from "sharp";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  VAULT_CATALOG, emptyVaultSlots, legacySupporterCatalog,
  type VaultCabinetResponse, type VaultOwnedItem, type VaultShowcase,
} from "../lib/vault";
import {
  addVaultItem, draftFromShowcase, featureVaultItem, isVaultDraftChanged, mergeVaultOwnershipRefresh,
  ownedShowcaseProjection, removeVaultItem,
} from "../components/vault/vault-state";

assert.equal(isProtectedAppPagePath("/player/compare"), true);
assert.deepEqual(benchSlots, ["weapon", "attachment", "light", "benchFrame", "benchBackdrop"]);
const assets = new Set(readdirSync("public/vault/tide/"));
const samples = fittingSamples();
const previewById = new Map(samples.map(({ id, catalog }) => [id, catalog]));
for (const item of [...supplies, ...editions]) {
  const asset = rewardAsset(item);
  assert.equal(!!asset, item.kind !== "card" && item.kind !== "frame", item.id);
  if (asset && asset !== "armband" && !asset.startsWith("badge-")) {
    assert.ok(assets.has(asset + ".glb"), item.id + " is missing its reveal model");
  }
  const equipped = projectSurvivor(tryReward(item), previewById);
  assert.equal(equipped[gearSlot(item)!]?.id, item.id, "Cannot try " + item.id);
  if (item.kind === "weapon") {
    const fx = reactiveFinish(equipped.weapon);
    assert.equal(!!fx?.signature, item.rarity === "mythic");
    assert.equal(!!fx, item.rarity === "mythic" || item.rarity === "epic");
  }
}
// Exercise the same loose socket geometry as a real opening, without a GPU.
for (const item of [...supplies, ...tierPool(crateTiers[2]).slice(0, 36)]) {
  const asset = rewardAsset(item);
  if (!asset) continue;
  const base = new T.Group();
  base.add(new T.Mesh(new T.BoxGeometry(1, 0.6, 0.2), new T.MeshStandardMaterial()));
  const reward = looseReward(new Map([[asset, base]]), item);
  const bounds = new T.Box3().setFromObject(reward);
  assert.ok(bounds.getCenter(new T.Vector3()).length() < 1e-6);
  assert.ok(Math.abs(Math.max(...bounds.getSize(new T.Vector3()).toArray()) - 1) < 1e-6);
  reward.traverse(part => {
    if (part.userData.finishItem) assert.equal(part.userData.finishItem.id, item.id);
  });
  const skin = weaponSkin(item);
  const animate = bindReactions(reward, undefined, skin?.texture ? new T.Texture() : undefined);
  const jewel = reward.getObjectByName("dzn-inspect-jewel");
  assert.equal(!!jewel, skin?.series === "mythic");
  if (jewel) {
    animate?.(2.5, false);
    const rest = jewel.rotation.z;
    animate?.(2.51, true);
    assert.ok(jewel.rotation.z - rest > 0.3);
  }
  assert.equal(!!animate, !!reactiveFinish(item), item.id);
  animate?.(1.2, true);
  assert.equal(base.children.length, 1);
}
assert.equal(rewardAsset({ ...supplies[0], id: "unknown" }), undefined);
assert.equal(bindReactions(new T.Group()), undefined);
assert.equal(reactiveFinish(projectSurvivor(fittingKit("ashfall"), new Map()).weapon), undefined);
for (const box of [...supplyCases, ...crateTiers]) {
  const pool = "key" in box ? tierPool(box) : supplies.filter(item => item.id.startsWith("supply-" + box.id + "-"));
  const count = pool.length;
  for (const sample of [0, .49, .5, .999]) {
    const draw = sampleCrate(box, () => sample);
    assert.equal(draw.length, box.id === "mythic" && sample < .5 ? 4 : 3);
    assert.equal(new Set(draw).size, draw.length);
    assert.ok(draw.every(item => pool.some(known => known.id === item.id)));
    assert.equal(pool.length, count);
  }
}
assert.equal(previewById.size, samples.length);
assert.ok(samples.every(item => item.id.startsWith("fit:")));
for (const item of [...supplies, ...editions, ...streakGear]) {
  assert.equal(previewById.get("fit:" + item.id), item);
}
for (const box of supplyCases) {
  const kit = fittingKit(box.id);
  const projected = projectSurvivor(kit, previewById);
  const original = requiredModels(projected, true);
  assert.ok(original.length > 0);
  assert.equal(projected.weapon?.name, box.names[0]);
  assert.ok(projected.backdrop?.artUrl && projected.helmet && projected.vest && projected.frame);
  assert.ok(projected.benchBackdrop?.artUrl && projected.benchFrame);
  assert.equal(reactiveFinish(projected.weapon)?.signature, box.id);
  for(const slot of ["helmet", "vest", "attachment", "light", "eyes"] as const){
    if(projected[slot]) assert.ok(reactiveFinish(projected[slot])?.power);
  }
  for (const model of [undefined,...Object.keys(weaponModels[box.id])]) {
    const assembly = new T.Group(), host = new T.Group();
    host.userData.finishItem = projected.weapon;
    host.add(new T.Mesh(new T.BoxGeometry(1,.25,.2),new T.MeshStandardMaterial()));
    assembly.add(host);
    const bounds = new T.Box3().setFromObject(assembly);
    const animate = bindReactions(assembly, isModel(model) ? model : undefined);
    assert.ok(animate);
    const lights = assembly.children.filter(node=>node.name==="relic-light");
    assert.ok(lights.length>=2);
    assert.ok(bounds.equals(new T.Box3().setFromObject(assembly)), "Emissions must not alter camera framing");
    const shader = (lights[0] as T.Mesh<T.BufferGeometry,T.ShaderMaterial>).material;
    animate(2.8,false);
    assert.equal(shader.uniforms.time.value,2.8);
    assert.ok(shader.uniforms.charge.value < .5);
    animate(2.81,true);
    assert.equal(shader.uniforms.charge.value,1);
    const beams = lights.filter(light => light instanceof T.Mesh && light.material.uniforms.startPoint);
    assert.equal(beams.length, model==="hydra" ? 3 : box.id==="rescue" ? 0 : box.id==="quarantine" || model==="furnace" ? 2 : 1);
  }
  for (const key of Object.keys(modelNames)) {
    assert.ok(isModel(key));
    const current = displayOutfit(projectSurvivor({ ...kit, weaponModel:key, showcase:"weapon" }, previewById));
    assert.equal(current.weaponModel, Object.hasOwn(weaponModels[box.id], key) ? key : undefined);
    const expected = original.map(id => current.weaponModel === "sunspike" && id === "permafrost" ? "sunspike"
      : current.weaponModel === "nightfall" && id === "firewatch" ? "nightfall" : id);
    assert.deepEqual(requiredModels(current, true), expected, key + " must retain fitted parts and use the right master");
    if (current.weaponModel === "sunspike" || current.weaponModel === "nightfall") {
      assert.ok(assets.has(current.weaponModel + ".glb"));
    }
    assert.equal(current.helmet, null);
    assert.equal(current.frame, null);
    assert.equal(current.benchFrame?.name, box.names[3]);
    assert.equal(current.benchBackdrop, projected.benchBackdrop);
    const markup = renderToStaticMarkup(createElement(FlatKit, {outfit: current, bench:true}));
    assert.match(markup, /tide-print/);
    assert.ok(markup.includes('data-source="'+box.id+'"'));
    assert.doesNotMatch(markup, /survivor-body/);
  }
  for (const slot of gearSlots) if (kit[slot]) assert.ok(projected[slot], box.id + " " + slot);
}
assert.equal(Object.keys(modelNames).length, 22);
assert.deepEqual([...new Set(samples.map(it => it.catalog).sort(byRarity).map(it => it.rarity))],
  ["mythic", "legendary", "epic", "rare", "origin"]);
assert.equal(isProtectedAppPagePath("/survivor-cards"), false);
assert.match(readFileSync("components/player/player-matchup.tsx", "utf8"), /const path = "\/survivor-cards"/);
assert.match(readFileSync("components/player/public-player-profile.tsx", "utf8"), /\/survivor-cards\?a=/);
const prefs = { ...defaultCard, share: true };
const styled = { slots: { ...emptyVaultSlots(), card: prefs }, version: 1, published: true, updatedAt: null };
const styleDraft = draftFromShowcase(styled);
assert.equal(isVaultDraftChanged(styleDraft, styled), false);
styleDraft.slots.card!.share = false;
assert.equal(prefs.share, true);
assert.equal(isVaultDraftChanged(styleDraft, styled), true);
assert.deepEqual(cardStyle({ ...prefs, finish: "aurora" }, 11), { finish: "glacier", tracker: "kills" });
assert.equal(cardStyle({ ...prefs, finish: "aurora" }, 12).finish, "aurora");
assert.equal(parsePlayer(" https://dayz-network.com/players/track-12?utm_source=chat "), "track-12");
assert.equal(parsePlayer("@Coast-12"), "coast-12");
for (const bad of ["me", "../owner", "a--b", "https://other.test/players/real", "abc#123", "a".repeat(49)]) {
  assert.equal(parsePlayer(bad), null);
}
const row = { linked_public_servers: 1, kills: 4, deaths: 3, longest_kill_distance: 122.2 };
const rank = scores(row, { xp: 0, earned: 9, elite: 2 });
assert.equal(rank.ratio, 1.33);
assert.equal(scores({ ...row, deaths: 0 }, null).ratio, null);
assert.equal(scores({ ...row, linked_public_servers: 0 }, null).kills, null);
assert.equal(compareScores(rank, scores(null, null), "xp"), null);
assert.equal(compareScores(rank, scores({ ...row, longest_kill_distance: 122.4 }, null), "distance")?.winner, "draw");
assert.deepEqual(compareScores(rank, scores({ ...row, kills: 3 }, null), "kills"), { winner: "left", gap: 1 });
assert.deepEqual(compareScores(rank, scores(null, { xp: 25, earned: 5, elite: 0 }), "xp"), { winner: "right", gap: 25 });
const earned: VaultOwnedItem = { id: "grant:1", source: "earned", acquiredAt: "", catalog: {
  ...VAULT_CATALOG[0], availability: "earned", rarity: "mythic",
} };
assert.deepEqual(cardProgress([earned, earned, { ...earned, source: "purchase", catalog: { ...earned.catalog, id: "shop" } },
  { ...earned, source: "welcome", catalog: { ...earned.catalog, id: "free" } }], 25), { xp: 25, earned: 1, elite: 1 });

const survivorStyles = readFileSync("app/survivor.css", "utf8");
const fallback = projectSurvivor({
  ...starter(), weapon: "supply-whiteout-weapon", eyes: "supply-quarantine-attachment",
  attachment: "supply-rescue-attachment", light: "supply-ashfall-attachment",
}, new Map(supplies.map(item => [item.id, item])));
const fallbackBody = renderToStaticMarkup(createElement(FlatKit, { outfit: fallback, bench: false }));
assert.ok(fallbackBody.includes("survivor-tool survivor-eyes"));
for (const part of ["attachment","light"]) assert.ok(fallbackBody.includes('data-socket="'+part+'"'));
assert.equal(fallbackBody.match(/tide-mounted/g)?.length, 2, "Render each part once, mounted on the sling");
const fallbackBench = renderToStaticMarkup(createElement(FlatKit, { outfit: fallback, bench: true }));
assert.match(fallbackBench, /Redline/);
assert.match(fallbackBench, /Wick/);
assert.equal(fallbackBench.match(/tide-mounted/g)?.length, 2);
assert.doesNotMatch(fallbackBench, /Night Shift/);
const bodies = survivorStyles.match(/\.survivor-body\s*\{[^}]*\}/g) ?? [];
assert.ok(bodies.length);
for (const body of bodies) {
  assert.doesNotMatch(body, /\bcqh\b|\dcqh/, "A saved survivor can have a zero container query height.");
}
const dressed = { slots: { ...emptyVaultSlots(), survivor: starter() }, version: 1, published: false, updatedAt: null };
const oldBuild = { ...starter(), backdrop: "grant:scene", benchBackdrop: "grant:old", benchFrame: "grant:rim" };
const previous: VaultShowcase = { ...dressed, slots: { ...dressed.slots, survivor: oldBuild } };
const currentDraft = draftFromShowcase(previous);
assert.deepEqual({ ...currentDraft.slots.survivor }, oldBuild);
assert.equal(isVaultDraftChanged(currentDraft, previous), false);
currentDraft.slots.survivor!.benchBackdrop = null;
assert.equal(oldBuild.benchBackdrop, "grant:old");
assert.equal(isVaultDraftChanged(currentDraft, previous), true);
const kitDraft = draftFromShowcase(dressed);
assert.equal(isVaultDraftChanged(kitDraft, dressed), false);
kitDraft.slots.survivor!.base = "scout";
assert.equal(isVaultDraftChanged(kitDraft, dressed), true);
assert.equal(removeVaultItem(kitDraft.slots, "grant:sample").survivor?.base, "scout");
assert.equal(ownedShowcaseProjection([], kitDraft.slots).survivor?.base, "scout");
const card = VAULT_CATALOG.find((item) => item.id === "void-revenant-origin")!;
const scene = VAULT_CATALOG.find((item) => item.id === "nebula-chamber")!;
for (const [finish, count] of [["wildfire",3], ["phantom",6], ["aurora",12]] as const) {
  assert.equal(cardStyle({ ...prefs, finish }, count-1).finish, "glacier");
  assert.equal(cardStyle({ ...prefs, finish }, count).finish, finish);
}
const welcome: VaultOwnedItem = { id:"grant:welcome", catalog:scene, acquiredAt:"", source:"welcome" };
assert.equal(cardStyle({ ...prefs, finish:"phantom" }, 0, [welcome]).finish, "phantom");
assert.equal(cardStyle({ ...prefs, finish:"phantom" }, 0, [{ ...welcome, source:"purchase" }]).finish, "glacier");
assert.equal(scene.artUrl, "/vault/scenes/nebula-chamber-v1.png", "The welcome scene must use its curated packaged artwork.");
const items: VaultOwnedItem[] = Array.from({ length: 6 }, (_, index) => ({
  id: `grant:owned-${index}`, catalog: { ...card, id: `catalog-${index}`, name: `Collectible ${index}` },
  acquiredAt: "2026-10-31T00:00:00Z", source: "welcome",
}));
const ownedScene: VaultOwnedItem = { id: "grant:scene-1", catalog: scene, acquiredAt: "2026-10-31T00:00:00Z", source: "welcome" };

const saved: VaultShowcase = { version: 4, published: false, slots: emptyVaultSlots(), updatedAt: null };
const draft = draftFromShowcase(saved);
draft.slots.hero = items[0].id;
assert.equal(saved.slots.hero, null, "Draft changes must never mutate the last saved snapshot.");
assert.equal(isVaultDraftChanged(draft, saved), true);
assert.equal(ownedShowcaseProjection(items, saved.slots).slots.hero, null, "Saved preview must remain unchanged while a draft is edited.");

const cabinet: VaultCabinetResponse = {
  ok: true, scope: "player", displayName: "Player", items: [items[0]], showcase: saved,
  welcomeAvailable: true, purchaseSource: "ready", publicProfileEnabled: true, publicProfilePath: "/players/player",
};
const claimed: VaultCabinetResponse = {
  ...cabinet, items: [...items, ownedScene], welcomeAvailable: false,
  showcase: { ...saved, version: 5, published: true, slots: { ...emptyVaultSlots(), hero: items[1].id } },
};
const refreshed = mergeVaultOwnershipRefresh(cabinet, claimed);
assert.equal(refreshed.items.length, 7, "Claiming must refresh the actual owned collection.");
assert.equal(refreshed.welcomeAvailable, false);
assert.equal(refreshed.showcase.version, 4, "A claim must not advance the version behind an existing draft and bypass save conflict detection.");
assert.deepEqual(refreshed.showcase, saved, "A claim must preserve the last reviewed saved showcase.");
assert.equal(draft.slots.hero, items[0].id, "A concurrent ownership refresh must preserve the local draft.");
assert.equal(claimed.showcase.version, 5, "The response must remain immutable so the caller can detect a concurrent save.");

let slots = emptyVaultSlots();
for (const item of items.slice(0, 5)) slots = addVaultItem(slots, item)!;
assert.equal(slots.hero, items[0].id, "Slots must store the backend-owned item ID, not the catalogue ID.");
assert.deepEqual(slots.supporting, items.slice(1, 5).map((item) => item.id));
assert.equal(addVaultItem(slots, items[5]), null, "A sixth collectible cannot occupy the scene position.");
assert.deepEqual(addVaultItem(slots, items[0]), slots, "Repeated selection must not create duplicates.");

const withScene = addVaultItem(slots, ownedScene)!;
assert.equal(withScene.scene, ownedScene.id);
assert.equal(withScene.hero, slots.hero);
assert.deepEqual(withScene.supporting, slots.supporting, "A scene must not displace a collectible.");
assert.equal(featureVaultItem(withScene, ownedScene), null, "Scenes cannot be featured as collectible cards.");

const featured = featureVaultItem(withScene, items[2])!;
assert.equal(featured.hero, items[2].id);
assert.equal(featured.supporting[1], items[0].id, "Featuring a displayed item swaps the previous hero into its position.");
assert.equal(new Set([featured.hero, ...featured.supporting]).size, 5);
assert.equal(featureVaultItem(featured, items[5]), null, "Featuring an extra unselected item must respect capacity.");
assert.deepEqual(slots.supporting, items.slice(1, 5).map((item) => item.id), "State transitions must not mutate input snapshots.");

const removed = removeVaultItem(featured, items[2].id);
assert.equal(removed.hero, null);
assert.equal(removed.scene, ownedScene.id);
assert.equal(items.length, 6, "Removing an item from display must not remove ownership.");

const projection = ownedShowcaseProjection([...items, ownedScene], featured);
assert.equal(projection.slots.hero?.id, items[2].catalog.id);
assert.equal(projection.slots.scene?.id, scene.id);
assert.equal(JSON.stringify(projection).includes("grant:"), false, "Public presentation must not contain private grant IDs.");
assert.equal(JSON.stringify(projection).includes("acquiredAt"), false, "Public presentation must not copy private ownership metadata.");
assert.equal(JSON.stringify(projection).includes('"source"'), false, "Public presentation must not reveal acquisition sources.");

const missingOwnership = ownedShowcaseProjection([ownedScene], featured);
assert.equal(missingOwnership.slots.hero, null, "Revoked or unverifiable items cannot appear in the owner saved preview.");
assert.deepEqual(missingOwnership.slots.supporting, [null, null, null, null]);
const wrongKinds = ownedShowcaseProjection([...items, ownedScene], { hero: ownedScene.id, supporting: [null, null, null, null], scene: items[0].id });
assert.equal(wrongKinds.slots.hero, null);
assert.equal(wrongKinds.slots.scene, null);

const duplicateEdition = { ...items[0], id: "store:another-owned-copy" };
const distinctOwnedCopies = ownedShowcaseProjection([items[0], duplicateEdition], {
  ...emptyVaultSlots(), supporting: [items[0].id, duplicateEdition.id, null, null],
});
assert.deepEqual(distinctOwnedCopies.slots.supporting.slice(0, 2), [card.id, card.id].map(() => items[0].catalog), "Two independently owned copies must keep their separate showcase positions even when their public catalogue IDs match.");

const legacy = legacySupporterCatalog("existing-supporter", "Original Supporter");
assert.equal(legacy.artIndex, null, "Existing supporter purchases must not be assigned unrelated new art.");
assert.equal(legacy.availability, "legacy");

const publicComponent = readFileSync("components/vault/public-vault-showcase.tsx", "utf8");
assert.doesNotMatch(publicComponent, /["'`]\/api\/(?:player\/|servers\/)/, "Public showcases must never request a private cabinet endpoint.");
assert.match(publicComponent, /credentials:\s*"omit"/, "Anonymous showcase reads must not reuse the owner session.");
assert.match(publicComponent, /cache:\s*"no-store"/, "Privacy changes must not be hidden by a browser cache.");

for (const source of [publicComponent, readFileSync("components/vault/vault-cabinet.tsx", "utf8")]) {
  assert.doesNotMatch(source, /setMotion|Effects \{motion/, "No manual effects switch in either Vault.");
  assert.match(source, /const motion = useVaultMotion\(\)/);
}
const preference = readFileSync("components/vault/use-vault-motion.ts", "utf8");
const rooms = ["supply-room", "tier-room", "collectible-art", "../store/field-art"]
  .map(name => readFileSync("components/vault/" + name + ".tsx", "utf8")).join("\n");
assert.doesNotMatch(rooms, /dzn-case-orbit|Play reveal|Skip reveal|Skip animation|Pause animation|Play animation|setMotion/);
assert.doesNotMatch(readFileSync("app/vault-supplies.css", "utf8"), /dzn-case-orbit/);
// Gear can catch the light, but a travelling radial overlay obscures its detail.
const gearStyles = readFileSync("app/tide-station.css", "utf8");
assert.doesNotMatch(gearStyles, /repeating-radial-gradient|tide-current/);
assert.doesNotMatch(readFileSync("app/vault-supplies.css", "utf8"), /repeating-radial-gradient|supply-glint/);
for (const name of ["Red Dawn", "Black Foundry", "Double Fault", "Night Medic"]) {
  const item = [...streakGear, ...supplies].find(entry => entry.name === name);
  assert.ok(item);
  const preview = renderToStaticMarkup(createElement(SupplyArt, { item, motion: true }));
  assert.match(preview, /data-current=/, name + " should retain its reactive finish");
}
for (const shader of ["tide-effects", "weapon-livery"]) {
  const source = readFileSync("components/vault/" + shader + ".ts", "utf8");
  assert.doesNotMatch(source, /(?:sin|cos)\(\s*length\([^;]*(?:time|seconds)/,
    "3D inspection must not add expanding waves to equipment");
}
assert.match(rooms, /role="timer" aria-live="off"/);
assert.match(rooms, /<CollectibleHero item=\{item\} motion=\{motion\} revealing \/>/);
const tiers = readFileSync("components/vault/tier-room.tsx", "utf8");
const catalogue = tiers.slice(tiers.indexOf('<div className="case-bay">'), tiers.indexOf("{paid.length > 0"));
assert.match(catalogue, /review\.odds/);
assert.match(catalogue, /disabled=\{checking\} onClick=\{\(\) => void buy\(\)\}[\s\S]*Buy with Stripe/);
assert.doesNotMatch(catalogue, /type="checkbox"|review\.terms|#supply-crates/);
assert.doesNotMatch(tiers, /<dialog|showModal|Review purchase|tier-consent|crateDeclaration|digitalDeliveryConsent|crateEligibility/);
assert.match(tiers, /crateOffer: review\.consent/);
for (const route of ["terms", "refunds"]) {
  assert.match(readFileSync("app/" + route + "/page.tsx", "utf8"), /<PolicySection id="supply-crates"/);
}
assert.doesNotMatch(tiers, /type="checkbox"|ownedOnly|Previously drawn|[0-9]+ editions\b|\/ 72 owned|\{available\}<\/b> remaining/i);
assert.match(tiers, /unlocked = data\.items\.filter/);
assert.match(tiers, /visible = unlocked\.filter/);
assert.match(tiers, /new Set\(unlocked\.map/);
const daily = readFileSync("components/vault/supply-room.tsx", "utf8");
assert.match(daily, /unlocked = pool\.filter\(item => data\.items\.some/);
assert.match(daily, /unlocked\.map\(item => <button/);
assert.doesNotMatch(daily, /pool\.map\(item => <button|\{collected\} \/ \{supplies.length\}/);
const midnight = Date.parse("2027-01-01T00:00:00Z");
const snapshot = { day: "2026-12-31", serverTime: midnight - 900, collected: [], history: [] };
for (const clock of [midnight, midnight - 6 * 3600000, midnight + 3 * 3600000]) {
  const deadline = supplyResetAt(snapshot, clock);
  assert.equal(deadline - clock, 900);
  assert.equal(supplyResetAt({ ...snapshot, day: "2027-01-01", serverTime: midnight }, clock) - clock, 86400000);
}
assert.match(preference, /!window\.matchMedia\(query\)\.matches/);
assert.match(preference, /prefers-reduced-motion: reduce/);
const frames = [...supplies, ...editions, ...streakGear].filter(item => item.kind === "frame");
const activeTiles = new Set(frames.map(frameTile));
assert.deepEqual(Array.from(activeTiles).sort((a,b) => a-b), Array.from({length:16},(_,i) => i));
const profileKeys = Object.keys(JSON.parse(readFileSync("public/frames/frame-assets.json","utf8")));
assert.deepEqual(Object.keys(frameTiles).sort(),profileKeys.sort());
for (const tile of Object.values(frameTiles)) assert.ok(activeTiles.has(tile));
for (const item of frames) {
  const markup = renderToStaticMarkup(createElement(SupplyArt, { item, motion: true }));
  assert.ok(markup.includes('data-rim="' + frameTile(item) + '"'),item.name);
}
for (const file of ["truebearing","deadair"]) {
  const asset = readFileSync("public/vault/motion/" + file + ".webp");
  assert.equal(asset.toString("ascii",8,12),"WEBP");
  assert.ok(asset.length < 220_000);
}
// Catch missing material maps, low-resolution substitutions and accidental
// placeholder geometry across the entire wardrobe, including future assets.
async function checkStationArt() {
  const bands = [...supplies, ...editions, ...streakGear].filter(item => item.kind === "armband");
  const cells = new Set(bands.map(armbandCell));
  assert.equal(cells.size, bands.length);
  assert.equal(armbandCell(streakGear[0]), 112);
  for (const band of bands) {
    const item = renderToStaticMarkup(createElement(SupplyArt, { item: band, motion: true }));
    const outfit = { ...starter<typeof band>(), armband: band };
    const preview = renderToStaticMarkup(createElement(FlatKit, { outfit, bench: false }));
    const slot = item.match(/--band-cell:([^;"]+)/)?.[1];
    assert.ok(slot && preview.includes("--band-cell:" + slot), band.id);
    assert.equal(rewardAsset(band), "armband");
  }
  for (const [name, w, h] of [["item", 300, 210], ["fitted", 168, 96]] as const) {
    const { data, info } = await sharp("public/vault/armbands-" + name + ".webp")
      .extractChannel("alpha").raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [8 * w, 15 * h]);
    for (const cell of cells) {
      const centre = (Math.floor(cell / 8) * h + h / 2) * info.width + (cell % 8) * w + w / 2;
      assert.ok(data[centre] > 240, name + " missing cell " + cell);
    }
  }
  const weapons = editions.filter(item => item.kind === "weapon");
  const tiles = new Set<string>();
  for (const item of weapons) {
    const skin = weaponSkin(item);
    assert.ok(skin, item.id);
    tiles.add([skin.series, skin.family, skin.variant].join("/"));
    const art = renderToStaticMarkup(createElement(SupplyArt, { item, motion: false }));
    assert.match(art, /armoury-index.webp/);
    assert.ok(art.includes('data-skin="' + skin.series + '"'));
    const display = renderToStaticMarkup(createElement(SupplyArt, { item, motion: true }));
    assert.ok(display.includes("skin-" + skin.series + "-" + skin.family + ".webp"));
  }
  assert.equal(tiles.size, 108);
  assert.equal(new Set(weapons.map(item => weaponSkin(item)?.motif)).size, 27);
  const index = await sharp("public/vault/armoury-index.webp").metadata();
  assert.deepEqual([index.width, index.height, index.hasAlpha], [896, 3024, true]);
  for (const series of crateTiers) {
    for (const family of supplyCases) {
      const meta = await sharp("public/vault/skin-" + series.id + "-" + family.id + ".webp").metadata();
      assert.deepEqual([meta.width, meta.height, meta.hasAlpha], [448 * (1 + Object.keys(weaponModels[family.id]).length), 2016, true]);
    }
  }
  for(const family of supplyCases){
    const file=readFileSync("public/vault/motion/"+family.id+"-fx.webp");
    const meta=await sharp(file,{animated:true}).metadata();
    assert.ok(file.length < 750000 && meta.hasAlpha && (meta.pages??0)>=20);
    assert.equal(meta.pageHeight, 180*(Object.keys(weaponModels[family.id]).length+1));
  }
  const folder = "public/vault/tide/";
  const files = readdirSync(folder).filter(file => file.endsWith(".glb"));
  for (const box of supplyCases) {
    const outfit = projectSurvivor(fittingKit(box.id), previewById);
    for (const name of requiredModels(outfit, false)) {
      if (!name.startsWith("badge-")) assert.ok(files.includes(name + ".glb"), name);
    }
  }
  for (const file of files) {
    const bytes = readFileSync(folder + file);
    const end = 20 + bytes.readUInt32LE(12);
    const gltf = JSON.parse(bytes.toString("utf8", 20, end));
    const prim = gltf.meshes[0].primitives[0];
    const body = ["coastranger", "forestscout", "pathfinder", "warden"].indexOf(file.slice(0, -4));
    if (body >= 0) {
      // Measure the fitted jacket against the actual mesh along the exposed half of the cuff.
      const pos = gltf.accessors[prim.attributes.POSITION];
      const xyz = end + 8 + (gltf.bufferViews[pos.bufferView].byteOffset ?? 0) + (pos.byteOffset ?? 0);
      const tri = gltf.accessors[prim.indices];
      const faces = end + 8 + (gltf.bufferViews[tri.bufferView].byteOffset ?? 0) + (tri.byteOffset ?? 0);
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.BufferAttribute(new Float32Array(bytes.buffer, bytes.byteOffset + xyz, pos.count * 3), 3));
      const Indices = tri.componentType === 5123 ? Uint16Array : Uint32Array;
      geo.setIndex(new T.BufferAttribute(new Indices(bytes.buffer, bytes.byteOffset + faces, tri.count), 1));
      const original = geo.getAttribute("position").array.slice();
      const jacket = new T.Group();
      jacket.add(new T.Mesh(geo, new T.MeshStandardMaterial({ side: T.DoubleSide })));
      const kit = projectSurvivor(fittingKit(supplyCases[body].id), previewById);
      const scene = rig(new Map([[file.slice(0, -4), jacket]]), {
        ...starter(), base: kit.base, character: kit.character, armband: kit.armband,
      }, false);
      scene.updateMatrixWorld(true);
      const band = scene.getObjectByName("armband")!;
      const worn = scene.getObjectByName(file.slice(0, -4))!;
      assert.deepEqual(geo.getAttribute("position").array, original, "Equipping a band changed the shared body");
      assert.equal(band.userData.finishItem.id, kit.armband?.id);
      for (const height of [-0.011, 0, 0.011]) {
        for (let j = 0; j <= 8; j++) {
          const angle = Math.PI * j / 8;
          const outward = new T.Vector3(Math.sin(angle), 0, Math.cos(angle));
          const origin = band.position.clone().addScaledVector(outward, 0.09);
          origin.y += height;
          const probe = new T.Raycaster(origin, outward.negate());
          const cloth = probe.intersectObject(band, true)[0];
          const fabric = probe.intersectObject(worn, true)[0];
          assert.ok(cloth && fabric, file + " missing outer sleeve");
          const gap = fabric.distance - cloth.distance;
          assert.ok(gap > 0 && gap < 0.009, `${file} at ${height}, ${j} has clearance ${gap}`);
        }
      }
    }
    const material = gltf.materials[prim.material ?? 0];
    const pbr = material.pbrMetallicRoughness;
    assert.ok(gltf.accessors[prim.attributes.POSITION].count >= 20000, file);
    assert.ok(pbr.baseColorTexture && material.normalTexture && pbr.metallicRoughnessTexture, file);
    const image = gltf.images[gltf.textures[pbr.baseColorTexture.index].source];
    const view = gltf.bufferViews[image.bufferView];
    const offset = end + 8 + (view.byteOffset ?? 0);
    const info = await sharp(bytes.subarray(offset, offset + view.byteLength)).metadata();
    assert.ok(Math.min(info.width, info.height) >= 1280, file);
  }
  const atlas = await sharp("public/vault/weapon-models.webp").metadata();
  assert.ok(atlas.width >= 7 * 768 && atlas.height >= supplyCases.length * 384);
  console.log("DZN Vault UI, public boundaries and HD model checks passed.");
}
checkStationArt().catch(error => { console.error(error); process.exitCode = 1; });
