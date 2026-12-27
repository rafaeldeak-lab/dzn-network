import * as T from "three";
import type { VaultCatalogItem as Item } from "@/lib/vault";
import { fitsWeapon, gearFamily, type Survivor } from "@/lib/survivor";
import { editionArt } from "@/lib/crate-editions";
import { supplyCases } from "@/lib/vault-supplies";
import { gearStyle } from "./supply-art";
import { sculptWeapon } from "./weapon-sculpt";
import { block } from "./tide-room";

export type Outfit = Survivor<Item>;
type Models = Map<string, T.Group>;
const bodies = ["coastranger", "forestscout", "pathfinder", "warden"];
const weapons = { whiteout: "permafrost", quarantine: "vipercoil", ashfall: "doublefault", rescue: "firewatch" };
const helmets = ["sleetvisor", "rifyfilter", "firstresponder", "ironwolf"];
const vests = ["snowdrift", "containmentrig", "triagerig", "blackfoundry"];
const relics = { whiteout: "lastfrequency", quarantine: "deadair", rescue: "mayday", ashfall: "truebearing" };
const relicOf = (o: Outfit) => {
  const f = gearFamily(o.relic);
  return f && relics[f];
};
const fittings = [
  // Helmet centre, torso width, depth, centre, sleeve centre and height.
  [0.009, 0.251, 0.233, -0.009, 0.139, 0.71, -0.024, 0.99, 1],
  [-0.012, 0.223, 0.198, -0.022, 0.123, 0.706, -0.043, 0.84, 0.97],
  [0.022, 0.257, 0.239, -0.006, 0.142, 0.719, -0.021, 1.03, 1.01],
  [-0.001, 0.238, 0.207, -0.018, 0.129, 0.702, -0.04, 0.94, 0.935],
];
function bodyOf(o: Outfit) {
  return o.character?.artIndex ?? (o.base === "ranger" ? 0 : 1);
}
function weaponOf(o: Outfit) {
  const f = gearFamily(o.weapon);
  if ((f === "whiteout" && o.weaponModel === "sunspike") || (f === "rescue" && o.weaponModel === "nightfall"))
    return o.weaponModel;
  return f && weapons[f];
}
export function requiredModels(o: Outfit, bench: boolean) {
  return [
    !(bench ? o.benchBackdrop : o.backdrop) && "tidelockers",
    !bench && bodies[bodyOf(o)],
    !bench && o.helmet && helmets[o.helmet.artIndex ?? 0],
    !bench && o.vest && vests[o.vest.artIndex ?? 0],
    !bench && relicOf(o),
    !bench && o.insignia && "badge-" + gearFamily(o.insignia),
    !bench && o.eyes && "nightshift",
    weaponOf(o),
    o.attachment && (gearFamily(o.attachment) === "whiteout" ? "glacialglass" : "redline"),
    o.light && "wick",
  ].filter((n): n is string => !!n);
}

export async function badgeModel(key: string) {
  const box = supplyCases.find(({ id }) => key === "badge-" + id)!;
  const path = "/rewards/cabinet/" + box.badge + ".webp";
  const map = await new T.TextureLoader().loadAsync(path);
  map.colorSpace = T.SRGBColorSpace;
  const group = new T.Group();
  group.add(
    new T.Mesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshStandardMaterial({ map, transparent: true, alphaTest: 0.07, roughness: 0.88 }),
    ),
  );
  return { scene: group };
}

function dye(item: Item) {
  if (item.id.startsWith("login-")) return ["#00c9ea", "#a987ff", "#ff6549", "#ffc454"][item.artIndex ?? 0];
  return (gearStyle(item) as Record<string, string>)["--case"];
}

