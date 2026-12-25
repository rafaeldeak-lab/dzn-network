// Run with node scripts/render-armoury.mjs to regenerate the transparent enamel contact sheets.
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
    export { weaponSkin } from "./lib/armoury";
    export { editions, crateTiers } from "./lib/crate-editions";
    export { weaponModels } from "./lib/weapon-models";
    export { supplyCases } from "./lib/vault-supplies";
    export { starter } from "./lib/survivor";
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
    if (/^\/vault\/(mythic|elite)-enamel\.webp$/.test(p))
      return route.fulfill({body:readFileSync("public"+p),contentType:"image/webp"});
    return route.abort();
  });
  await page.goto("https://dzn.test/");
  await page.addScriptTag({ content: client });
  const width = 448, height = width / 2;
  const batches=await page.evaluate(async()=>{
    const { T, GLTFLoader, weaponModels, assemble, requiredModels, starter, supplyCases } =
      window.studio;
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(896, 448);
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

    async function build(outfit) {
      for (const name of requiredModels(outfit, true))
        if (!models.has(name)) models.set(name, (await loader.loadAsync("/vault/tide/" + name + ".glb")).scene);
      return assemble(models, outfit);
    }

    const {weaponSkin, editions, crateTiers, bindReactions}=window.studio;
    const batches=[];
    for (const tier of crateTiers) for (const [row,{id}] of supplyCases.entries()) {
      const variants=[undefined,...Object.keys(weaponModels[id])];
      const key=tier.id+"-"+id;
      batches.push({key,columns:variants.length});
      window.studio[key]=async()=>{
        const images=[];
        let art;
        for (let variant=0;variant<9;variant++){
          const weapon=editions.find(it=>it.id===tier.key+"-"+variant+"-supply-"+id+"-weapon");
          if (!weapon) throw Error("Missing "+key);
          const paint=weaponSkin(weapon);
          if (paint.texture&&!art) {
            art=await new T.TextureLoader().loadAsync(paint.texture);
            art.colorSpace=T.SRGBColorSpace;
            art.anisotropy=8;
          }
          for(const weaponModel of variants){
            const outfit={...starter(),weapon,weaponModel,benchBackdrop:{}};
            const assembly=await build(outfit);
            const rig=new T.Group();
            rig.add(assembly);
            rig.rotation.set(row===1?.45:.16,-.23,-.045);
            const bounds=new T.Box3().setFromObject(rig);
            const v=bounds.getSize(new T.Vector3());
            const scale=Math.min(1.09/v.x,.53/v.y);
            rig.scale.setScalar(scale);
            rig.position.copy(bounds.getCenter(new T.Vector3()).multiplyScalar(-scale));
            const animate=bindReactions(rig,weaponModel,art);
            // Light cones are a separate animated layer.
            rig.traverse(node=>{if(node.name==="relic-light")node.visible=false});
            scene.add(rig);
            animate?.(2.8,false);
            renderer.render(scene,camera);
            images.push(renderer.domElement.toDataURL().split(",")[1]);
            scene.remove(rig);
            rig.traverse(node=>{
              if(!node.isMesh)return;
              if(!node.userData.cachedGeometry)node.geometry.dispose();
              if(node.material.map?.isCanvasTexture)node.material.map.dispose();
              node.material.dispose();
            });
          }
        }
        art?.dispose();
        return images;
      };
    }
    return batches;
  });
  for (const {key,columns} of batches) {
    if(process.argv[2]&&!key.includes(process.argv[2]))continue;
    const shots=await page.evaluate(k=>window.studio[k](),key);
    assert.deepEqual(errors,[]);
    assert.equal(new Set(shots).size,columns*9,key);
    const layers=[];
    for(const [i,src] of shots.entries()){
      const input=await sharp(Buffer.from(src,"base64")).resize(width,height).png().toBuffer();
      layers.push({input,left:i%columns*width,top:Math.floor(i/columns)*height});
    }
    const file=await sharp({create:{width:width*columns,height:height*9,channels:4,background:"#00000000"}})
      .composite(layers).webp({quality:92,alphaQuality:95,smartSubsample:true}).toBuffer();
    writeFileSync("public/vault/skin-"+key+".webp",file);
    console.log(key, file.length);
  }
} finally {await browser.close()}

async function indexSheet() {
  // One small sheet for lists so a collection doesn't decode twelve full 3D fallback atlases.
  const layers = [];
  const families = ["whiteout", "quarantine", "rescue", "ashfall"];
  for (const [tier, series] of ["origin", "elite", "mythic"].entries()) {
    for (const [column, family] of families.entries()) {
      const input = await sharp("public/vault/skin-" + series + "-" + family + ".webp")
        .extract({ left: 0, top: 0, width: 448, height: 224 * 9 })
        .resize(224, 112 * 9).png().toBuffer();
      layers.push({ input, left: column * 224, top: tier * 9 * 112 });
    }
  }
  await sharp({ create: { width: 224 * 4, height: 112 * 27, channels: 4, background: "#00000000" } })
    .composite(layers).webp({ quality: 91, smartSubsample: true }).toFile("public/vault/armoury-index.webp");
}
if (!process.argv[2]) await indexSheet();
