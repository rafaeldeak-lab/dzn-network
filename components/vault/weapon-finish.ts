import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// The armour and etched lettering are generated once per viewer bundle.
// UVs stay fixed to the model. Mipmaps keep the fine lines stable as it turns.
let grain: HTMLCanvasElement | undefined;
function metalGrain() {
  if (grain) return grain;
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = 1024;
  const ctx = sheet.getContext("2d")!;
  let state = 6733;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  // Tileable, multi-scale oxide, abrasion and brushing. The three channels
  // drive relief, patina and exposed metal independently.
  const n = 1024;
  const cloud = new Float32Array(n * n);
  for (const period of [128, 64, 32, 16, 8, 4, 2]) {
    const count = n / period,
      samples = Float32Array.from({ length: count * count }, () => random() - 0.5);
    const amp = period === 2 ? 0.32 : 0.43;
    for (let y = 0; y < n; y++) {
      const v = (y % period) / period,
        a = Math.floor(y / period) * count,
        b = (a + count) % (count * count);
      for (let x = 0; x < n; x++) {
        const i = Math.floor(x / period),
          j = (i + 1) % count,
          u = (x % period) / period;
        cloud[y * n + x] +=
          amp *
          ((1 - v) * (samples[a + i] * (1 - u) + samples[a + j] * u) +
            v * (samples[b + i] * (1 - u) + samples[b + j] * u));
      }
    }
  }
  const pixels = ctx.createImageData(1024, 1024);
  for (let y = 0; y < 1024; y++) {
    const streak = random() * 14;
    for (let x = 0; x < 1024; x++) {
      const pos = (1024 * y + x) * 4,
        v = cloud[pos / 4],
        fleck = random() - 0.5;
      pixels.data[pos] = 120 + streak + v * 60 + fleck * 55;
      pixels.data[pos + 1] = 128 + v * 133 + fleck * 36;
      pixels.data[pos + 2] = 110 + v * 155 + fleck * 96;
      pixels.data[pos + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  for (let i = 0; i < 3900; i++) {
    const x = random() * 1024,
      y = random() * 1024;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.pow(random(), 5) * 62, y + (random() - 0.5) * 20);
    ctx.strokeStyle = i % 3 ? "rgba(255,230,255,.79)" : "rgba(22,26,23,.55)";
    ctx.lineWidth = 0.4 + random();
    ctx.stroke();
  }
  grain = sheet;
  return sheet;
}

function surface(canvas: HTMLCanvasElement) {
  const map = new T.CanvasTexture(canvas);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.anisotropy = 8;
  return map;
}

function patina(soft: boolean) {
  const map = surface(metalGrain());
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    map,
    bumpMap: map,
    bumpScale: soft ? 0.00025 : 0.00012,
    roughness: soft ? 0.88 : 0.49,
    metalness: soft ? 0.04 : 0.48,
  });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <map_fragment>",
        `
      vec3 surfaceData=texture2D(map,vMapUv).rgb;
      float wear=smoothstep(.72,.94,surfaceData.b);
      float oxide=1.-smoothstep(.05,.34,surfaceData.g);
      diffuseColor.rgb*=.23+surfaceData.g*1.13+surfaceData.r*.56;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.099,.042,.014),oxide*.58);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.54,.52,.49),wear*(metalness+.08));
      diffuseColor.rgb+=.014*smoothstep(.42,.86,surfaceData.r);
    `,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `
      #include <roughnessmap_fragment>
      roughnessFactor=clamp(roughnessFactor+oxide*.22-wear*.22,.18,.96);
    `,
      );
  };
  material.customProgramCacheKey = () => "dzn-weathered-alloy-v1";
  return material;
}