function model(
  models: Models,
  id: string,
  parent: T.Group,
  x: number,
  y: number,
  z: number,
  w: number,
  h?: number,
  d?: number,
  finish?: Item | null,
) {
  const root = models.get(id)!.clone(true);
  const size = new T.Box3().setFromObject(root).getSize(new T.Vector3());
  root.position.set(x, y, z);
  root.scale.set(w / size.x, h ? h / size.y : w / size.x, d ? d / size.z : w / size.x);
  root.name = id;
  root.userData.finishItem = finish;
  root.traverse((obj) => {
    if (!(obj instanceof T.Mesh)) return;
    const mat: T.MeshStandardMaterial = obj.material.clone();
    obj.material = mat;
    obj.userData.cachedGeometry = true;
    mat.metalness *= 0.5;
    for (const map of [mat.map, mat.normalMap, mat.roughnessMap]) {
      if (map) map.anisotropy = 8;
    }
    if (finish) {
      const color = new T.Color(dye(finish));
      const edition = editionArt(finish.id);
      if (edition || finish.id.startsWith("login-")) {
        const index = edition?.finish;
        // Shift coloured paint and glass independently of the brushed metal and edge wear.
        const filter = (gearStyle(finish) as Record<string, string>)["--finish"];
        const angle = T.MathUtils.degToRad(Number(filter.match(/hue-rotate\((-?\d+)deg\)/)?.[1] ?? 0));
        const saturation = filter.includes("grayscale")
          ? 0.14
          : Math.min(1.85, Number(filter.match(/saturate\(([.\d]+)\)/)?.[1] ?? 1));
        const coating = index === 1 ? 0.05 : index === 6 ? 0.8 : filter.includes("sepia") ? 0.56 : 0.24;
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.finishTone = { value: color };
          shader.uniforms.paint = {
            value: new T.Vector3(Math.cos(angle) * saturation, Math.sin(angle) * saturation, coating),
          };
          shader.fragmentShader =
            "uniform vec3 finishTone; uniform vec3 paint;\n" +
            shader.fragmentShader.replace(
              "#include <map_fragment>",
              `
            #include <map_fragment>
            vec3 basePaint=diffuseColor.rgb;
            float luma=dot(basePaint,vec3(0.213,0.715,0.072));
            vec3 rotated=vec3(luma)+(basePaint-luma)*paint.x+vec3(basePaint.b-luma,dot(basePaint,vec3(0.143,0.14,-0.283)),luma-basePaint.r)*paint.y;
            vec3 coated=finishTone*(luma*1.55+0.017+smoothstep(0.01,0.15,luma)*0.08);
            diffuseColor.rgb=mix(max(rotated,vec3(0.0)),coated,paint.z);
          `,
            );
        };
        mat.customProgramCacheKey = () => "tide-finish";
      }
    }
  });
  parent.add(root);
  return root;
}

// Local, unit-width cosmetic assets. The same assembled group is moved to the sling.
export function assemble(models: Models, o: Outfit) {
  const gun = new T.Group();
  gun.name = "assembly";
  const id = weaponOf(o);
  if (!id) return gun;
  const master = model(models, id, gun, 0, 0, 0, 1, undefined, undefined, o.weapon);
  if (o.weaponModel && o.weapon && id !== o.weaponModel) sculptWeapon(master, o.weaponModel, dye(o.weapon));
  if (id === "firewatch" || id === "nightfall") return gun;
  const bow = id === "vipercoil";
  // Upper surfaces sampled in local model space, with the artwork facing left.
  const top = id === "sunspike" ? 0.109 : bow ? 0.078 : id === "permafrost" ? 0.086 : 0.141;
  const sightX = id === "sunspike" ? 0.074 : bow ? 0.059 : id === "permafrost" ? 0.075 : -0.028;
  if (o.attachment && fitsWeapon(o.weapon, o.attachment)) {
    const scope = gearFamily(o.attachment) === "whiteout";
    block(gun, "#202632", sightX, top - 0.003, 0, scope ? 0.15 : 0.102, 0.022, 0.043);
    const w = scope ? 0.264 : 0.106;
    const sight = model(
      models,
      scope ? "glacialglass" : "redline",
      gun,
      sightX,
      top + (scope ? 0.061 : 0.037),
      0,
      w,
      scope ? 0.112 : 0.062,
      scope ? 0.091 : 0.054,
      o.attachment,
    );
    if (!scope) sight.rotation.y = Math.PI;
    block(gun, dye(o.attachment), sightX, top, 0.022, 0.094, 0.006, 0.003, true);
  }
  if (o.light && fitsWeapon(o.weapon, o.light)) {
    const x = id === "sunspike" ? -0.115 : id === "permafrost" ? -0.172 : -0.207;
    const y = id === "sunspike" ? 0.056 : id === "permafrost" ? 0.04 : 0.067;
    block(gun, "#222a32", x, y, 0.026, 0.066, 0.032, 0.019);
    model(models, "wick", gun, x, y, 0.052, 0.126, 0.064, 0.051, o.light).rotation.y = Math.PI;
  }
  return gun;
}

