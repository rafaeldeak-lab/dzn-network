import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { filterGlobeServers, GlobeServerList } from "../components/dzn/globe-server-list";

import {
  buildGlobePoints,
  groupBadgeScales,
  initialGlobeRotationForPoints,
  shouldRefreshInitialGlobeFocus,
} from "../components/dzn/dzn-operational-globe";

const source = readFileSync("components/dzn/dzn-operational-globe.tsx", "utf8");
const styles = readFileSync("app/globals.css", "utf8");

// Project the same badge at multiple camera distances and viewport sizes.
// Raycasting uses Three's own screen-space sprite sizing, including depth.
for (const height of [228, 278]) {
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ sizeAttenuation: false }));
  const ray = new THREE.Raycaster();
  const hitAt = (pixels: number) => {
    ray.setFromCamera(new THREE.Vector2(2 * pixels / height, 0), camera);
    return ray.intersectObject(sprite).length > 0;
  };
  for (const z of [0.9, 1.2]) {
    sprite.position.z = z;
    for (const [zoom, diameter] of [[0.75, 28], [1, 28], [1.425, 23], [1.85, 18], [1.425, 23], [1, 28]]) {
      camera.position.z = 2.7 / zoom;
      camera.updateMatrixWorld();
      const sizes = groupBadgeScales(zoom, height, camera);
      sprite.scale.setScalar(sizes.badge);
      sprite.updateMatrixWorld();
      assert.ok(hitAt(diameter / 2 - 0.1) && !hitAt(diameter / 2 + 0.1), "The count must shrink and restore with zoom.");
      sprite.scale.setScalar(sizes.target);
      sprite.updateMatrixWorld();
      assert.ok(hitAt(19.9) && !hitAt(20.1), "The hit area must stay at 40 CSS pixels.");
    }
  }
  sprite.material.dispose();
}
assert.match(source, /new THREE\.SpriteMaterial\(\{ map, sizeAttenuation: false/, "The numbered sprite must ignore perspective magnification.");
assert.match(source, /function setZoom[\s\S]*?applyMarkerScale\(\);/, "Zoom and reset must both update the visible count.");

const first = {
  id: "one", name: "Coast", slug: "coast", mode: null, status: "active", sync_status: "active",
  active: true, region: "United Kingdom", country: "United Kingdom", x: 49.3, y: 19.8, platform: "PlayStation",
};
const second = { ...first, id: "two", name: "Island", slug: "island", x: 49.8, y: 19.2, platform: "Xbox" };
const pending = { ...second, id: "three", name: "Woods", slug: "woods", region: null, country: null, location_label: "Location awaiting metadata" };
const nodes = [first, second, pending];
const grouped = buildGlobePoints(nodes);
assert.equal(grouped.length, 1);
assert.deepEqual(grouped[0].members, [first, second]);
assert.equal(buildGlobePoints([pending]).length, 0, "Unknown locations must never be pinned at default coordinates.");
assert.equal(buildGlobePoints([first, { ...second, region: "United States", x: 24 }]).length, 2);
assert.equal(buildGlobePoints([first, second], true).length, 2, "The decorative globe stays independent.");
assert.deepEqual(filterGlobeServers(nodes, " XbOx "), [second, pending]);
assert.deepEqual(filterGlobeServers(nodes, "island"), [second]);
assert.deepEqual(filterGlobeServers(nodes, "united kingdom"), [first, second]);
const list = (group: typeof grouped[number] | null) => renderToStaticMarkup(createElement(GlobeServerList, {
  nodes, group, onClear: () => {},
}));
const markup = list(null);
for (const node of nodes) assert.ok(markup.includes("/servers/profile?slug=" + node.slug));
assert.match(markup, /Location pending/);
assert.match(markup, /Xbox/);
const selected = list(grouped[0]);
assert.match(selected, /All locations/);
assert.match(selected, /slug=island/);
assert.doesNotMatch(selected, /slug=woods/);

assert.deepEqual(initialGlobeRotationForPoints([]), { x: -0.1, y: -0.42 });

const ukRotation = initialGlobeRotationForPoints([
  { lat: 54.3, lng: -2.5, active: true },
]);
assert.equal(ukRotation.x, 0.72, "A northern active node should be brought into the initial view.");
assert.ok(ukRotation.y < -1.5 && ukRotation.y > -1.6, "The United Kingdom node should face the initial camera view.");

const activeNodeWins = initialGlobeRotationForPoints([
  { lat: 39.5, lng: -98.35, active: false },
  { lat: 54.3, lng: -2.5, active: true },
]);
assert.deepEqual(activeNodeWins, ukRotation, "The globe should prioritize an active public node when it opens.");

assert.equal(
  shouldRefreshInitialGlobeFocus("cached-node", "fresh-node", false),
  true,
  "Fresh public node data should replace a cached initial focus before the visitor interacts.",
);
assert.equal(
  shouldRefreshInitialGlobeFocus("same-node", "same-node", false),
  false,
  "A matching refresh should not restart the globe view.",
);
assert.equal(
  shouldRefreshInitialGlobeFocus("cached-node", "fresh-node", true),
  false,
  "A visitor-controlled globe view should not be overwritten by a later refresh.",
);

for (const [lat, lng] of [
  [60, 90],
  [60, -90],
  [-52, 132],
]) {
  const rotation = initialGlobeRotationForPoints([{ lat, lng, active: true }]);
  const phi = THREE.MathUtils.degToRad(90 - lat);
  const theta = THREE.MathUtils.degToRad(lng + 180);
  const point = new THREE.Vector3(
    -Math.sin(phi) * Math.cos(theta),
    Math.cos(phi),
    Math.sin(phi) * Math.sin(theta),
  );
  const cameraRelativePoint = point.applyEuler(new THREE.Euler(rotation.x, rotation.y, 0, "XYZ"));
  assert.ok(
    cameraRelativePoint.z > 0.85,
    `The ${lat} degree latitude / ${lng} degree longitude node should face the initial camera.`,
  );
}

assert.equal(source.includes("addGlobeGrid(THREE, globeGroup);"), false,
  "The redundant 3D grid must not be layered over the textured globe.");
assert.equal(source.includes("geoGraticule10"), false,
  "The globe texture must not reintroduce latitude/longitude grid lines that visually cross the rendered sphere.");
assert.match(source, /new THREE\.TorusGeometry\(point\.active \? 0\.046 : 0\.03/,
  "The active server marker should remain visible above the terrain texture.");
assert.match(source, /initialGlobeRotationForPoints\(globePoints\)/,
  "The live renderer must apply the initial public-node focus.");
assert.match(source, /shouldRefreshInitialGlobeFocus\(initialFocusKeyRef\.current, focusKey, hasUserAdjustedViewRef\.current\)/,
  "The live renderer must permit fresh server data to replace a cached initial focus.");
assert.match(source, /movementFromOrigin > 2/,
  "Slow pointer movement must accumulate from the drag origin before a refresh can replace the view.");
assert.match(source, /dzn-operational-globe-node-status/,
  "An active public node should have a persistent, non-hover visual label.");
assert.match(source, /featuredNode\.region/,
  "The persistent label must use the aggregate public location label rather than precise coordinates.");
assert.match(source, /dzn-operational-globe-shell/,
  "The persistent node label must sit outside the globe image role so assistive technology can announce it.");
assert.ok(
  styles.indexOf("@media (max-width: 480px)") < styles.lastIndexOf(".dzn-operational-globe-node-status"),
  "Narrow layouts must move the node label clear of the globe controls.",
);

console.log("Operational globe visual and focus contracts passed.");