export function foundry(parent: T.Group, tone: string) {
  // Local coordinates match the four unit-width HD originals.
  const root = new T.Group();
  root.scale.setScalar(0.001);
  parent.add(root);
  const palette = {
    carbon: "#181e27",
    blue: "#384552",
    steel: "#748492",
    silver: "#d8d4c9",
    copper: "#c18758",
    wrap: "#292526",
    paint: new T.Color(tone).multiplyScalar(0.49),
    light: tone,
  };
  type Metal = keyof typeof palette;
  const batches = { metal: [] as T.BufferGeometry[], soft: [] as T.BufferGeometry[], lit: [] as T.BufferGeometry[] };
  function part(g: T.BufferGeometry, finish: Metal, x = 0, y = 0, z = 0, tilt = 0) {
    const geo = g.index ? g.toNonIndexed() : g;
    geo.rotateZ(tilt).translate(x, y, z);
    const pos = geo.getAttribute("position"),
      n = geo.getAttribute("normal"),
      uv = geo.getAttribute("uv");
    const colors = new Float32Array(pos.count * 3);
    const color = new T.Color(palette[finish]);
    for (let i = 0; i < pos.count; i++) {
      const nx = Math.abs(n.getX(i)),
        ny = Math.abs(n.getY(i)),
        nz = Math.abs(n.getZ(i));
      const bevel = 1 - Math.max(nx, ny, nz);
      const u = pos.getX(i) + pos.getZ(i) * 0.69;
      const v = pos.getY(i) + pos.getZ(i) * 0.71;
      uv.setXY(i, (u + z) / 222, v / 222);
      const polish = finish === "light" || finish === "wrap" ? 0 : 1.22 * bevel;
      colors.set([color.r + polish, color.g + polish, color.b + polish], i * 3);
    }
    geo.setAttribute("color", new T.BufferAttribute(colors, 3));
    batches[finish === "light" ? "lit" : finish === "wrap" ? "soft" : "metal"].push(geo);
  }
  function plate(finish: Metal, thickness: number, points: number[], z = 0, bevel = 2.3) {
    const contour = new T.Shape();
    contour.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) contour.lineTo(points[i], points[i + 1]);
    contour.closePath();
    const radius = Math.min(bevel, thickness * 0.35);
    part(
      new T.ExtrudeGeometry(contour, {
        depth: thickness - 2 * radius,
        bevelSegments: 2,
        bevelSize: radius,
        bevelThickness: radius,
      }),
      finish,
      0,
      0,
      z - thickness / 2 + radius,
    );
  }
  function beam(finish: Metal, x: number, y: number, w: number, h: number, d: number, z = 0, tilt = 0) {
    const a = w / 2,
      b = h / 2,
      r = Math.min(4, b * 0.36, a * 0.36);
    const points = [
      [-a + r, -b],
      [a - r, -b],
      [a, -b + r],
      [a, b - r],
      [a - r, b],
      [-a + r, b],
      [-a, b - r],
      [-a, -b + r],
    ];
    const c = Math.cos(tilt),
      s = Math.sin(tilt);
    plate(
      finish,
      d,
      points.flatMap(([u, v]) => [x + u * c - v * s, y + v * c + u * s]),
      z,
      Math.min(r * 0.35, 1.3),
    );
  }
  function rim(a: number, b: number, depth: number, segments: number) {
    const w = depth * 0.5,
      k = Math.min(2.9, w * 0.36, a * 0.14, b * 0.14);
    // Bevel the face, lip and shoulder so the silhouette catches side lighting.
    return new T.LatheGeometry(
      [
        [0, -w],
        [a - k, -w],
        [a, -w + k],
        [b, w - k],
        [b - k, w],
        [0, w],
      ].map(([x, y]) => new T.Vector2(x, y)),
      segments,
    );
  }
  function drum(finish: Metal, x: number, y: number, r: number, depth: number, z = 0, sides = 48) {
    part(rim(r, r, depth, sides).rotateX(Math.PI / 2), finish, x, y, z);
  }
  function collar(finish: Metal, x: number, y: number, r: number, length: number, z = 0, end = r) {
    part(rim(end, r, length, 48).rotateZ(Math.PI / 2), finish, x, y, z);
  }
  function line(finish: Metal, r: number, path: number[][]) {
    const curve = new T.CatmullRomCurve3(path.map(([x, y, z]) => new T.Vector3(x, y, z)));
    part(new T.TubeGeometry(curve, Math.max(12, path.length * 4), r, 8), finish);
  }
  function rivet(x: number, y: number, z: number, r = 4) {
    for (const side of [-1, 1]) {
      drum("carbon", x, y, r + 1, 2, z * side, 12);
      drum("silver", x, y, r, 1.6, (z + 1.4) * side, 10);
      drum("carbon", x, y, r * 0.56, 0.6, (z + 2.3) * side, 6);
    }
  }
  function mark(code: string, x: number, y: number, z: number, w: number) {
    const decal = document.createElement("canvas");
    decal.width = 512;
    decal.height = 96;
    const pen = decal.getContext("2d")!;
    pen.fillStyle = "#dad5bc";
    pen.font = "900 68px Arial";
    pen.fillText("DZN", 4, 68);
    pen.fillStyle = tone;
    pen.fillRect(166, 13, 7, 60);
    pen.font = "bold 52px monospace";
    pen.fillText(code.toUpperCase(), 193, 62, 310);
    const mat = new T.MeshBasicMaterial({ map: surface(decal), transparent: true, depthWrite: false });
    for (const side of [-1, 1]) {
      const badge = new T.Mesh(new T.PlaneGeometry(w, (w * 96) / 512), mat);
      badge.position.set(x, y, z * side);
      if (side < 0) badge.rotation.y = Math.PI;
      root.add(badge);
    }
  }
  function finish() {
    for (const [name, geos] of Object.entries(batches)) {
      if (!geos.length) continue;
      const material = name === "lit" ? new T.MeshBasicMaterial({ vertexColors: true }) : patina(name === "soft");
      const piece = new T.Mesh(mergeGeometries(geos), material);
      piece.name = "armour-" + name;
      root.add(piece);
    }
  }
  return { plate, beam, drum, collar, line, rivet, mark, finish };
}
