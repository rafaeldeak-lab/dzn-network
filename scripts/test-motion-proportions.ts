import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { drawFrame } from "../components/vault/motion/frames";
import { drawScene } from "../components/vault/motion/scenes";
import { planetScenes } from "../components/vault/motion/planet";
import { orbit, rasterSize } from "../components/vault/motion/projection";

// Exercise the actual render entry points without a browser dependency in CI.
// Record the root projection before any local particle, wing or flame transforms.
function firstScale(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void) {
  const stop = Symbol();
  const scale: number[] = [];
  const c = new Proxy({
    canvas: { width, height },
    scale(x: number, y: number) { scale.push(x, y); throw stop; },
    createRadialGradient: () => ({ addColorStop() {} }),
  }, { get: (object, key) => Reflect.get(object, key) ?? (() => {}) });
  try { draw(c as unknown as CanvasRenderingContext2D); }
  catch (error) { if (error !== stop) throw error; }
  assert.equal(scale.length, 2, "Missing scene projection");
  return scale;
}

const cases = Array.from(readFileSync("components/vault/motion/scenes.ts", "utf8")
  .matchAll(/case\s+["']([^"']+)["']/g), m => m[1]);
const keys = new Set(["space", "signal", "portal", "nebula", ...planetScenes, ...cases, "future-default"]);
const sizes = [[692,136], [1440,128], [320,120], [236,136], [360,360], [180,390], [720,480], [3840,2160]];
for (const [width, height] of sizes) {
  for (const dpr of [1, 1.25, 2, 3]) {
    const [w, h] = rasterSize(width, height, dpr);
    assert.ok(w * h <= 760 ** 2 + 2048, "Canvas exceeds the shared pixel budget");
    assert.ok(Math.abs(w / h * height / width - 1) < .01, "Canvas will stretch in CSS");
    if (width === 1440) assert.ok(h >= height, "Wide banners must keep full vertical resolution");
    const frameScale = Math.min(w, h) / 360;
    assert.deepEqual(firstScale(w, h, c => drawFrame(c, 11, 1)), [frameScale, frameScale]);
    for (const key of keys) {
      const [sx, sy] = firstScale(w, h, c => drawScene(c, key, 1));
      assert.equal(sx, sy, key + " squashes the artwork");
      if (!planetScenes.has(key)) {
        assert.equal(sx, Math.max(w / 720, h / 480), key + " must match the scene crop");
        continue;
      }
      assert.equal(sx, orbit(key, w, h, 1).r);
      for (let step = 0; step <= 120; step++) {
        const { x, y, r } = orbit(key, w, h, step / 2);
        assert.ok(r > 0 && x >= 2.1 * r && x + 2.1 * r <= w && y >= r && y + r <= h,
          key + " cuts off the planet or its rings at " + width + "x" + height);
        if (key === "space") {
          assert.ok(x - r > w * .58, "Keep the planet clear of the title");
          assert.ok(r >= Math.min(w * .075, h * .32), "Space theme planet is too small");
        }
      }
    }
  }
}
const texture = readFileSync("public/themes/aster-clouds-v1.webp");
assert.equal(texture.toString("ascii", 8, 12), "WEBP");
assert.ok(texture.length > 10_000 && texture.length < 100_000, "Keep cloud detail within the banner download budget");
console.log("Motion proportions passed for " + keys.size + " scenes, frames and responsive planet layouts.");
