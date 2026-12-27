// Run with node scripts/render-tide-models.mjs from the project root.
// The same assembled 3D parts drive the bench, model picker and WebGL fallback.
import { chromium } from "playwright";
import { buildSync } from "esbuild";
import sharp from "sharp";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const client = buildSync({
  stdin: {
    contents: `
    export * as T from "three";
    export { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
    export { assemble, requiredModels } from "./components/vault/tide-rig";
    export { bindReactions } from "./components/vault/tide-effects";
    export { weaponModels } from "./lib/weapon-models";
    export { supplyCases, supplies } from "./lib/vault-supplies";
    export { starter, fitsWeapon } from "./lib/survivor";
  `,
    resolveDir: process.cwd(),
  },
  define: { "process.env.NODE_ENV": '"production"' },
  bundle: true,
  globalName: "studio",
  write: false,
}).outputFiles[0].text;
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || undefined,
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.route("**/*", (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
    if (/^\/vault\/tide\/[a-z]+\.glb$/.test(p))
      return route.fulfill({ body: readFileSync("public" + p), contentType: "model/gltf-binary" });
    return route.abort();
  });
  await page.goto("https://dzn.test/");
  await page.addScriptTag({ content: client });
  // --effects bakes just the additive light for devices without WebGL and small card portraits.
  const effects = process.argv.includes("--effects");
  const { weapons, mounts, loops } = await page.evaluate(async (effects) => {
    const { T, GLTFLoader, weaponModels, assemble, requiredModels, starter, fitsWeapon, supplies, supplyCases } =
      window.studio;
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(1536, 768);
    const camera = new T.OrthographicCamera(-0.57, 0.57, 0.285, -0.285, 0.01, 10);
    camera.position.set(0, 0, 3);
    const scene = new T.Scene();
    for (const [color, amount, x, y, z] of [
      [0xfff0e3, 3.05, 2, 3, 3],
      [0xdbeaff, 1.25, -2, 0.6, 2.1],
      [0x84dfff, 4.5, -2, 2, -2.4],
      [0xff9a62, 2.3, 2, 1, -3],
    ]) {
      const l = new T.DirectionalLight(color, amount);
      l.position.set(x, y, z);
      scene.add(l);
    }
    scene.add(new T.HemisphereLight(0xe1f4ff, 0xc0d8fb, 1.25));
    const loader = new GLTFLoader(),
      models = new Map();
    const piece = (family, type) => supplies.find((item) => item.id === "supply-" + family + "-" + type);
    const weapons = Array(28).fill(null),
      mounts = [],
      loops = {};
    if (effects) {
      renderer.setSize(204, 180);
      camera.left -= 0.285;
      camera.right = 0.114;
      camera.top += 0.285;
      camera.updateProjectionMatrix();
    }
    async function build(outfit) {
      for (const name of requiredModels(outfit, true))
        if (!models.has(name)) models.set(name, (await loader.loadAsync("/vault/tide/" + name + ".glb")).scene);
      return assemble(models, outfit);
    }
    function render(root, frames, animate) {
      scene.add(root);
      let image;
      for (let i = 0; i < (frames ? 24 : 1); i++) {
        animate?.(i / 16, false);
        renderer.render(scene, camera);
        image = renderer.domElement.toDataURL().split(",")[1];
        frames?.push(image);
      }
      scene.remove(root);
      root.traverse((node) => {
        if (!node.isMesh) return;
        if (!node.userData.cachedGeometry) node.geometry.dispose();
        if (node.material.map?.isCanvasTexture) node.material.map.dispose();
        node.material.dispose();
      });
      return image;
    }
    for (const [row, { id }] of supplyCases.entries()) {
      const variants = [undefined, ...Object.keys(weaponModels[id])];
      if (variants.length > 7) throw Error("Update the atlas grid for " + id);
      const weapon = piece(id, "weapon");
      if (!weapon) throw Error("Missing " + id);
      for (const [column, weaponModel] of variants.entries()) {
        const outfit = { ...starter(), weapon, weaponModel, benchBackdrop: {} };
        const assembly = await build(outfit);
        const master = assembly.children[0];
        if (!master.children[0].material.map || !master.children[0].material.normalMap) throw Error("Missing HD maps");
        const rig = new T.Group();
        rig.add(assembly);
        rig.rotation.set(row === 1 ? 0.45 : 0.16, -0.23, -0.045);
        const bounds = new T.Box3().setFromObject(rig),
          v = bounds.getSize(new T.Vector3()),
          ctr = bounds.getCenter(new T.Vector3());
        if (!Number.isFinite(v.x) || v.x < 0.56 || v.x > 1.35) throw Error("Check " + weaponModel);
        const scale = Math.min(1.09 / v.x, 0.53 / v.y);
        rig.scale.setScalar(scale);
        rig.position.copy(ctr.multiplyScalar(-scale));
        if (effects) {
          // Keep the depth of the actual model to occlude far-side flames and arcs.
          rig.traverse((node) => {
            if (node.isMesh) node.material.colorWrite = false;
          });
          const frames = [];
          (loops[id] ??= []).push(frames);
          render(rig, frames, window.studio.bindReactions(rig, weaponModel));
          continue;
        }
        // Render only the mounted objects with the exact same camera and transform.
        const both = { ...outfit, weaponModel: weaponModel === "sunspike" ? weaponModel : undefined };
        for (const [index, key] of ["whiteout", "rescue", "ashfall"].entries()) {
          const part = piece(key, "attachment"),
            cell = (row + index * 4) * 7 + column;
          if (!fitsWeapon(weapon, part)) {
            mounts[cell] = null;
            continue;
          }
          const group = await build({ ...both, [index === 2 ? "light" : "attachment"]: part });
          group.children[0].visible = false;
          const overlay = new T.Group();
          overlay.rotation.copy(rig.rotation);
          overlay.scale.copy(rig.scale);
          overlay.position.copy(rig.position);
          overlay.add(group);
          mounts[cell] = render(overlay);
        }
        weapons[row * 7 + column] = render(rig);
      }
    }
    renderer.dispose();
    return { weapons, mounts, loops };
  }, effects);
  assert.deepEqual(errors, []);
  if (effects) {
    for (const [family, models] of Object.entries(loops)) {
      const frames = [];
      for (let i = 0; i < 24; i++) {
        for (const cells of models)
          frames.push(await sharp(Buffer.from(cells[i], "base64")).ensureAlpha().raw().toBuffer());
      }
      const height = 180 * models.length;
      const output = await sharp(Buffer.concat(frames), {
        raw: { width: 204, height: height * 24, channels: 4, pageHeight: height },
      })
        .webp({ quality: family === "rescue" ? 53 : 74, alphaQuality: family === "rescue" ? 38 : 55, delay: 63, loop: 0 })
        .toBuffer();
      writeFileSync("public/vault/motion/" + family + "-fx.webp", output);
      console.log(family, output.length);
    }
  } else {
    assert.equal(weapons.filter(Boolean).length, 26);
    assert.equal(new Set(weapons.filter(Boolean)).size, 26, "Duplicate render");
    assert.equal(Math.ceil(mounts.length / 7), 12);
    async function atlas(images, cell, name) {
      const layers = [];
      for (const [i, src] of images.entries()) {
        if (!src) continue;
        const input = await sharp(Buffer.from(src, "base64"))
          .resize(cell, cell / 2)
          .png()
          .toBuffer();
        layers.push({ input, top: (Math.floor(i / 7) * cell) / 2, left: (i % 7) * cell });
      }
      const sheet = sharp({
        create: { width: 7 * cell, height: Math.ceil(images.length / 7) * cell / 2, channels: 4, background: "#00000000" },
      });
      const file = await sheet.composite(layers).webp({ quality: 93, alphaQuality: 100 }).toBuffer();
      writeFileSync("public/vault/weapon-" + name + ".webp", file);
      console.log(name, layers.length, "cells", file.length, "bytes");
    }
    await atlas(weapons, 768, "models");
    await atlas(mounts, 480, "mounts");
  }
} finally {
  await browser.close();
}