function band(root: T.Group, x: number, y: number, z: number, rx: number, rz: number, h: number, tone: string) {
  const mesh = new T.Mesh(new T.CylinderGeometry(1, 1, h, 32), new T.MeshStandardMaterial({ color: tone }));
  mesh.scale.set(rx, 1, rz);
  mesh.position.set(x, y, z);
  root.add(mesh);
  return mesh;
}

function armband(item: Item, loose = false) {
  const sleeve = new T.Group();
  sleeve.userData.finishItem = item;
  if (loose) {
    // A rolled hem, dark lining and a return strap replace the hidden end caps.
    for (const [rx, rz, tone, side] of [
      [0.042, 0.054, dye(item), T.FrontSide],
      [0.04, 0.052, "#20242f", T.BackSide],
    ] as const) {
      const cloth = new T.Mesh(
        new T.CylinderGeometry(1, 1, 0.043, 64, 1, true),
        new T.MeshStandardMaterial({ color: tone, side, roughness: 0.9 }),
      );
      cloth.scale.set(rx, 1, rz);
      sleeve.add(cloth);
    }
    for (const side of [-1, 1]) {
      const hem = new T.Mesh(
        new T.TorusGeometry(0.053, 0.0018, 8, 64),
        new T.MeshStandardMaterial({ color: "#17212a" }),
      );
      hem.rotation.x = Math.PI / 2;
      hem.scale.x = 0.775;
      hem.position.y = side * 0.021;
      sleeve.add(hem);
    }
    block(sleeve, "#26303b", 0, 0, -0.054, 0.019, 0.041, 0.004);
    for (const side of [-1, 1]) {
      block(sleeve, "#888e91", side * 0.008, 0, -0.057, 0.002, 0.037, 0.003);
      block(sleeve, "#888e91", 0, side * 0.018, -0.057, 0.018, 0.002, 0.003);
    }
    block(sleeve, dye(item), 0, 0, -0.058, 0.014, 0.026, 0.003);
  } else {
    band(sleeve, 0, 0, 0, 0.042, 0.054, 0.043, dye(item));
    for (const s of [-1, 1]) band(sleeve, 0, s * 0.021, 0, 0.043, 0.055, 0.003, "#17212a");
  }
  block(sleeve, "#151e25", 0, 0, 0.054, 0.022, 0.031, 0.002);
  const family = gearFamily(item);
  const tape = (x: number, y: number, width: number, height: number, angle: number, color: string) => {
    const part = block(sleeve, color, x, y, 0.056, width, height, 0.001);
    part.rotation.z = angle;
  };
  if (family === "rescue") {
    tape(0, 0, 0.016, 0.005, 0, "#eee6d8");
    tape(0, 0, 0.005, 0.016, 0, "#eee6d8");
  } else if (family === "quarantine") {
    for (const x of [-0.005, 0, 0.005]) tape(x, 0, 0.002, 0.018, -0.35, "#ccfa5e");
  } else if (family === "ashfall") {
    tape(0, 0, 0.012, 0.012, Math.PI / 4, dye(item));
  } else {
    for (const y of [-0.006, 0, 0.006]) tape(0, y, 0.014, 0.002, 0, dye(item));
  }
  return sleeve;
}

const optics = {
  whiteout: ["glacialglass", 0.264, 0.112, 0.091],
  rescue: ["redline", 0.106, 0.062, 0.054],
  quarantine: ["nightshift", 0.113, 0.076, 0.1],
  ashfall: ["wick", 0.126, 0.064, 0.051],
} as const;

export function rewardAsset(item: Item): string | undefined {
  const family = gearFamily(item) ?? undefined;
  if (!family && !item.id.startsWith("login-")) return;
  const index = item.artIndex ?? 0;
  switch (item.kind) {
    case "character":
      return bodies[index];
    case "helmet":
      return helmets[index];
    case "vest":
      return vests[index];
    case "armband":
      return "armband";
    case "weapon":
      return family && weapons[family];
    case "attachment":
      return family && optics[family][0];
    case "relic":
      return family && relics[family];
    case "insignia":
      return family && "badge-" + family;
  }
}

// Keep the same local coordinates as the equipped sockets. Scale the entire
// mount, including lens flares and weapon emitters, around the bare item's centre.
export function looseReward(models: Models, item: Item) {
  const id = rewardAsset(item);
  if (!id) throw new Error("No reward model");
  const pivot = new T.Group();
  const mount = new T.Group();
  pivot.add(mount);
  if (id === "armband") {
    mount.add(armband(item, true));
  } else if (item.kind === "insignia") {
    // Seat the actual patch on both faces of a milled metal pin.
    const pin = new T.Group();
    mount.add(pin);
    pin.userData.finishItem = item;
    for (const [r, h, color] of [
      [0.51, 0.072, "#3c4654"],
      [0.493, 0.081, dye(item)],
      [0.474, 0.087, "#101721"],
    ] as const) {
      const bevel = new T.Mesh(
        new T.CylinderGeometry(r, r, h, 12),
        new T.MeshStandardMaterial({ color, metalness: 0.58, roughness: 0.31 }),
      );
      bevel.rotation.x = Math.PI / 2;
      pin.add(bevel);
    }
    for (const side of [-1, 1]) {
      const face = model(models, id, mount, 0, 0, side * 0.046, 0.87, undefined, undefined, item);
      if (side < 0) face.rotation.y = Math.PI;
    }
  } else if (item.kind === "attachment") {
    const [, w, h, d] = optics[gearFamily(item)!];
    const part = model(models, id, mount, 0, 0, 0, w, h, d, item);
    if (id === "wick" || id === "redline") part.rotation.y = Math.PI;
  } else {
    model(models, id, mount, 0, 0, 0, 1, undefined, undefined, item);
  }
  const bounds = new T.Box3().setFromObject(mount);
  const size = bounds.getSize(new T.Vector3());
  const scale = 1 / Math.max(size.x, size.y, size.z);
  mount.scale.setScalar(scale);
  mount.position.copy(bounds.getCenter(new T.Vector3())).multiplyScalar(-scale);
  return pivot;
}

// Each avatar includes its own outerwear. Draw in only the fabric beneath
// equipped pieces and keep the cached body untouched when changing clothes.
function fitLayers(person: T.Group, o: Outfit, head: number, center: number) {
  if (!o.vest && !o.helmet) return;
  person.traverse((node) => {
    if (!(node instanceof T.Mesh)) return;
    const g = (node.geometry = node.geometry.clone());
    node.userData.cachedGeometry = false;
    const coords = g.getAttribute("position");
    const smooth = T.MathUtils.smoothstep;
    for (let i = 0; i < coords.count; i++) {
      const x = coords.getX(i),
        y = coords.getY(i) + 0.5,
        z = coords.getZ(i);
      const side = Math.abs(x);
      if (o.helmet && y > 0.835) {
        const a = smooth(y, 0.855, 0.907);
        coords.setX(i, x * (1 - a * 0.3));
        coords.setY(i, y - 0.5 - a * 0.013);
        coords.setZ(i, z + (head - z) * a * 0.54);
      } else if (o.vest && y > 0.49 && y < 0.836) {
        const a = smooth(y, 0.49, 0.556) * (1 - smooth(y, 0.782, 0.836)) * (1 - smooth(side, 0.083, 0.124));
        coords.setZ(i, z + (center - z) * a * (z > center ? 0.47 : 0.23));
        coords.setX(i, x * (1 - a * 0.1));
      }
    }
    coords.needsUpdate = true;
    g.computeBoundingBox();
    g.computeBoundingSphere();
  });
}

export function rig(models: Models, o: Outfit, bench: boolean) {
  const root = new T.Group();
  const gun = assemble(models, o);
  if (bench) {
    root.add(gun);
    return root;
  }
  const index = bodyOf(o);
  const [head, width, depth, center, arm, armY, armZ, cuff, headScale] = fittings[index];
  const person = model(models, bodies[index], root, 0, 0.5, 0, 1);
  person.userData.finishItem = o.character;
  person.scale.setScalar(1);
  fitLayers(person, o, head, center);
  if (o.vest) {
    model(models, vests[o.vest.artIndex ?? 0], root, 0, 0.686, center + 0.018, width, 0.316, depth, o.vest);
  }
  if (o.helmet) {
    const shape = o.helmet.artIndex ?? 0;
    const wolf = shape === 3;
    model(
      models,
      helmets[shape],
      root,
      0,
      wolf ? 0.936 : 0.93,
      head,
      (wolf ? 0.127 : 0.126) * headScale,
      (wolf ? 0.159 : 0.147) * headScale,
      0.154 * headScale,
      o.helmet,
    );
  }
  if (o.eyes) {
    const z = head + (o.helmet ? 0.074 : 0.064) * headScale;
    const eyeY = o.helmet ? 0.931 : [0.937, 0.938, 0.935, 0.934][index];
    band(
      root,
      0,
      eyeY,
      head,
      (o.helmet ? 0.064 : 0.059) * headScale,
      (o.helmet ? 0.078 : 0.071) * headScale,
      0.015,
      "#151b23",
    );

    model(models, "nightshift", root, 0, eyeY + 0.012, z, 0.113 * headScale, 0.076, 0.1, o.eyes);
  }
  if (o.armband) {
    const sleeve = armband(o.armband);
    sleeve.position.set(arm, armY, armZ);
    sleeve.rotation.x = -0.035;
    sleeve.scale.set(cuff * 1.025, 1, cuff * 1.025);
    sleeve.rotation.z = 0.145;
    root.add(sleeve);
  }
  if (o.insignia) {
    const x = 0.057,
      y = 0.725;
    const ray = new T.Raycaster(new T.Vector3(x, y, 0.3), new T.Vector3(0, 0, -1));
    root.updateMatrixWorld(true);
    const z = ray.intersectObject(root, true)[0]?.point.z ?? 0.075;
    block(root, "#101721", x, y, z + 0.001, 0.044, 0.043, 0.009);
    model(models, "badge-" + gearFamily(o.insignia), root, x, y, z + 0.007, 0.05, undefined, undefined, o.insignia);
  }
  const relic = relicOf(o);
  if (relic) {
    const belt = [0.078, 0.045, 0.084, 0.04][index];
    block(root, "#342e28", -0.089, 0.51, belt - 0.005, 0.018, 0.049, 0.027);
    block(root, "#8c8172", -0.089, 0.516, belt + 0.009, 0.019, 0.007, 0.005);
    const part = model(models, relic, root, -0.091, 0.484, belt + 0.02, 0.083, 0.087, 0.042, o.relic);
    if (relic === "mayday") part.scale.y *= 0.74;
    part.rotation.y = -0.16;
    part.rotation.z = -0.08;
  }
  if (o.weapon) {
    // Gravity sling from the shoulder. Keep the hands free in the resting pose.
    const axe = gearFamily(o.weapon) === "rescue";
    const bow = weaponOf(o) === "vipercoil";
    const z = (o.vest ? center + 0.018 + depth / 2 : [0.096, 0.071, 0.106, 0.07][index]) + (bow ? 0.017 : 0.006);
    gun.scale.setScalar(o.weaponModel === "nightfall" ? 0.48 : axe ? 0.31 : bow ? 0.466 : 0.54);
    gun.rotation.set(axe ? -0.04 : -0.125, 0, axe ? -0.9 : 0.86);
    gun.position.set(0.004, 0.556, z);
    root.add(gun);
    const back = center - depth * (o.vest ? 0.402 : 0.345);
    const path = [
      [0.091, 0.801, -0.062],
      [0.096, 0.831, -0.015],
      [0.095, 0.795, z * 0.4],
      [0.091, 0.743, z * 0.72],
      [0.087, 0.69, z - 0.016],
      [0.031, 0.619, z - 0.009],
      [-0.045, 0.535, z - 0.007],
      [-0.094, 0.501, 0.075],
      [-0.115, 0.511, 0.003],
      [-0.095, 0.542, back * 0.71],
      [-0.055, 0.594, back],
      [0.007, 0.662, back - 0.003],
      [0.063, 0.746, back],
    ];
    const curve = new T.CatmullRomCurve3(
      path.map((p) => new T.Vector3(...p)),
      true,
    );
    // A woven ribbon sits flat across the jacket, turning over the shoulder.
    const geometry = new T.BufferGeometry();
    const points: number[] = [],
      indices: number[] = [];
    for (let i = 0; i <= 80; i++) {
      const f = i / 80,
        point = curve.getPoint(f),
        tangent = curve.getTangent(f);
      const normal = new T.Vector3(point.x * 0.82, (point.y - 0.674) * 0.65, point.z - center).normalize();
      const axis = new T.Vector3().crossVectors(tangent, normal).normalize();
      points.push(
        ...point.clone().addScaledVector(axis, -0.011).toArray(),
        ...point.clone().addScaledVector(axis, 0.011).toArray(),
      );
      const n = i * 2;
      if (i) indices.push(n - 2, n - 1, n, n, n - 1, n + 1);
    }
    geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const strap = new T.Mesh(
      geometry,
      new T.MeshStandardMaterial({ color: "#2b2c2b", side: T.DoubleSide, roughness: 0.94 }),
    );
    root.add(strap);
  }
  return root;
}
